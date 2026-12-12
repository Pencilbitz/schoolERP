/*
 * 0576 — a tie is one place, shared.
 *
 * ── The defect this exists to end ───────────────────────────────────────────
 * Every ranking window in the results engine ended its ORDER BY with the
 * child's NAME. rank() and dense_rank() only treat rows as peers when they are
 * equal on EVERY window sort key — so two children with identical percent, and
 * identical tie-subject marks, were ranked 1 and 2 by the alphabet. dense_rank
 * degenerated to row_number, the "skip the shared place" setting did nothing,
 * and the rank rules preview (rule-cascade.ts, which builds its tie key WITHOUT
 * the name) promised shared places the engine never produced. Verified live:
 * two children on 160/200 ranked 2 and 3.
 *
 * The name belongs in the final SELECT's ORDER BY — a stable reading order for
 * the list — and nowhere inside the window. That is the whole rank fix, applied
 * to all three functions that rank: exam_results_all, exam_subject_ranks_all,
 * exam_term_results_all.
 *
 * ── Three more wrongs in the same bodies, fixed in the same breath ──────────
 * 1. Grace marks were granted to papers never sat. An absent (or unkeyed)
 *    paper's shortfall is the whole pass mark, and the graced CTE granted any
 *    shortfall within grace_max_marks — so with grace switched on, an absent
 *    child was silently credited the pass mark into their total and a Fail
 *    could print as Pass. No board graces an unsat paper: grace now requires
 *    an attempted one, and an absent paper no longer consumes a grace slot.
 * 2. The scaled-percent rank measure divided by the wrong count. A grade-only
 *    subject (max 0) adds nothing to scaled_total but was counted in the
 *    divisor, deflating every average it touched and inverting rank orders.
 *    The divisor is now the subjects that can scale: those with marks.
 * 3. A null aggregate was judged as nought. A child whose counted subjects are
 *    all grade-only has no percent at all, and `coalesce(percent, 0) < min`
 *    stamped them Fail under aggregate mode — a verdict invented from a
 *    percentage that does not exist. No percent, no aggregate judgement.
 *
 * ── And the term column now rounds like the exam column ────────────────────
 * 0573/0574 moved rounding onto the grading scale, and exam_results_all obeys
 * it — but exam_term_results_all still hardcoded round(…, 2). One scale, one
 * card, two bands: an exam's 90.6% rounded up to 91 → A1 while the same
 * child's term 90.6% stayed 90.6 → A2. The term percent now goes through
 * round_result_percent with the term scale's own rounding, exactly as 0574
 * spelled it: the decimals are only taken where the mode came from the scale
 * as well, because the two are one answer.
 */

