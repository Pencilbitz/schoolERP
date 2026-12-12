/*
 * 0357 — combined columns cost one round trip per child.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `exam_group_subject_lines` answers for ONE child, and `loadGroupColumnsForExam`
 * loops it over every group × every student. A class of forty with two groups is
 * eighty sequential RPCs to draw one document — and each one re-runs the whole
 * gate, the member count and the `exam_marks` join, so it is eighty times the
 * server work as well as eighty times the latency.
 *
 * It was tolerable while the only caller was the staff print button. This
 * session added two more — the result run's PDF and the family's own card — and
 * the run builder is the batch path: a release over forty sections becomes
 * ~3,300 round trips.
 *
 * ── The fix ─────────────────────────────────────────────────────────────────
 * The same function for a ROLL. Every CTE that partitioned or grouped by
 * subject now does so by `(student_id, subject)`; nothing else about the
 * arithmetic moves, and `exam_group_subject_lines` is left in place unchanged
 * for callers that genuinely want one child.
 *
 * The gate is 0354's, with one difference that matters: a family may ask about
 * its own children and no others, so the WHOLE array must be theirs. Checking
 * per row would let a parent pass forty ids and get back the one they are
 * entitled to, which reads as a working query and is a probe.
 *
 * Ordering is `student_id, sort_order, subject`, so a caller can walk the result
 * once and bucket by student without sorting.
 */

create or replace function public.exam_group_subject_lines_for_roll(
  p_group_id uuid,
  p_student_ids uuid[]
)
returns table (
  student_id uuid,
  subject text,
  sort_order integer,
  max_marks numeric,
  marks_obtained numeric,
  raw_obtained numeric,
  raw_out_of numeric,
  counted integer,
  in_group integer
)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_converts numeric;
  v_method   text;
  v_bestof   int;
  v_round    text;
  v_dp       int;
  v_members  int;
  v_school   uuid;
