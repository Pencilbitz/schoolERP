/**
 * 0338 — which grading scale applies, decided above the subject.
 *
 * ── What was missing ───────────────────────────────────────────────────────
 * A scale could be named in exactly two places: on a subject inside one
 * assessment (`exam_subject_maps.grade_scale_id`), on a column inside that
 * subject (`exam_activities.grade_scale_id`), and otherwise the school's one
 * default scale was used for everything. `exam_results` graded every child in
 * every class against `grade_for(school, percent)` — the default, always.
 *
 * That is not how a school states it. "The primary school is graded A–D, the
 * seniors on the CBSE eight-point" is a CLASS rule; "the half-yearly prints
 * grades, the unit tests print marks against the simple scale" is an
 * ASSESSMENT rule; and "term 1 and term 2 are graded on the same scale as the
 * annual" is a TERM rule. Under the old shape each of those had to be applied
 * by hand to every subject of every assessment, and one subject missed is one
 * report card that grades 87% differently from the one beside it.
 *
 * ── The shape ──────────────────────────────────────────────────────────────
 * One rule table, three nullable scope columns, most-specific-first — the same
 * shape 0106 uses for rank and pass/fail, and the same shape 0337's rounding
 * inherited, so a school learns the idea once:
 *
 *     assessment  →  class  →  term  →  the school's default scale
 *
 * ── Why a subject can still overrule all of it ────────────────────────────
 * Co-scholastic subjects are graded on a list while the rest of the card is
 * graded on percentages, in the same assessment, for the same child. That is
 * per-subject by nature and `exam_subject_maps.grade_scale_id` stays exactly
 * where it is. This table decides what a subject that names NOTHING falls back
 * to, and what the aggregate on the card is graded against — which is the
 * figure no subject owns and which, until now, no school could choose.
 */

