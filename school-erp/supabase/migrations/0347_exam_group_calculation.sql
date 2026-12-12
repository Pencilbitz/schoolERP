-- =============================================================================
-- 0347 — HOW A GROUP CALCULATES: sum, average, best-of, and when to round.
--
-- 0346 gave a group one arithmetic: add the marks, scale into `converts_to`.
-- That is the commonest answer and it is not the only one a school gives, and
-- the difference is not cosmetic — it changes what a child scores.
--
-- ── Sum and Average are the same number until the maxima differ ───────────
-- Two unit tests out of 50 each: adding them and scaling to 50 gives the same
-- figure as averaging them. That is why "sum or average" reads like a
-- preference. It stops being one the moment a school groups a 50-mark test with
-- a 100-mark one:
--
--   sum      → (m1 + m2) / 150 × converts_to   the bigger paper counts double
--   average  → (m1/50 + m2/100) / 2 × converts_to   each paper counts once
--
-- Both are defensible. A school that ran a short test and a long one and wants
-- them to count equally means AVERAGE, and a school totalling a year's work
-- means SUM. Guessing on their behalf produces a report card that is wrong by
-- an amount nobody can see.
--
-- ── Best-of-N, because a school that runs four tests rarely counts four ────
-- "Best three of four unit tests" is a real and common rule. It is an average
-- over the highest N shares, so it composes with the above rather than being a
-- fourth thing.
--
-- ── Round & Add versus Add & Round ────────────────────────────────────────
-- 4.6 and 3.7. Round each, then add → 5 + 4 = 9. Add, then round → 8.3 → 8.
-- A whole mark, on every subject, on every card. Schools have a house rule and
-- it is not always the same one, so it is asked rather than assumed. 0337 added
-- rounding at the result level; this is the same question one level down, and
-- the answer is deliberately per group — a school may round its unit tests and
-- not its finals.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The columns                                                             */
/* -------------------------------------------------------------------------- */

alter table public.exam_assessment_groups
  add column if not exists calc_method text not null default 'sum',
  add column if not exists best_of_n int,
  add column if not exists rounding text not null default 'add_round',
  add column if not exists decimals int not null default 2,
  add column if not exists short_name text,
  add column if not exists cut_off_percent numeric(5, 2),
  /** Which scale the group's own letter is read on. Null is the school default. */
  add column if not exists grade_scale_id uuid references public.grade_scales(id) on delete set null;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'exam_assessment_groups_calc_check') then
    alter table public.exam_assessment_groups add constraint exam_assessment_groups_calc_check
      check (calc_method in ('sum', 'average', 'best_of'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'exam_assessment_groups_rounding_check') then
    alter table public.exam_assessment_groups add constraint exam_assessment_groups_rounding_check
      check (rounding in ('round_add', 'add_round'));
  end if;

  if not exists (select 1 from pg_constraint where conname = 'exam_assessment_groups_decimals_check') then
    alter table public.exam_assessment_groups add constraint exam_assessment_groups_decimals_check
      check (decimals between 0 and 3);
  end if;

  /* `best_of` without an N is a rule with a hole in it, and an N on any other
     method is a number nothing reads — either way the setup screen and the
     arithmetic would disagree about what was asked for. */
  if not exists (select 1 from pg_constraint where conname = 'exam_assessment_groups_best_of_check') then
    alter table public.exam_assessment_groups add constraint exam_assessment_groups_best_of_check
      check (
        (calc_method = 'best_of' and best_of_n is not null and best_of_n >= 1)
        or (calc_method <> 'best_of' and best_of_n is null)
      );
  end if;
end $$;

comment on column public.exam_assessment_groups.calc_method is
  'sum: marks added and scaled. average: each assessment''s share counts equally whatever it is out of. best_of: the average of the best N shares (0347).';
comment on column public.exam_assessment_groups.rounding is
  'round_add rounds each assessment''s contribution before adding (4.6, 3.7 -> 5, 4 -> 9); add_round adds first and rounds once (8.3 -> 8).';

/* -------------------------------------------------------------------------- */
/* 2. The arithmetic, with the method honoured                                */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_group_subject_lines(
  p_group_id   uuid,
  p_student_id uuid
)
returns table (
  subject        text,
  sort_order     int,
  max_marks      numeric,
  marks_obtained numeric,
  raw_obtained   numeric,
  raw_out_of     numeric,
  counted        int,
  in_group       int
)
language plpgsql stable security definer set search_path = '' as $$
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
      left join public.class_subjects cs on cs.id = em.class_subject_id
      left join public.subjects sub on sub.id = cs.subject_id
      left join public.exam_subject_maps map on map.id = em.subject_map_id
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
end $$;

revoke all on function public.exam_group_subject_lines(uuid, uuid) from public, anon;
grant execute on function public.exam_group_subject_lines(uuid, uuid) to authenticated, service_role;

comment on function public.exam_group_subject_lines(uuid, uuid) is
  'One row per subject for an assessment group, combined by its own calc_method and rounding (0346, 0347).';