CREATE OR REPLACE FUNCTION public.exam_results_all(p_exam_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, subjects_counted integer, subjects_failed integer, total numeric, out_of numeric, percent numeric, grade text, grace_marks numeric, result_status text, rank integer, rank_of integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- 0573: what the resolved SCALE says about rounding, before the pass rule is
  -- consulted. Null on a scale that has not been given one of its own.
  v_srmode    text;
  v_srdec     int;
  v_scale     uuid;
begin
  select e.school_id into v_school from public.exams e where e.id = p_exam_id;
  if v_school is null then return; end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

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
  -- 0573. The scale is resolved BEFORE the rounding now, because the rounding
  -- may be the scale's own. A scale that says nothing falls through to the pass
  -- rule, which is where every school's rounding lived until this migration —
  -- so a tenant that never opens the new control is graded exactly as before.
  v_scale   := public.exam_grade_scale(p_exam_id, p_class_id);

  select gs.round_mode, gs.round_decimals
    into v_srmode, v_srdec
    from public.grade_scales gs
   where gs.id = v_scale;

  -- 0574. The scale, then the engine's default — and no longer the pass rule.
  -- Rounding is asked on the scale and nowhere else now, so reading a column no
  -- screen can show would round a school's marks by a value nobody could see.
  v_rmode   := coalesce(v_srmode, 'half_up');
  /*
    `v_srdec` is taken only where the MODE came from the scale as well.

    Reading them independently would let a scale that states only its decimals
    pair them with the pass rule's mode — "round half up" from one row and "to
    nought places" from another, a rounding rule no screen displays and nobody
    chose. The two are one answer, so they are inherited as one.
  */
  v_rdec    := coalesce(v_srdec, 2);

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
  /*
    0576: grace is for a paper the child SAT. An absent or unkeyed paper's
    shortfall is the whole pass mark, and granting it would quietly credit an
    unsat paper into the total — so the attempted test gates both the grant and
    the slot: an absent paper must not consume one of the grace_max_subjects
    places a sat paper could have used.
  */
  graced as (
    select s.*,
           case
             when s.shortfall > 0
              and s.shortfall <= v_gmarks
              and not s.is_absent
              and s.marks_obtained is not null
              and row_number() over (
                    partition by s.student_id
                    order by case when s.shortfall > 0 and s.shortfall <= v_gmarks
                                   and not s.is_absent and s.marks_obtained is not null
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
      -- 0576: only the subjects that CAN scale. A grade-only subject (max 0)
      -- adds nothing to scaled_total, and counting it in the divisor deflated
      -- every average it touched — rank orders inverted around it.
      count(*) filter (where g.max_marks > 0)::int            as subjects_scaled,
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
      coalesce(p.subjects_scaled, 0)                   as subjects_scaled,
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
        /*
          0576: no percent, no aggregate judgement. A child whose counted
          subjects are all grade-only has no aggregate at all, and judging
          `coalesce(null, 0) < minimum` stamped them Fail from a percentage
          that does not exist.
        */
        when (v_mode in ('each_subject', 'both') and s.subjects_failed > 0)
          or (v_mode in ('aggregate', 'both') and s.percent is not null
              and s.percent < v_minagg)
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
   *
   * ── Why the name is NOT a window key (0576) ──────────────────────────────
   * rank() only ties rows that are equal on every key, so a name here turned
   * every tie into alphabetical places. The name orders the final SELECT —
   * a stable reading order — and decides nothing.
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
            then round(j.scaled_total / nullif(j.subjects_scaled, 0), 4)
          when v_source = 'scaled' then j.scaled_total
          when v_measure = 'marks' then j.total
          else j.percent
        end desc nulls last,
        j.tie_marks desc nulls last)
  )
  select
    ranked.student_id, ranked.roll_no, ranked.name,
    ranked.subjects_counted, ranked.subjects_failed,
    ranked.total, ranked.out_of, ranked.percent, ranked.grade,
    ranked.grace_marks, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.name;
end $function$;

CREATE OR REPLACE FUNCTION public.exam_subject_ranks_all(p_exam_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, subject_id uuid, subject_name text, marks_obtained numeric, max_marks numeric, percent numeric, rank integer, rank_of integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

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
  -- 0576: the name is a reading order, not a window key — see exam_results_all.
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
        s.percent desc nulls last)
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
end $function$;

CREATE OR REPLACE FUNCTION public.exam_term_results_all(p_term_id uuid, p_class_id uuid, p_section_id uuid DEFAULT NULL::uuid)
 RETURNS TABLE(student_id uuid, roll_no integer, student_name text, assessments_counted integer, assessments_in_term integer, weight_used numeric, percent numeric, grade text, result_status text, rank integer, rank_of integer)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  -- 0576: the term percent rounds the way the exam percent does — by the
  -- scale's own rule, 0574's "the two are one answer" inheritance included.
  v_srmode    text;
  v_srdec     int;
  v_rmode     text;
  v_rdec      int;
  v_total_w   numeric;
  v_count     int;
begin
  select t.school_id into v_school from public.terms t where t.id = p_term_id;
  if v_school is null then return; end if;
  -- 0550: this function runs past RLS, so the school is its own question.
  if not (select public.is_my_school(v_school)) then return; end if;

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

  select gs.round_mode, gs.round_decimals
    into v_srmode, v_srdec
    from public.grade_scales gs
   where gs.id = v_scale;

  v_rmode := coalesce(v_srmode, 'half_up');
  v_rdec  := coalesce(v_srdec, 2);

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
      cross join lateral public.exam_results_all(a.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)                                   as roll_no,
      max(s.student_name)                              as student_name,
      count(*)::int                                    as counted,
      sum(s.weightage)                                 as weight,
      -- 0576: unrounded here; the scale's own rounding is applied once, below.
      sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0) as percent_raw
      from scored s
     group by s.student_id
  ),
  judged as (
    select
      p.student_id,
      p.roll_no,
      p.student_name,
      p.counted,
      round(p.weight * 100 / v_total_w, 2)           as weight_used,
      public.round_result_percent(p.percent_raw, v_rmode, v_rdec) as percent,
      public.grade_for(
        v_school,
        public.round_result_percent(p.percent_raw, v_rmode, v_rdec),
        v_scale)                                      as grade,
      case when public.round_result_percent(p.percent_raw, v_rmode, v_rdec)
                  >= v_minagg
           then v_pass else v_fail end                as result_status
      from per_student p
  ),
  -- 0576: the name is a reading order, not a window key — see exam_results_all.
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
        j.percent desc nulls last)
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
end $function$;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_def text;
begin
  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'exam_results_all';

  if v_def like '%j.name asc)%' then
    raise exception '0576: exam_results_all still ranks by name — ties cannot share';
  end if;
  if v_def not like '%not s.is_absent%' then
    raise exception '0576: exam_results_all still graces unsat papers';
  end if;
  if v_def not like '%subjects_scaled%' then
    raise exception '0576: the scaled measure still divides by the wrong count';
  end if;
  if v_def not like '%s.percent is not null
              and s.percent < v_minagg%' then
    raise exception '0576: a null aggregate is still judged as nought';
  end if;

  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'exam_subject_ranks_all';
  if v_def like '%s.student_name asc)%' then
    raise exception '0576: exam_subject_ranks_all still ranks by name';
  end if;

  select pg_get_functiondef(p.oid) into v_def
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'exam_term_results_all';
  if v_def like '%j.student_name asc)%' then
    raise exception '0576: exam_term_results_all still ranks by name';
  end if;
  if v_def not like '%round_result_percent%' then
    raise exception '0576: the term percent still ignores the scale''s rounding';
  end if;
end $$;
