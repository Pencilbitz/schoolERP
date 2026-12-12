-- =============================================================================
-- 0134 — THE TERM AGGREGATE: what a child got for the term, and for the year.
--
-- EX-5, and the last thing the handover document asked for that the module did
-- not do.
--
-- ── The gap ───────────────────────────────────────────────────────────────
-- `exams.weightage` has existed since 0071 and the term's weightage since 0104.
--
-- ── Renumbered, and therefore rewritten against `terms` ───────────────────
-- This was 0125 and ran BEFORE 0131, which dropped the module's duplicate
-- `exam_terms` in favour of Academic Structure's `terms`. A number collision on
-- a shared tree moved it after 0131 instead, so it reads the surviving table —
-- which is also the one it should have read from the start.
--
-- Both weightages were on the forms, both were stored, and **nothing had ever
-- read either of them.** So the module could say what a child got in the Mid
-- Term and could not say what they got for Term 1 — the number that goes on the
-- annual report card and the one a promotion decision is made from.
--
-- §3.3: "Term aggregate = configurable roll-up of Assessment totals using each
-- Assessment's Weightage %". §2.1: "Term Weightage % (if final result combines
-- multiple terms)". This is those two sentences.
--
-- ── The decision that needed making: a missing assessment ─────────────────
-- Term 1 is Unit Test at 30% and Mid Term at 70%. A child sat the Mid Term and
-- the Unit Test has not been keyed yet. Two answers:
--
--   treat the missing 30% as zero  → the child shows 56% in October and 80% in
--                                    December, having done nothing differently
--   renormalise over what exists   → the child shows 80%, out of the 70% of the
--                                    term that has actually happened
--
-- The second, and `weight_used` is returned so a report card can say what the
-- figure covers. The first produces a number that is wrong every day until the
-- term ends, and it is wrong in the direction that frightens parents.
--
-- A child who SAT an assessment and was absent is a different case: 0105
-- already gives them a result of zero, and a zero is a real mark that belongs
-- in the average.
--
-- ── Why this composes `exam_results()` rather than re-deriving ────────────
-- 0106 made one function the single answer to "what did this child get", so a
-- card, a rank list and a summary could not disagree. Rolling assessments up by
-- re-reading `exam_marks` would put a fourth arithmetic in the product and undo
-- that. The term aggregate is a weighted mean OF `exam_results()`.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The term                                                                */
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
      public.grade_for(v_school, p.percent)        as grade,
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

