/**
 * 0348 — the rank rule says what a rank is FROM, not only who it is among.
 *
 * ── What a school could not state ──────────────────────────────────────────
 * 0106 gave the rank rule three questions: rank at all, ranked against whom,
 * and what breaks a tie. Every school it was shown to since asked the same
 * four it could not answer:
 *
 *   1. "Ranked on what number?" A school whose subjects are marked out of
 *      different totals — 100 for the mains, 50 for the second language —
 *      ranks on the percentage. A school where every paper is out of 100 ranks
 *      on the total, and wants the total printed as the reason. Until now the
 *      engine ranked on the percentage always, so the second school's rank
 *      list was right by accident and its ordering unexplainable.
 *
 *   2. "Do the subjects count equally?" Adding a 100-mark paper to a 50-mark
 *      one weights the first twice, which is correct for a board total and
 *      wrong for "who is the best all-rounder". `marks_source = 'scaled'`
 *      brings every subject to a common hundred BEFORE they are added, so each
 *      subject moves the ordering by the same amount.
 *
 *   3. "Do children who failed take a place?" Two houses: a school that ranks
 *      the whole cohort and lets a failed child come 14th, and a school where
 *      a rank is a reward and a failed child has none. A third states it as an
 *      order rather than an exclusion — everybody who passed, then everybody
 *      who did not — which is `passed_first`.
 *
 *   4. "After two children share second, is the next one third or fourth?"
 *      1-2-2-4 is standard competition ranking and what most boards print;
 *      1-2-2-3 is dense ranking and what some primary schools prefer. The
 *      engine has always done the first and no school could ask for the other.
 *
 * ── And a rank inside one subject ──────────────────────────────────────────
 * `scope = 'subject'` has meant "rank per subject INSTEAD of overall" since
 * 0106 — one either/or. What a report card actually wants is both: 4th in the
 * class, 1st in Mathematics. `subject_rank` is therefore a switch beside the
 * scope rather than a value of it, and `exam_subject_ranks()` below is the
 * function that answers it. The old scope value keeps working untouched.
 *
 * ── Why the engines are recreated whole ────────────────────────────────────
 * A function has no diff. Both bodies below are 0338's, with the rank window
 * replaced; everything above the `ranked` CTE is character-for-character what
 * 0338 shipped.
 */

/* -------------------------------------------------------------------------- */
/* 1. The four new answers, on the rule that already resolves per scope        */
/* -------------------------------------------------------------------------- */

alter table public.exam_rank_configs
  add column if not exists subject_rank  boolean not null default false,
  add column if not exists marks_source  text    not null default 'obtained',
  add column if not exists measure       text    not null default 'percent',
  add column if not exists include_failed boolean not null default true,
  add column if not exists passed_first  boolean not null default false,
  add column if not exists skip_ranks    boolean not null default true;

do $$
begin
  alter table public.exam_rank_configs
    add constraint exam_rank_configs_marks_source_check
    check (marks_source in ('obtained', 'scaled'));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.exam_rank_configs
    add constraint exam_rank_configs_measure_check
    check (measure in ('marks', 'percent'));
exception when duplicate_object then null;
end $$;

comment on column public.exam_rank_configs.subject_rank is
  'Also publish a place within each subject — 1st in Mathematics — alongside '
  'the overall one. Answered by exam_subject_ranks(). 0348.';

comment on column public.exam_rank_configs.marks_source is
  '`obtained` adds the subject marks as they were scored, so a 100-mark paper '
  'moves the ordering twice as far as a 50-mark one. `scaled` brings every '
  'subject to a common hundred first, so each subject counts equally. 0348.';

comment on column public.exam_rank_configs.measure is
  'Which figure the order is read from: the total, or the percentage. With '
  'marks_source = scaled the total IS the scaled total. 0348.';

comment on column public.exam_rank_configs.include_failed is
  'Off means a child who did not pass takes no place and is out of the '
  'denominator — "3 of 28" counts the 28 who could be ranked. 0348.';

comment on column public.exam_rank_configs.passed_first is
  'Everybody who passed is ranked above everybody who did not, whatever the '
  'marks say. Meaningless when include_failed is off, and the form says so. 0348.';

comment on column public.exam_rank_configs.skip_ranks is
  'On is 1st, 2nd, 2nd, 4th — standard competition ranking, what most boards '
  'print. Off is 1st, 2nd, 2nd, 3rd — dense ranking. 0348.';