begin
  if p_student_ids is null or cardinality(p_student_ids) = 0 then
    return;
  end if;

  select g.converts_to, g.calc_method, g.best_of_n, g.rounding, g.decimals, g.school_id
    into v_converts, v_method, v_bestof, v_round, v_dp, v_school
    from public.exam_assessment_groups g
   where g.id = p_group_id and g.is_active;

  if v_converts is null then return; end if;

  /* `security definer` reaches past RLS, so the school is checked by hand —
     0287's lesson, and the hole every module built since has re-introduced. */
  if v_school is distinct from (select public.current_school_id()) then
    return;
  end if;

  /*
    And whose children these are (0354).

    Staff pass on `exams`. A family passes only when EVERY id in the array is
    one of theirs — not "the ones that are" — because a filtered answer to a
    forty-id probe is still an answer.
  */
  if not (select public.can_access('exams', false)) then
    if not (
      p_student_ids <@ (select iam.guardian_student_ids())::uuid[]
      and (select public.can_access('parent_results', false))
      and exists (
        select 1
          from public.exam_assessment_group_members m
         where m.group_id = p_group_id
           and (select public.exam_result_published(m.exam_id, p_student_ids[1]))
      )
    ) then
      return;
    end if;
  end if;

  select count(*) into v_members
    from public.exam_assessment_group_members m
   where m.group_id = p_group_id;

  if v_members = 0 then return; end if;

  return query
  with lines as (
    /*
     * One row per child per subject per member assessment. `exam_marks` is the
     * per-subject result 0105 maintains, so this composes that arithmetic
     * rather than re-deriving it — 0106's rule: one answer to "what did this
     * child get", and everything else reads it.
     *
     * An absentee is a real nought whose maximum stays in the denominator;
     * a subject with no row at all has not been keyed and simply is not here.
     */
    select
      em.student_id                                            as sid,
      coalesce(sub.name, 'Subject')                            as subject,
      coalesce(map.sort_order, cs.sort_order, 0)               as sort_order,
      case when em.is_absent then 0 else em.marks_obtained end as obtained,
      em.max_marks,
      -- What this one assessment contributes on its own, before the group's
      -- method decides how the contributions combine.
      case when em.is_absent then 0 else em.marks_obtained end
        * v_converts / nullif(em.max_marks, 0)                 as share
      from public.exam_assessment_group_members mem
      join public.exam_marks em
        on em.exam_id = mem.exam_id and em.student_id = any (p_student_ids)
      -- The map first, because the allocation may only be reachable through it:
      -- a totalled mark carries the map and leaves `class_subject_id` null (0355).
      left join public.exam_subject_maps map on map.id = em.subject_map_id
      left join public.class_subjects cs
        on cs.id = coalesce(em.class_subject_id, map.class_subject_id)
      left join public.subjects sub on sub.id = cs.subject_id
     where mem.group_id = p_group_id
       and em.max_marks > 0
       and (em.is_absent or em.marks_obtained is not null)
  ),
  ranked as (
    select
      l.*,
      -- Per CHILD per subject: best-of drops that child's weakest paper, not
      -- the class's.
      row_number() over (partition by l.sid, l.subject order by l.share desc) as best_rank
      from lines l
  ),
  kept as (
    -- Best-of drops the weakest before anything is combined. The other two
    -- methods keep everything, so the filter is simply always true for them.
    select r.* from ranked r
     where v_method <> 'best_of' or r.best_rank <= coalesce(v_bestof, v_members)
  ),
  scaled as (
    /*
     * The subject's total maximum, alongside every row of it.
     *
     * SUM needs it per row and not just per group: an assessment's CONTRIBUTION
     * to a summed group is `obtained × converts_to / Σmax`, and `Σmax` is a
     * property of the child's subject, not of the assessment. Without the
     * window, the only per-row figure available is `share` — what the
     * assessment would be worth ON ITS OWN out of the group's whole maximum —
     * and adding two of those gives 24.5 + 25 = 49.5 for a child who scored 49
     * out of 50. Twice the right answer, and it looks like a plausible mark.
     */
    select
      k.*,
      sum(k.max_marks) over (partition by k.sid, k.subject) as subject_max
      from kept k
  ),
  gathered as (
    select
      k.sid,
      k.subject,
      min(k.sort_order)::int as sort_order,
      sum(k.obtained)        as raw_obtained,
      sum(k.max_marks)       as raw_out_of,
      count(*)::int          as counted,
      -- SUM: the marks added and scaled by the maxima that exist, so a subject
      -- sat in one of two is scaled over that one. AVERAGE and BEST_OF: the
      -- mean of the per-assessment shares, so a short paper and a long one
      -- count the same.
      --
      -- `round_add` rounds each share before combining; `add_round` combines
      -- first. The difference is a whole mark and schools have a house rule.
      case
        when v_method = 'sum' then
          case when v_round = 'round_add'
               -- Each assessment's contribution to the summed total, rounded
               -- before it is added. 4.6 + 3.7 becomes 5 + 4, not 8.3.
               then sum(round(k.obtained * v_converts / nullif(k.subject_max, 0), v_dp))
               else sum(k.obtained) * v_converts / nullif(sum(k.max_marks), 0)
          end
        else
          -- AVERAGE and BEST_OF combine the per-assessment SHARES, so a short
          -- paper and a long one count the same.
          case when v_round = 'round_add'
               then avg(round(k.share, v_dp))
               else avg(k.share)
          end
      end as combined
      from scaled k
     group by k.sid, k.subject
  )
  select
    g.sid,
    g.subject,
    g.sort_order,
    v_converts                    as max_marks,
    round(g.combined, v_dp)       as marks_obtained,
    g.raw_obtained,
    g.raw_out_of,
    g.counted,
    v_members                     as in_group
    from gathered g
   order by g.sid, g.sort_order, g.subject;
end $$;

grant execute on function public.exam_group_subject_lines_for_roll(uuid, uuid[]) to authenticated;
