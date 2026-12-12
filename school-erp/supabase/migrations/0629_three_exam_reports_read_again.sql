/* ==========================================================================
   0629 — three examination reports that read as empty to every signed-in user

   ── What is broken ───────────────────────────────────────────────────────
   Term Result, Mark Sheet and Grade Distribution answer every staff user with
   an empty table. The same shape of failure 0378 fixed for Rank List: a view
   leaning on a function `authenticated` may no longer execute, so PostgREST
   answers 42501 and supabase-js folds that into `data: null`.

   1. vw_exam_term_result (0134) calls `public.exam_term_results(...)`.
      A view stores the OID of the function it calls, not its name. 0567
      RENAMED that function to `exam_term_results_all`, revoked it from
      `authenticated`, and created a new page-gated `exam_term_results()`
      wrapper — but never re-created this view, which therefore now calls the
      locked one:

          permission denied for function exam_term_results_all

   2. vw_exam_mark_sheet (0131) calls `public.grade_for(...)` in its column
      list. 0329 revoked `grade_for` from `authenticated` ("not callable from a
      browser at all") and 0543 said it again. A view's caller must be able to
      execute every function the view calls, so selecting `grade` fails:

          permission denied for function grade_for

      Grade Distribution groups by that column, so it dies with it.

   ── The fix ──────────────────────────────────────────────────────────────
   1. Re-run 0134's view verbatim. Re-creating it re-resolves the NAME
      `public.exam_term_results` against today's catalogue, which binds it to
      0567's gated staff doorway — exactly what 0378 did for 0140's split.

   2. Give the mark sheet a grading door it may use. `grade_for` stays locked:
      0329's revoke is kept, and the new function is not a way round it. It
      answers only for the caller's OWN school (`is_my_school`, 0550's
      non-raising test, because a view scans before it filters) and returns
      null otherwise, then asks `grade_for` with the owner's rights. The view
      is otherwise 0131's text, column for column.

   Both views stay `security_invoker`, so the caller's own RLS on exam_marks
   and students still decides which rows exist — nothing here widens who sees
   what, it only lets the rows they could already see come back.

   Idempotent: `create or replace` throughout, and the checks at the end are
   reads.
   ========================================================================== */

/* -------------------------------------------------------------------------- */
/* 1. A grading door for the reports                                          */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_report_grade(p_school_id uuid, p_percent numeric)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_percent is null or not (select public.is_my_school(p_school_id)) then
    return null;
  end if;

  return public.grade_for(p_school_id, p_percent);
end $$;

comment on function public.exam_report_grade(uuid, numeric) is
  'The letter grade for a percentage on the caller''s OWN school''s default '
  'scale, for report views. Null for any other school rather than raising, '
  'because a view scans before it filters. grade_for itself stays revoked '
  'from authenticated (0329). See 0629.';

revoke all on function public.exam_report_grade(uuid, numeric) from public, anon;
grant execute on function public.exam_report_grade(uuid, numeric) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The mark sheet — 0131's text, graded through the door above             */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_mark_sheet
with (security_invoker = true) as
select
  em.school_id,
  em.exam_id,
  e.name                                    as exam_name,
  e.term_id,
  t.name                                    as term_name,
  em.student_id,
  st.admission_no,
  st.roll_no,
  btrim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')) as student_name,
  em.class_id,
  c.name                                    as class_name,
  em.section_id,
  sec.name                                  as section_name,
  coalesce(sub.name, 'Subject')             as subject_name,
  case when coalesce(sub.subject_type, 'core') = 'co_scholastic'
       then 'co_scholastic' else 'scholastic' end as subject_group,
  em.max_marks,
  em.marks_obtained,
  em.is_absent,
  em.pass_marks,
  case when em.is_absent or em.marks_obtained is null then null
       else round(em.marks_obtained * 100 / nullif(em.max_marks, 0), 2) end as percent,
  case when em.is_absent or em.marks_obtained is null then null
       else public.exam_report_grade(em.school_id,
              round(em.marks_obtained * 100 / nullif(em.max_marks, 0), 2)) end as grade,
  em.source
  from public.exam_marks em
  join public.exams e            on e.id = em.exam_id
  left join public.terms t       on t.id = e.term_id
  join public.students st        on st.id = em.student_id
  left join public.classes c     on c.id = em.class_id
  left join public.sections sec  on sec.id = em.section_id
  left join public.exam_subject_maps m on m.id = em.subject_map_id
  left join public.class_subjects cs
         on cs.id = coalesce(m.class_subject_id, em.class_subject_id)
  left join public.subjects sub  on sub.id = cs.subject_id;

revoke all on public.vw_exam_mark_sheet from anon;
grant select on public.vw_exam_mark_sheet to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The term result — 0134's text, re-resolved onto 0567's staff doorway    */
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
  'a term in progress is averaged over what has happened, not over what will. '
  'Re-created by 0629 so it calls 0567''s gated exam_term_results().';

revoke all on public.vw_exam_term_result from anon;
grant select on public.vw_exam_term_result to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_term  text := pg_get_viewdef('public.vw_exam_term_result'::regclass);
  v_marks text := pg_get_viewdef('public.vw_exam_mark_sheet'::regclass);
begin
  if v_term like '%exam_term_results_all%' then
    raise exception
      '0629: vw_exam_term_result still resolves to exam_term_results_all - Term Result is still dead';
  end if;
  if v_term not like '%exam_term_results(%' then
    raise exception '0629: vw_exam_term_result no longer reads term results at all';
  end if;

  if v_marks like '%grade_for(%' then
    raise exception
      '0629: vw_exam_mark_sheet still calls grade_for directly - Mark Sheet is still dead';
  end if;
  if v_marks not like '%exam_report_grade(%' then
    raise exception '0629: vw_exam_mark_sheet no longer grades at all';
  end if;

  if not has_function_privilege(
       'authenticated', 'public.exam_report_grade(uuid, numeric)', 'execute') then
    raise exception '0629: exam_report_grade is not executable by authenticated';
  end if;

  -- The locks that had to stay locked. This migration does not touch them, so
  -- it says so rather than refusing to run: the two fixes above are needed
  -- either way.
  if has_function_privilege(
       'authenticated', 'public.exam_term_results_all(uuid, uuid, uuid)', 'execute') then
    raise notice
      '0629: exam_term_results_all is executable by authenticated - that is the hole 0567 closed';
  end if;
  if has_function_privilege('authenticated', 'public.grade_for(uuid, numeric)', 'execute') then
    raise notice
      '0629: grade_for is executable by authenticated - 0329 locked it on purpose';
  end if;
end $$;
