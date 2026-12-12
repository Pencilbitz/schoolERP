/**
 * 0337 — the rounding a board states, and the scope it is stated at.
 *
 * ── What this fixes ────────────────────────────────────────────────────────
 * `exam_results` computed the aggregate as `round(total * 100 / out_of, 2)`
 * and handed that number to `grade_for()` and to the aggregate pass test. Two
 * decimals, always, rounded half-away-from-zero — which is one board's rule
 * written into the engine as though it were arithmetic.
 *
 * It is not. A child on 89.5% is an A on a board that rounds a percentage up
 * to the whole number and a B on one that truncates, and both boards are
 * common. The same disagreement decides whether 32.6% clears a 33% aggregate.
 * So the rule becomes configuration, and it hangs off the table that already
 * holds "how a result is judged" — which means it inherits that table's
 * scoping for free: a school rule, overridden per class, overridden per
 * assessment, resolved most-specific-first by `exam_passfail_config()`.
 *
 * ── Why it rounds once, at the aggregate ──────────────────────────────────
 * Rounding each subject and then summing is a different number from summing
 * and rounding once, and the second is what a mark sheet shows: the subject
 * columns print the marks that were entered, and the percentage under them is
 * the school's one derived figure. Rounding the subject shortfalls as well
 * would also quietly move the pass mark of every paper, which is `pass_marks`
 * on the subject and not this policy's business.
 */

alter table public.exam_passfail_configs
  add column if not exists round_mode text not null default 'half_up'
    check (round_mode in ('none', 'half_up', 'up', 'down')),
  add column if not exists round_decimals int not null default 2
    check (round_decimals between 0 and 2);

comment on column public.exam_passfail_configs.round_mode is
  'How the aggregate percentage is rounded before it is graded and judged: none (as computed, two decimals), half_up (0.5 goes up), up (always up — ceiling), down (always down — truncate).';
comment on column public.exam_passfail_configs.round_decimals is
  'How many decimals survive the rounding. 0 is the whole number most boards print.';

/**
 * Round one percentage the way a school's rule says.
 *
 * `up` and `down` are a ceiling and a floor at the chosen scale rather than a
 * "round half" — a board that says "always round up" means 89.01 is 90, not
 * that 89.5 is. `half_up` is Postgres's own `round()`, which is half away from
 * zero; a percentage is never negative here, so that is half up.
 */
create or replace function public.round_result_percent(
  p_percent  numeric,
  p_mode     text,
  p_decimals int
)
returns numeric language sql immutable as $$
  select case
    when p_percent is null then null
    when coalesce(p_mode, 'half_up') = 'none' then round(p_percent, 2)
    when p_mode = 'up'   then ceil(p_percent  * power(10, coalesce(p_decimals, 2)))
                              / power(10, coalesce(p_decimals, 2))
    when p_mode = 'down' then floor(p_percent * power(10, coalesce(p_decimals, 2)))
                              / power(10, coalesce(p_decimals, 2))
    else round(p_percent, coalesce(p_decimals, 2))
  end
$$;

comment on function public.round_result_percent(numeric, text, int) is
  'The school rule for turning a computed percentage into the one printed and graded. 0337.';