create table if not exists public.exam_grade_scale_rules (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,

  /**
   * How specific this rule is. All three null is the school's rule — which is
   * a row that names a scale explicitly, rather than the implicit "whichever
   * scale carries is_default". Both exist: `is_default` remains what a school
   * with no rules at all falls back to.
   */
  term_id    uuid references public.terms(id)   on delete cascade,
  class_id   uuid references public.classes(id) on delete cascade,
  exam_id    uuid references public.exams(id)   on delete cascade,

  scale_id   uuid not null references public.grade_scales(id) on delete cascade,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

/*
  One rule per scope, enforced the way 0106 enforces it: a partial unique index
  per shape. A row may name at most ONE scope — the check below — because
  "term 2 of Grade 9" is a fourth resolution order to explain and nobody has
  asked for it. The four indexes and the check together mean every row is
  exactly one of: the school's, a term's, a class's, an assessment's.
*/
alter table public.exam_grade_scale_rules
  drop constraint if exists exam_grade_scale_rules_one_scope;
alter table public.exam_grade_scale_rules
  add constraint exam_grade_scale_rules_one_scope check (
    (case when term_id  is not null then 1 else 0 end) +
    (case when class_id is not null then 1 else 0 end) +
    (case when exam_id  is not null then 1 else 0 end) <= 1
  );

create unique index if not exists uq_grade_scale_rule_school
  on public.exam_grade_scale_rules (school_id)
  where term_id is null and class_id is null and exam_id is null;
create unique index if not exists uq_grade_scale_rule_term
  on public.exam_grade_scale_rules (term_id) where term_id is not null;
create unique index if not exists uq_grade_scale_rule_class
  on public.exam_grade_scale_rules (class_id) where class_id is not null;
create unique index if not exists uq_grade_scale_rule_exam
  on public.exam_grade_scale_rules (exam_id) where exam_id is not null;

comment on table public.exam_grade_scale_rules is
  'Which grading scale a scope grades against — assessment, class or term, most '
  'specific first, falling back to the school rule and then to the scale marked '
  'is_default. A subject may still name its own (0104); this is what the rest of '
  'the card and the aggregate use. 0338.';

select public.apply_tenant_rls('exam_grade_scale_rules', 'exams');

/**
 * The scale one assessment-and-class grades against.
 *
 * The term is not a parameter: it is a property of the assessment, and asking
 * a caller for both invites the pair that disagree. A null answer means the
 * school has stated nothing at all, and `grade_for(school, percent, null)`
 * already resolves that to the default scale — so callers can pass this
 * straight through without a fallback of their own.
 */
create or replace function public.exam_grade_scale(p_exam_id uuid, p_class_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  with scoped as (
    select r.scale_id,
           case
             when r.exam_id  is not null then 3
             when r.class_id is not null then 2
             when r.term_id  is not null then 1
             else 0
           end as specificity
      from public.exam_grade_scale_rules r
     where (r.exam_id  = p_exam_id  or r.exam_id  is null)
       and (r.class_id = p_class_id or r.class_id is null)
       and (r.term_id is null
            or r.term_id = (select e.term_id from public.exams e where e.id = p_exam_id))
  )
  select scale_id from scoped order by specificity desc limit 1
$$;

revoke all on function public.exam_grade_scale(uuid, uuid) from public, anon;
grant execute on function public.exam_grade_scale(uuid, uuid) to authenticated;

/**
 * The same question for a whole term, where there is no assessment to ask
 * through — the term aggregate grades a figure that belongs to no single
 * assessment, so an assessment-level rule has nothing to say about it.
 */
create or replace function public.term_grade_scale(p_term_id uuid, p_class_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  with scoped as (
    select r.scale_id,
           case
             when r.class_id is not null then 2
             when r.term_id  is not null then 1
             else 0
           end as specificity
      from public.exam_grade_scale_rules r
     where r.exam_id is null
       and (r.class_id = p_class_id or r.class_id is null)
       and (r.term_id  = p_term_id  or r.term_id  is null)
  )
  select scale_id from scoped order by specificity desc limit 1
$$;

revoke all on function public.term_grade_scale(uuid, uuid) from public, anon;
grant execute on function public.term_grade_scale(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* The two engines, grading against the resolved scale                        */
/*                                                                            */
/* Both recreated whole — a function has no diff. `exam_results_all` is        */
/* 0337's body with the scale resolved beside the rounding; `exam_term_results`*/
/* is 0134's, with the term's scale resolved the same way. Everything else in  */
/* both is untouched.                                                         */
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
  v_scale    uuid;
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

  -- 0338. Which scale this assessment-and-class is graded against: the
  -- assessment's rule, else the class's, else the term's, else null — which
  -- `grade_for` already reads as the school's default scale.
  v_scale   := public.exam_grade_scale(p_exam_id, p_class_id);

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
      public.grade_for(v_school, s.percent, v_scale) as grade,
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

create or replace function public.exam_term_results(
  p_term_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id           uuid,
  roll_no              int,
  student_name         text,
  /** How many of the term's assessments this child has a result in. */
  assessments_counted  int,
  /** How many the term holds at all, so a card can say "2 of 3". */
  assessments_in_term  int,
  /**
   * The share of the term's weight those results cover, as a percentage.
   * 100 once everything is keyed; less while a term is in progress, and the
   * figure below is the average over exactly this much of it.
   */
  weight_used          numeric,
  percent              numeric,
  grade                text,
  result_status        text,
  rank                 int,
  rank_of              int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_rank    public.exam_rank_configs;
  v_pf      public.exam_passfail_configs;
  v_enabled boolean;
  v_scope   text;
  v_minagg  numeric;
  v_pass    text;
  v_fail    text;
  v_scale   uuid;
  v_total_w numeric;
  v_count   int;
begin
  select t.school_id into v_school from public.terms t where t.id = p_term_id;
  if v_school is null then return; end if;

  -- The term's rule, not any one assessment's: a term aggregate is not the
  -- property of the exam that happened to be last.
  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);

  v_enabled := coalesce(v_rank.enabled, true);
  v_scope   := coalesce(v_rank.scope, 'class');
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  -- 0338. A term's aggregate belongs to no single assessment, so an
  -- assessment-level rule has nothing to say about it: the class's rule, then
  -- the term's, then the school's default.
  v_scale   := public.term_grade_scale(p_term_id, p_class_id);

  -- Assessments with no weight are informational and take no part in the term.
  select coalesce(sum(e.weightage), 0), count(*)
    into v_total_w, v_count
    from public.exams e
   where e.term_id = p_term_id and e.weightage > 0;

  if v_count = 0 or v_total_w = 0 then return; end if;

  return query
  with assessments as (
    select e.id, e.weightage
      from public.exams e
     where e.term_id = p_term_id and e.weightage > 0
  ),
  scored as (
    select r.student_id, r.roll_no, r.student_name, a.weightage, r.percent
      from assessments a
      cross join lateral public.exam_results(a.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)                                   as roll_no,
      max(s.student_name)                              as student_name,
      count(*)::int                                    as counted,
      sum(s.weightage)                                 as weight,
      -- The weighted mean over the assessments that exist, which is why the
      -- denominator is `sum(weightage)` and not the term's whole weight.
      round(sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0), 2) as percent
      from scored s
     group by s.student_id
  ),
  judged as (
    select
      p.*,
      round(p.weight * 100 / v_total_w, 2)         as weight_used,
      public.grade_for(v_school, p.percent, v_scale) as grade,
      case when p.percent >= v_minagg then v_pass else v_fail end as result_status
      from per_student p
  ),
  ranked as (
    select
      j.*,
      case when v_enabled and v_scope in ('class', 'section')
           then rank() over (order by j.percent desc nulls last, j.student_name asc)
      end::int                                     as place,
      count(*) over ()::int                        as ranked_of
      from judged j
  )
  select
    ranked.student_id,
    ranked.roll_no,
    ranked.student_name,
    ranked.counted,
    v_count,
    ranked.weight_used,
    ranked.percent,
    ranked.grade,
    ranked.result_status,
    ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.student_name;
end $$;

revoke all on function public.exam_term_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_term_results(uuid, uuid, uuid) to authenticated;