/* -------------------------------------------------------------------------- */
/* 2. The year                                                                */
/*                                                                            */
/* The same shape one level up, and for the same reason: it composes the term  */
/* function rather than re-deriving anything, so the year cannot disagree with */
/* the terms it is made of.                                                    */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_final_results(
  p_session_id uuid,
  p_class_id   uuid,
  p_section_id uuid default null
)
returns table (
  student_id      uuid,
  roll_no         int,
  student_name    text,
  terms_counted   int,
  terms_in_year   int,
  weight_used     numeric,
  percent         numeric,
  grade           text,
  result_status   text,
  rank            int,
  rank_of         int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_rank    public.exam_rank_configs;
  v_pf      public.exam_passfail_configs;
  v_enabled boolean;
  v_minagg  numeric;
  v_pass    text;
  v_fail    text;
  v_total_w numeric;
  v_count   int;
begin
  select a.school_id into v_school
    from public.academic_sessions a where a.id = p_session_id;
  if v_school is null then return; end if;

  v_rank := public.exam_rank_config(null, p_class_id);
  v_pf   := public.exam_passfail_config(null, p_class_id);
  v_enabled := coalesce(v_rank.enabled, true);
  v_minagg  := coalesce(v_pf.min_aggregate_percent, 33);
  v_pass    := coalesce(v_pf.label_pass, 'Pass');
  v_fail    := coalesce(v_pf.label_fail, 'Fail');

  -- Archived terms are history and take no part in this year's result.
  select coalesce(sum(t.weightage), 0), count(*)
    into v_total_w, v_count
    from public.terms t
   where t.academic_session_id = p_session_id
     and t.weightage > 0
     and t.is_active;

  if v_count = 0 or v_total_w = 0 then return; end if;

  return query
  with terms as (
    select t.id, t.weightage
      from public.terms t
     where t.academic_session_id = p_session_id
       and t.weightage > 0
       and t.is_active
  ),
  scored as (
    select r.student_id, r.roll_no, r.student_name, t.weightage, r.percent
      from terms t
      cross join lateral public.exam_term_results(t.id, p_class_id, p_section_id) r
     where r.percent is not null
  ),
  per_student as (
    select
      s.student_id,
      max(s.roll_no)      as roll_no,
      max(s.student_name) as student_name,
      count(*)::int       as counted,
      sum(s.weightage)    as weight,
      round(sum(s.percent * s.weightage) / nullif(sum(s.weightage), 0), 2) as percent
      from scored s
     group by s.student_id
  ),
  judged as (
    select
      p.*,
      round(p.weight * 100 / v_total_w, 2)  as weight_used,
      public.grade_for(v_school, p.percent) as grade,
      case when p.percent >= v_minagg then v_pass else v_fail end as result_status
      from per_student p
  ),
  ranked as (
    select
      j.*,
      case when v_enabled
           then rank() over (order by j.percent desc nulls last, j.student_name asc)
      end::int              as place,
      count(*) over ()::int as ranked_of
      from judged j
  )
  select
    ranked.student_id, ranked.roll_no, ranked.student_name,
    ranked.counted, v_count, ranked.weight_used, ranked.percent,
    ranked.grade, ranked.result_status, ranked.place,
    case when ranked.place is null then 0 else ranked.ranked_of end
    from ranked
   order by ranked.place nulls last, ranked.roll_no nulls last, ranked.student_name;
end $$;

revoke all on function public.exam_final_results(uuid, uuid, uuid) from public, anon;
grant execute on function public.exam_final_results(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. As a report                                                             */
/*                                                                            */
/* Same reasoning as 0112's ten: `security_invoker`, driven from `exam_marks`  */
/* so the caller's own row-level scope decides the class-sections, and joined  */
/* back to `students` so a narrowed teacher sees their own children while the  */
/* rank is still computed over the whole group.                                */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_term_result
with (security_invoker = true) as
with scope as (
  select distinct e.term_id, em.school_id, em.class_id, em.section_id
    from public.exam_marks em
    join public.exams e on e.id = em.exam_id
   where em.class_id is not null and e.term_id is not null
)
select
  scope.school_id,
  scope.term_id,
  t.name          as term_name,
  scope.class_id,
  c.name          as class_name,
  scope.section_id,
  sec.name        as section_name,
  r.student_id,
  r.roll_no,
  r.student_name,
  r.assessments_counted,
  r.assessments_in_term,
  r.weight_used,
  r.percent,
  r.grade,
  r.result_status,
  r.rank,
  r.rank_of
  from scope
  join public.terms t           on t.id = scope.term_id
  left join public.classes c    on c.id = scope.class_id
  left join public.sections sec on sec.id = scope.section_id
  cross join lateral public.exam_term_results(scope.term_id, scope.class_id, scope.section_id) r
  join public.students st on st.id = r.student_id;

comment on view public.vw_exam_term_result is
  'What each child got for the term — the weighted roll-up of its assessments '
  '(§3.3). `weight_used` says how much of the term the figure covers, because '
  'a term in progress is averaged over what has happened, not over what will.';

revoke all on public.vw_exam_term_result from anon;
grant select on public.vw_exam_term_result to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_term    uuid;
  v_unit    uuid;
  v_mid     uuid;
  v_subject uuid;
  v_map_u   uuid;
  v_map_m   uuid;
  v_act_u   uuid;
  v_act_m   uuid;
  v_result  record;
begin
  select s.id into v_school from public.schools s limit 1;
  select a.id into v_session
    from public.academic_sessions a where a.school_id = v_school limit 1;
  select st.id, st.class_id into v_student, v_class
    from public.students st
   where st.school_id = v_school and st.class_id is not null and st.status = 'active' limit 1;

  if v_student is null then
    raise notice '0134: no student to verify against; structure only';
    return;
  end if;

  insert into public.terms (school_id, academic_session_id, name, weightage)
  values (v_school, v_session, '0134 verification term', 100) returning id into v_term;

  -- Unit Test at 30, Mid Term at 70 — §3.3's own example.
  insert into public.exams (school_id, academic_session_id, term_id, name, status, weightage)
  values (v_school, v_session, v_term, '0134 unit test', 'open', 30) returning id into v_unit;
  insert into public.exams (school_id, academic_session_id, term_id, name, status, weightage)
  values (v_school, v_session, v_term, '0134 mid term', 'open', 70) returning id into v_mid;

  -- A real allocation from the ONE subject list (0131), which is what an
  -- assessment examines.
  select cs.id into v_subject
    from public.class_subjects cs where cs.class_id = v_class limit 1;

  if v_subject is null then
    raise notice '0134: no subject allocated to this class; structure only';
    delete from public.exams where id in (v_unit, v_mid);
    delete from public.terms where id = v_term;
    return;
  end if;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_unit, v_subject) returning id into v_map_u;
  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_mid, v_subject) returning id into v_map_m;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map_u, 'Written', 1, 100) returning id into v_act_u;
  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map_m, 'Written', 1, 100) returning id into v_act_m;

  ---------------------------------------------------------------------------
  -- Only the Mid Term is keyed. The term must report 80%, over 70% of itself
  -- — NOT 56%, which is what treating the missing Unit Test as a zero gives.
  ---------------------------------------------------------------------------
  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, max_marks, marks_obtained)
  values (v_school, v_act_m, v_student, 100, 80);

  select * into v_result from public.exam_term_results(v_term, v_class, null)
   where student_id = v_student;

  if not found then
    raise exception '0134: a keyed assessment produced no term result';
  end if;
  if v_result.percent <> 80 then
    raise exception '0134: a term with one of two assessments keyed reported % percent, not 80', v_result.percent;
  end if;
  if v_result.weight_used <> 70 then
    raise exception '0134: the term said it covered % percent of itself rather than 70', v_result.weight_used;
  end if;
  if v_result.assessments_counted <> 1 or v_result.assessments_in_term <> 2 then
    raise exception '0134: the term counted % of % assessments',
      v_result.assessments_counted, v_result.assessments_in_term;
  end if;

  ---------------------------------------------------------------------------
  -- Key the Unit Test at 50. The weighted mean is 50*0.3 + 80*0.7 = 71.
  ---------------------------------------------------------------------------
  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, max_marks, marks_obtained)
  values (v_school, v_act_u, v_student, 100, 50);

  select * into v_result from public.exam_term_results(v_term, v_class, null)
   where student_id = v_student;

  if v_result.percent <> 71 then
    raise exception '0134: 50 at weight 30 and 80 at weight 70 gave % percent, not 71', v_result.percent;
  end if;
  if v_result.weight_used <> 100 then
    raise exception '0134: a complete term said it covered % percent of itself', v_result.weight_used;
  end if;
  if v_result.rank is null then
    raise exception '0134: no place was given where ranking is on';
  end if;

  ---------------------------------------------------------------------------
  -- An assessment worth nothing takes no part, however it was marked.
  ---------------------------------------------------------------------------
  update public.exams set weightage = 0 where id = v_unit;

  select * into v_result from public.exam_term_results(v_term, v_class, null)
   where student_id = v_student;
  if v_result.percent <> 80 then
    raise exception '0134: a zero-weight assessment still moved the term (% percent)', v_result.percent;
  end if;
  update public.exams set weightage = 30 where id = v_unit;

  ---------------------------------------------------------------------------
  -- The year, over one term, is that term.
  ---------------------------------------------------------------------------
  select * into v_result from public.exam_final_results(v_session, v_class, null)
   where student_id = v_student;

  if not found or v_result.percent <> 71 then
    raise exception '0134: a year of one term reported % rather than 71 percent',
      coalesce(v_result.percent::text, 'nothing');
  end if;

  -- A term switched off is history and drops out of the year.
  update public.terms set is_active = false where id = v_term;
  if exists (
    select 1 from public.exam_final_results(v_session, v_class, null) f
     where f.student_id = v_student
  ) then
    raise exception '0134: a term switched off still counted towards the year';
  end if;

  delete from public.exams where id in (v_unit, v_mid);
  delete from public.terms where id = v_term;

  raise notice '0134: verified — renormalised term, weighted mean, zero weight, the year, inactive terms';
end $$;

notify pgrst, 'reload schema';
