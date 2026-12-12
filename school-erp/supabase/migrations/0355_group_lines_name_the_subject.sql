/*
 * 0355 — a combined column collapsed every subject into one row called
 * "Subject".
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `exam_group_subject_lines` named a subject by joining
 * `exam_marks.class_subject_id` to `class_subjects`. That column is filled only
 * by the whole-paper entry path; every assessment the product itself builds
 * records marks per COLUMN, and `exam_recalc_subject` totals them into an
 * `exam_marks` row keyed by `subject_map_id` with the allocation left NULL.
 *
 * So on a column-built assessment every row fell to `coalesce(…, 'Subject')`,
 * and because the function then GROUPS BY that name, twelve subjects across two
 * unit tests became one row: subject "Subject", out of 1200, counted 12. The
 * report card looks it up by subject name, finds nothing under "English", and
 * prints an em dash in every combined cell — a term card with the columns ruled,
 * headed and empty.
 *
 * The arithmetic was never wrong; the grouping key was. Which is worse in one
 * way: a school reading the raw row would have seen a plausible-looking mark.
 *
 * The same NULL has now been fixed in three other readers — 0351
 * (`exams_dashboard`), 0352 (`my_child_results`) and the report card's own
 * loader. This is the fourth and last.
 *
 * ── The fix ─────────────────────────────────────────────────────────────────
 * Two lines: join the subject map first, then take the allocation from the mark
 * or from the map. `exam_subject_maps.class_subject_id` is NOT NULL, so the
 * coalesce always lands on something, and both entry shapes name the same
 * subject — which matters, because a subject keyed one way in Unit Test I and
 * the other in Unit Test II is one subject and must combine into one row.
 *
 * Everything else in the body is 0354's, unchanged.
 */

create or replace function public.exam_group_subject_lines(p_group_id uuid, p_student_id uuid)
 RETURNS TABLE(subject text, sort_order integer, max_marks numeric, marks_obtained numeric, raw_obtained numeric, raw_out_of numeric, counted integer, in_group integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_converts numeric;
  v_method   text;
  v_bestof   int;
  v_round    text;
  v_dp       int;
  v_members  int;
  v_school   uuid;
begin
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
    And so is WHOSE child this is (0354).

    Staff pass on `exams`, as they always did. A family login passes only for
    its own child, only with `parent_results`, and only once at least one of
    the group's assessments has actually been released to that child — a
    combined column must not become a way to read a term nobody has published.
  */
  if not (select public.can_access('exams', false)) then
    if not (
      p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and exists (
        select 1
          from public.exam_assessment_group_members m
         where m.group_id = p_group_id
           and (select public.exam_result_published(m.exam_id, p_student_id))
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
     * One row per subject per member assessment. `exam_marks` is the
     * per-subject result 0105 maintains, so this composes that arithmetic
     * rather than re-deriving it — 0106's rule: one answer to "what did this
     * child get", and everything else reads it.
     *
     * An absentee is a real nought whose maximum stays in the denominator;
     * a subject with no row at all has not been keyed and simply is not here.
     */
    select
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
        on em.exam_id = mem.exam_id and em.student_id = p_student_id
      -- The map first, because the allocation may only be reachable through it:
      -- a totalled mark carries the map and leaves `class_subject_id` null.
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
      row_number() over (partition by l.subject order by l.share desc) as best_rank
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
     * property of the subject, not of the assessment. Without the window, the
     * only per-row figure available is `share` — what the assessment would be
     * worth ON ITS OWN out of the group's whole maximum — and adding two of
     * those gives 24.5 + 25 = 49.5 for a child who scored 49 out of 50. Twice
     * the right answer, and it looks like a plausible mark.
     */
    select
      k.*,
      sum(k.max_marks) over (partition by k.subject) as subject_max
      from kept k
  ),
  gathered as (
    select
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
     group by k.subject
  )
  select
    g.subject,
    g.sort_order,
    v_converts                    as max_marks,
    round(g.combined, v_dp)       as marks_obtained,
    g.raw_obtained,
    g.raw_out_of,
    g.counted,
    v_members                     as in_group
    from gathered g
   order by g.sort_order, g.subject;
end $function$