/* -------------------------------------------------------------------------- */
/* The results engine, rounding the way the school says                       */
/*                                                                            */
/* Recreated whole rather than patched, because a function has no diff: this  */
/* is 0131's body — renamed to `exam_results_all` by 0140 — with the rounding */
/* rule resolved beside the pass rule and applied to the one derived figure   */
/* every other column is computed from.                                       */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_results_all(
  p_exam_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id       uuid,
  roll_no          int,
  student_name     text,
  subjects_counted int,
  subjects_failed  int,
  total            numeric,
  out_of           numeric,
  percent          numeric,
  grade            text,
  grace_marks      numeric,
  result_status    text,
  rank             int,
  rank_of          int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school   uuid;
  v_rank     public.exam_rank_configs;
  v_pf       public.exam_passfail_configs;
  v_enabled  boolean;
  v_scope    text;
  v_exclude  boolean;
  v_tie      uuid;
  v_mode     text;
  v_minsub   numeric;
  v_minagg   numeric;
  v_gmarks   numeric;
  v_gsubs    int;
  v_compart  int;
  v_pass     text;
  v_fail     text;
  v_comp     text;
  v_rmode    text;
  v_rdec     int;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(p_exam_id, p_class_id);
  v_pf   := public.exam_passfail_config(p_exam_id, p_class_id);

  v_enabled := coalesce(v_rank.enabled, true);
  v_scope   := coalesce(v_rank.scope, 'class');
  v_exclude := coalesce(v_rank.exclude_co_scholastic, true);
  v_tie     := v_rank.tie_break_subject_id;

  v_mode    := coalesce(v_pf.mode, 'each_subject');
  v_minsub  := coalesce(v_pf.min_subject_percent, 33);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_gmarks  := coalesce(v_pf.grace_max_marks, 0);
  v_gsubs   := coalesce(v_pf.grace_max_subjects, 0);
  v_compart := coalesce(v_pf.compartment_max_subjects, 0);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');
  v_comp    := coalesce(v_pf.label_compartment, 'Compartment');
  -- 0337. The board's rounding, resolved with the rest of the pass rule — so a
  -- class or an assessment that overrides how a result is judged overrides how
  -- its percentage is rounded in the same row.
  v_rmode   := coalesce(v_pf.round_mode, 'half_up');
  v_rdec    := coalesce(v_pf.round_decimals, 2);

  return query
  with roll as (
    select s.id, s.roll_no,
           btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')) as name
      from public.students s
     where s.class_id = p_class_id
       and s.status = 'active'
       and (p_section_id is null or s.section_id = p_section_id)
  ),
  /**
   * A subject line, from either mark lineage, with the subject resolved through
   * the ONE subject list (0131). `is_graded` is what has meant "counts towards
   * the percentage" since 0015, and `subject_type` is what says co-scholastic —
   * so neither needed inventing.
   */
  lines as (
    select
      em.student_id,
      em.max_marks,
      em.marks_obtained,
      em.is_absent,
      coalesce(em.pass_marks, round(em.max_marks * v_minsub / 100, 2)) as needs,
      coalesce(m.counts_to_total, sub.is_graded, true)                 as counts,
      coalesce(sub.subject_type, 'core')                               as subject_type,
      sub.id                                                           as subject_id
      from public.exam_marks em
      left join public.exam_subject_maps m on m.id = em.subject_map_id
      left join public.class_subjects cs
             on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
      left join public.subjects sub on sub.id = cs.subject_id
     where em.exam_id = p_exam_id
       and em.student_id in (select id from roll)
  ),
  counted as (
    select * from lines
     where counts
       and not (v_exclude and subject_type = 'co_scholastic')
  ),
  shortfalls as (
    select c.*,
           case
             when c.is_absent or c.marks_obtained is null then c.needs
             when c.marks_obtained >= c.needs then 0
             else c.needs - c.marks_obtained
           end as shortfall
      from counted c
  ),
  graced as (
    select s.*,
           case
             when s.shortfall > 0
              and s.shortfall <= v_gmarks
              and row_number() over (
                    partition by s.student_id
                    order by case when s.shortfall > 0 and s.shortfall <= v_gmarks
                                  then s.shortfall else null end asc nulls last
                  ) <= v_gsubs
             then s.shortfall
             else 0
           end as grace
      from shortfalls s
  ),
  per_student as (
    select
      g.student_id,
      count(*)::int                                          as subjects_counted,
      count(*) filter (where g.shortfall - g.grace > 0)::int  as subjects_failed,
      sum(coalesce(g.marks_obtained, 0) + g.grace)            as total,
      sum(g.max_marks)                                        as out_of,
      sum(g.grace)                                            as grace_marks
      from graced g
     group by g.student_id
  ),
  tie as (
    select l.student_id, max(l.marks_obtained) as marks
      from lines l
     where v_tie is not null and l.subject_id = v_tie
     group by l.student_id
  ),
  summarised as (
    select
      r.id                                             as student_id,
      r.roll_no,
      r.name,
      coalesce(p.subjects_counted, 0)                  as subjects_counted,
      coalesce(p.subjects_failed, 0)                   as subjects_failed,
      round(coalesce(p.total, 0), 2)                   as total,
      round(coalesce(p.out_of, 0), 2)                  as out_of,
      -- Rounded ONCE, here, by the school's rule (0337): every figure below —
      -- the grade, the aggregate pass test, the rank order — reads this column,
      -- so rounding it in one place is what stops a card from printing 89.5%
      -- beside the A that 90 earned.
      case when coalesce(p.out_of, 0) > 0
           then public.round_result_percent(
                  p.total * 100 / p.out_of, v_rmode, v_rdec) end as percent,
      round(coalesce(p.grace_marks, 0), 2)             as grace_marks,
      t.marks                                          as tie_marks
      from roll r
      left join per_student p on p.student_id = r.id
      left join tie t on t.student_id = r.id
  ),
  judged as (
    select
      s.*,
      public.grade_for(v_school, s.percent) as grade,
      case
        when s.subjects_counted = 0 then null
        when (v_mode in ('each_subject', 'both') and s.subjects_failed > 0)
          or (v_mode in ('aggregate', 'both') and coalesce(s.percent, 0) < v_minagg)
        then case
               when v_compart > 0
                and s.subjects_failed > 0
                and s.subjects_failed <= v_compart
                and coalesce(s.percent, 0) >= v_minagg
               then v_comp
               else v_fail
             end
        else v_pass
      end as result_status
      from summarised s
  ),
  ranked as (
    select
      j.*,
      case when v_enabled and v_scope in ('class', 'section') and j.percent is not null
           then rank() over (
                  order by j.percent desc nulls last, j.tie_marks desc nulls last, j.name asc)
      end::int as place,
      count(*) filter (where j.percent is not null) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id, ranked.roll_no, ranked.name,
    ranked.subjects_counted, ranked.subjects_failed,
    ranked.total, ranked.out_of, ranked.percent, ranked.grade,
    ranked.grace_marks, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.name;
end $$;

revoke all on function public.exam_results_all(uuid, uuid, uuid)
  from public, anon, authenticated;

comment on function public.exam_results_all(uuid, uuid, uuid) is
  'The whole class, ungated. NOT granted to anyone: reachable only from '
  'exam_results() (staff, page-gated) and my_child_result_summary() (one family, '
  'their own child). 0337 gave it the school''s rounding rule.';