/* -------------------------------------------------------------------------- */
/* 2. The assessment engine                                                   */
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
  v_school    uuid;
  v_rank      public.exam_rank_configs;
  v_pf        public.exam_passfail_configs;
  v_enabled   boolean;
  v_scope     text;
  v_exclude   boolean;
  v_tie       uuid;
  v_source    text;
  v_measure   text;
  v_incfail   boolean;
  v_passfirst boolean;
  v_skip      boolean;
  v_mode      text;
  v_minsub    numeric;
  v_minagg    numeric;
  v_gmarks    numeric;
  v_gsubs     int;
  v_compart   int;
  v_pass      text;
  v_fail      text;
  v_comp      text;
  v_rmode     text;
  v_rdec      int;
  v_scale     uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(p_exam_id, p_class_id);
  v_pf   := public.exam_passfail_config(p_exam_id, p_class_id);

  v_enabled   := coalesce(v_rank.enabled, true);
  v_scope     := coalesce(v_rank.scope, 'class');
  v_exclude   := coalesce(v_rank.exclude_co_scholastic, true);
  v_tie       := v_rank.tie_break_subject_id;
  -- 0348. Spelled out with the same coalesce idiom as everything above it, so
  -- "no rank rule at all" keeps meaning exactly one thing: the behaviour this
  -- engine had before there was a rule to write.
  v_source    := coalesce(v_rank.marks_source, 'obtained');
  v_measure   := coalesce(v_rank.measure, 'percent');
  v_incfail   := coalesce(v_rank.include_failed, true);
  v_passfirst := coalesce(v_rank.passed_first, false);
  v_skip      := coalesce(v_rank.skip_ranks, true);

  v_mode    := coalesce(v_pf.mode, 'each_subject');
  v_minsub  := coalesce(v_pf.min_subject_percent, 33);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_gmarks  := coalesce(v_pf.grace_max_marks, 0);
  v_gsubs   := coalesce(v_pf.grace_max_subjects, 0);
  v_compart := coalesce(v_pf.compartment_max_subjects, 0);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');
  v_comp    := coalesce(v_pf.label_compartment, 'Compartment');
  v_rmode   := coalesce(v_pf.round_mode, 'half_up');
  v_rdec    := coalesce(v_pf.round_decimals, 2);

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
      sum(g.grace)                                            as grace_marks,
      /**
       * 0348. Every subject brought to a common hundred and then added. This
       * is computed for every result whether or not the school ranks on it —
       * one extra sum over rows already in hand, against a second pass over
       * the marks for the schools that do.
       */
      sum(case when g.max_marks > 0
               then (coalesce(g.marks_obtained, 0) + g.grace) * 100 / g.max_marks
               else 0 end)                                    as scaled_total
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
      case when coalesce(p.out_of, 0) > 0
           then public.round_result_percent(
                  p.total * 100 / p.out_of, v_rmode, v_rdec) end as percent,
      round(coalesce(p.grace_marks, 0), 2)             as grace_marks,
      round(coalesce(p.scaled_total, 0), 4)            as scaled_total,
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
  /**
   * ── Why eligibility is the FIRST sort key and not a WHERE ────────────────
   * `rank()` counts every row the window sees, so a row that is not entitled
   * to a place still CONSUMES one: that is how, before 0106's `nulls last`,
   * the unmarked half of a class took the top places. `include_failed = false`
   * introduces a second kind of row that must not consume a place, and it
   * cannot be filtered out here because the function returns those children —
   * with their marks, their grade and their result — and only withholds the
   * rank. So both kinds sort to the bottom, and the CASE below withholds the
   * place they were never going to be given.
   */
  ranked as (
    select
      j.*,
      case when v_enabled
            and v_scope in ('class', 'section')
            and j.percent is not null
            and (v_incfail or j.result_status = v_pass)
           then case when v_skip then rank() over w else dense_rank() over w end
      end::int as place,
      count(*) filter (
        where j.percent is not null and (v_incfail or j.result_status = v_pass)
      ) over ()::int as ranked_of
      from judged j
    window w as (
      order by
        case when j.percent is null
               or not (v_incfail or j.result_status = v_pass)
             then 1 else 0 end,
        case when v_passfirst
              and coalesce(j.result_status, v_fail) <> v_pass
             then 1 else 0 end,
        case
          when v_source = 'scaled' and v_measure = 'percent'
            then round(j.scaled_total / nullif(j.subjects_counted, 0), 4)
          when v_source = 'scaled' then j.scaled_total
          when v_measure = 'marks' then j.total
          else j.percent
        end desc nulls last,
        j.tie_marks desc nulls last,
        j.name asc)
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
  'their own child). 0348 replaced the rank window — see that migration.';

/* -------------------------------------------------------------------------- */
/* 3. The term engine                                                         */
/*                                                                            */
/* A term aggregate has ONE figure — the weighted mean of the assessments in  */
/* it — so `marks_source` and `measure` have nothing to choose between here   */
/* and are deliberately not read. The three rules about WHO is ranked and how */
/* the numbers run do apply, and a school that says "no rank for a child who  */
/* failed" plainly means it about the term card as well as the unit test.     */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_term_results(
  p_term_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id           uuid,
  roll_no              int,
  student_name         text,
  assessments_counted  int,
  assessments_in_term  int,
  weight_used          numeric,
  percent              numeric,
  grade                text,
  result_status        text,
  rank                 int,
  rank_of              int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school    uuid;
  v_rank      public.exam_rank_configs;
  v_pf        public.exam_passfail_configs;
  v_enabled   boolean;
  v_scope     text;
  v_incfail   boolean;
  v_passfirst boolean;
  v_skip      boolean;
  v_minagg    numeric;
  v_pass      text;
  v_fail      text;
  v_scale     uuid;
  v_total_w   numeric;
  v_count     int;
begin
  select t.school_id into v_school from public.terms t where t.id = p_term_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);

  v_enabled   := coalesce(v_rank.enabled, true);
  v_scope     := coalesce(v_rank.scope, 'class');
  v_incfail   := coalesce(v_rank.include_failed, true);
  v_passfirst := coalesce(v_rank.passed_first, false);
  v_skip      := coalesce(v_rank.skip_ranks, true);

  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  v_scale   := public.term_grade_scale(p_term_id, p_class_id);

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
      case when v_enabled
            and v_scope in ('class', 'section')
            and (v_incfail or j.result_status = v_pass)
           then case when v_skip then rank() over w else dense_rank() over w end
      end::int                                     as place,
      count(*) filter (
        where v_incfail or j.result_status = v_pass
      ) over ()::int                               as ranked_of
      from judged j
    window w as (
      order by
        case when not (v_incfail or j.result_status = v_pass) then 1 else 0 end,
        case when v_passfirst and j.result_status <> v_pass then 1 else 0 end,
        j.percent desc nulls last,
        j.student_name asc)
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

/* -------------------------------------------------------------------------- */
/* 4. A place inside one subject                                              */
/*                                                                            */
/* ── Why this is a second function and not a column ────────────────────────  */
/* `exam_results()` returns one row per child. A subject rank is one row per   */
/* child PER SUBJECT, so it cannot be a column there without either widening  */
/* the row to one column per subject — which no school's subject list holds    */
/* still long enough for — or repeating every child once per subject and       */
/* breaking every caller that counts rows to count children.                  */
/*                                                                            */
/* It reads the same lineage the results engine reads, applies the same three  */
/* rules about who may take a place, and is silent unless the rule asks for    */
/* it: a school that has not switched subject ranks on gets no rows, not zero  */
/* ranks, so a report card block can tell "off" from "not entered yet".       */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_subject_ranks_all(
  p_exam_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id     uuid,
  roll_no        int,
  student_name   text,
  subject_id     uuid,
  subject_name   text,
  marks_obtained numeric,
  max_marks      numeric,
  percent        numeric,
  rank           int,
  rank_of        int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school   uuid;
  v_rank     public.exam_rank_configs;
  v_pf       public.exam_passfail_configs;
  v_enabled  boolean;
  v_on       boolean;
  v_exclude  boolean;
  v_incfail  boolean;
  v_skip     boolean;
  v_minsub   numeric;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(p_exam_id, p_class_id);
  v_pf   := public.exam_passfail_config(p_exam_id, p_class_id);

  v_enabled := coalesce(v_rank.enabled, true);
  v_on      := coalesce(v_rank.subject_rank, false);
  v_exclude := coalesce(v_rank.exclude_co_scholastic, true);
  v_incfail := coalesce(v_rank.include_failed, true);
  v_skip    := coalesce(v_rank.skip_ranks, true);
  v_minsub  := coalesce(v_pf.min_subject_percent, 33);

  -- Off is silence, not a table of nulls.
  if not (v_enabled and v_on) then return; end if;

  return query
  with roll as (
    select s.id, s.roll_no,
           btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')) as name
      from public.students s
     where s.class_id = p_class_id
       and s.status = 'active'
       and (p_section_id is null or s.section_id = p_section_id)
  ),
  lines as (
    select
      em.student_id,
      em.max_marks,
      em.marks_obtained,
      em.is_absent,
      coalesce(em.pass_marks, round(em.max_marks * v_minsub / 100, 2)) as needs,
      coalesce(m.counts_to_total, sub.is_graded, true)                 as counts,
      coalesce(sub.subject_type, 'core')                               as subject_type,
      sub.id                                                           as subject_id,
      sub.name                                                         as subject_name
      from public.exam_marks em
      left join public.exam_subject_maps m on m.id = em.subject_map_id
      left join public.class_subjects cs
             on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
      left join public.subjects sub on sub.id = cs.subject_id
     where em.exam_id = p_exam_id
       and em.student_id in (select id from roll)
  ),
  counted as (
    -- Aliased, and every column qualified: `subject_id` is also one of this
    -- function's OUT parameters, and an unqualified mention of it here is
    -- ambiguous to plpgsql rather than wrong in any way a reader would see.
    select l.* from lines l
     where l.counts
       and l.subject_id is not null
       and not (v_exclude and l.subject_type = 'co_scholastic')
  ),
  scored as (
    select
      r.id                                   as student_id,
      r.roll_no,
      r.name                                 as student_name,
      c.subject_id,
      c.subject_name,
      c.marks_obtained,
      c.max_marks,
      case when c.is_absent or c.marks_obtained is null or c.max_marks <= 0 then null
           else round(c.marks_obtained * 100 / c.max_marks, 2) end as percent,
      -- The same test the aggregate engine applies, one subject at a time.
      (not c.is_absent
        and c.marks_obtained is not null
        and c.marks_obtained >= c.needs)                            as passed
      from counted c
      join roll r on r.id = c.student_id
  ),
  ranked as (
    select
      s.*,
      case when s.percent is not null and (v_incfail or s.passed)
           then case when v_skip then rank() over w else dense_rank() over w end
      end::int as place,
      count(*) filter (
        where s.percent is not null and (v_incfail or s.passed)
      ) over (partition by s.subject_id)::int as ranked_of
      from scored s
    window w as (
      partition by s.subject_id
      order by
        case when s.percent is null or not (v_incfail or s.passed) then 1 else 0 end,
        s.percent desc nulls last,
        s.student_name asc)
  )
  select
    ranked.student_id,
    ranked.roll_no,
    ranked.student_name,
    ranked.subject_id,
    ranked.subject_name,
    ranked.marks_obtained,
    ranked.max_marks,
    ranked.percent,
    ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.subject_name, ranked.place nulls last, ranked.roll_no nulls last;
end $$;

revoke all on function public.exam_subject_ranks_all(uuid, uuid, uuid)
  from public, anon, authenticated;

comment on function public.exam_subject_ranks_all(uuid, uuid, uuid) is
  'The whole class, ungated — the same arrangement as exam_results_all. '
  'Reachable only through exam_subject_ranks(). 0348.';

create or replace function public.exam_subject_ranks(
  p_exam_id    uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id     uuid,
  roll_no        int,
  student_name   text,
  subject_id     uuid,
  subject_name   text,
  marks_obtained numeric,
  max_marks      numeric,
  percent        numeric,
  rank           int,
  rank_of        int
)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (select public.can_access('exams', false)) then
    raise exception 'Not permitted to read examination results';
  end if;

  return query
    select * from public.exam_subject_ranks_all(p_exam_id, p_class_id, p_section_id);
end $$;

revoke all on function public.exam_subject_ranks(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_subject_ranks(uuid, uuid, uuid) to authenticated;

/**
 * The list a class teacher reads it from. Shaped like `vw_exam_rank_list`, and
 * scoped the same way — the join to `students` is invoker-side, so a teacher
 * sees the children they may see and the view needs no policy of its own.
 */
create or replace view public.vw_exam_subject_rank_list
with (security_invoker = true) as
with scope as (
  select distinct em.exam_id, em.school_id, em.class_id, em.section_id
    from public.exam_marks em
   where em.class_id is not null
)
select
  scope.school_id,
  scope.exam_id,
  e.name          as exam_name,
  scope.class_id,
  c.name          as class_name,
  scope.section_id,
  sec.name        as section_name,
  r.subject_id,
  r.subject_name,
  r.student_id,
  st.admission_no,
  r.roll_no,
  r.student_name,
  r.marks_obtained,
  r.max_marks,
  r.percent,
  r.rank,
  r.rank_of
  from scope
  join public.exams e           on e.id = scope.exam_id
  left join public.classes c    on c.id = scope.class_id
  left join public.sections sec on sec.id = scope.section_id
  cross join lateral public.exam_subject_ranks(scope.exam_id, scope.class_id, scope.section_id) r
  join public.students st on st.id = r.student_id;

comment on view public.vw_exam_subject_rank_list is
  'A place inside each subject, for the schools that publish one. Empty when '
  'the rank rule has subject ranks switched off. 0348.';

grant select on public.vw_exam_subject_rank_list to authenticated;
