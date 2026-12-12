-- =============================================================================
-- 0112 — THE REPORTS: §7's ten, as views the report engine can read.
--
-- EX-4b of docs/architecture/17-examination-module.md.
--
-- ── Why views and not functions ───────────────────────────────────────────
-- `src/features/reports` reads a VIEW, applies the filters the config names,
-- and renders columns and metrics. Ten functions would each need their own
-- screen; ten views need ten configs. The engine already exists — this is the
-- half it was waiting for.
--
-- ── Why every one of them is `security_invoker` ───────────────────────────
-- A report is a list of children. Without it the view runs as its owner and RLS
-- on the tables underneath is skipped entirely, so a teacher narrowed to three
-- sections would open the mark sheet and read the school. `security_invoker`
-- makes the caller's own policies apply, which is the whole boundary.
--
-- ── Why a parent gets nothing from any of them, and that is right ────────
-- Every view here inner-joins `exams`, and a parent holds no grant on that
-- table — `profiles.role_id` is null for them by design (0093), so
-- `can_access('exams')` can only answer false. The join therefore drops every
-- row and a parent reads an empty report. That is the intended answer: these
-- are the office's reports. A family's own view of a result is `/my/results`,
-- which reads `exam_marks` through 0110's narrow self-read exception and is
-- proven separately. If a later change makes one of these joins outer to "fix"
-- an empty report, it will have opened the school's rank list to every parent.
--
-- ── The one place that needs more care than a flag ────────────────────────
-- `exam_results()` is SECURITY DEFINER, because a rank has to be computed over
-- the whole group whatever the caller may see — a teacher who sees three
-- children must still be told that one of them came fourth OF FORTY. So the
-- rank list drives from `exam_marks` (invoker, class-and-section scoped) and
-- joins the result back to `students` (invoker, likewise). The arithmetic sees
-- everyone; the reader sees their own children. Getting this backwards is how a
-- report leaks a school.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Term/Assessment-wise Mark Sheet                                         */
/*    "Consolidated marks for a class across all subjects for one assessment"  */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_mark_sheet
with (security_invoker = true) as
select
  em.school_id,
  em.exam_id,
  e.name                                   as exam_name,
  e.term_id,
  t.name                                   as term_name,
  em.student_id,
  st.admission_no,
  st.roll_no,
  btrim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, '')) as student_name,
  em.class_id,
  c.name                                   as class_name,
  em.section_id,
  sec.name                                 as section_name,
  coalesce(xs.name, sub.name, 'Subject')   as subject_name,
  coalesce(xs.subject_group, 'scholastic') as subject_group,
  em.max_marks,
  em.marks_obtained,
  em.is_absent,
  em.pass_marks,
  case
    when em.is_absent or em.marks_obtained is null then null
    else round(em.marks_obtained * 100 / nullif(em.max_marks, 0), 2)
  end                                      as percent,
  case
    when em.is_absent or em.marks_obtained is null then null
    else public.grade_for(em.school_id, round(em.marks_obtained * 100 / nullif(em.max_marks, 0), 2))
  end                                      as grade,
  em.source
  from public.exam_marks em
  join public.exams e            on e.id = em.exam_id
  left join public.exam_terms t  on t.id = e.term_id
  join public.students st        on st.id = em.student_id
  left join public.classes c     on c.id = em.class_id
  left join public.sections sec  on sec.id = em.section_id
  left join public.exam_subject_maps m on m.id = em.subject_map_id
  left join public.exam_subjects xs    on xs.id = m.exam_subject_id
  left join public.class_subjects cs   on cs.id = em.class_subject_id
  left join public.subjects sub        on sub.id = cs.subject_id;

comment on view public.vw_exam_mark_sheet is
  '§7 Term/Assessment-wise Mark Sheet. One row per student per subject, from '
  'either mark lineage (0105) — the subject name is resolved through whichever '
  'of the two the row carries.';

/* -------------------------------------------------------------------------- */
/* 2. Subject-wise Performance — "class average, highest, lowest per subject"  */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_subject_performance
with (security_invoker = true) as
select
  ms.school_id,
  ms.exam_id,
  ms.exam_name,
  ms.class_id,
  ms.class_name,
  ms.section_id,
  ms.section_name,
  ms.subject_name,
  ms.subject_group,
  count(*)::int                                             as students,
  count(*) filter (where ms.is_absent)::int                 as absent,
  -- Averages exclude the absent: a child who did not sit the paper has no mark
  -- to average, and counting them as nought would make every class look worse
  -- the more illness it had.
  round(avg(ms.marks_obtained) filter (where not ms.is_absent), 2) as average_marks,
  round(avg(ms.percent) filter (where not ms.is_absent), 2)        as average_percent,
  max(ms.marks_obtained) filter (where not ms.is_absent)           as highest,
  min(ms.marks_obtained) filter (where not ms.is_absent)           as lowest,
  count(*) filter (
    where ms.pass_marks is not null and ms.marks_obtained >= ms.pass_marks
  )::int                                                    as passed,
  count(*) filter (
    where ms.pass_marks is not null
      and (ms.is_absent or coalesce(ms.marks_obtained, -1) < ms.pass_marks)
  )::int                                                    as failed
  from public.vw_exam_mark_sheet ms
 group by ms.school_id, ms.exam_id, ms.exam_name, ms.class_id, ms.class_name,
          ms.section_id, ms.section_name, ms.subject_name, ms.subject_group;

comment on view public.vw_exam_subject_performance is
  '§7 Subject-wise Performance Report.';

/* -------------------------------------------------------------------------- */
/* 3. Activity-wise Analysis — "Written vs Oral vs Project"                    */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_activity_analysis
with (security_invoker = true) as
select
  am.school_id,
  am.exam_id,
  e.name                     as exam_name,
  am.class_id,
  c.name                     as class_name,
  am.section_id,
  sec.name                   as section_name,
  xs.name                    as subject_name,
  a.id                       as activity_id,
  a.name                     as activity_name,
  a.serial_no,
  a.max_marks                as activity_max,
  a.converts_to,
  a.calc_included,
  count(*)::int                                                     as entries,
  count(*) filter (where am.presence = 'absent')::int               as absent,
  count(*) filter (where am.presence = 'exempt')::int               as exempt,
  round(avg(am.marks_obtained) filter (where am.presence = 'present'), 2) as average_marks,
  max(am.marks_obtained) filter (where am.presence = 'present')     as highest,
  min(am.marks_obtained) filter (where am.presence = 'present')     as lowest,
  round(
    avg(am.marks_obtained * 100 / nullif(a.max_marks, 0))
      filter (where am.presence = 'present'), 2)                    as average_percent
  from public.exam_activity_marks am
  join public.exam_activities a        on a.id = am.activity_id
  join public.exam_subject_maps m      on m.id = am.subject_map_id
  join public.exam_subjects xs         on xs.id = m.exam_subject_id
  join public.exams e                  on e.id = am.exam_id
  left join public.classes c           on c.id = am.class_id
  left join public.sections sec        on sec.id = am.section_id
 group by am.school_id, am.exam_id, e.name, am.class_id, c.name, am.section_id,
          sec.name, xs.name, a.id, a.name, a.serial_no, a.max_marks,
          a.converts_to, a.calc_included;

comment on view public.vw_exam_activity_analysis is
  '§7 Activity-wise Analysis. Breaks a subject into the components it was '
  'actually built from, which is the report a head of department reads when a '
  'class is fine on paper and poor orally.';

/* -------------------------------------------------------------------------- */
/* 4. Rank List — §7, from the one engine                                     */
/*                                                                            */
/* See the header. The lateral runs as definer so the rank is computed over    */
/* the whole group; the join back to `students` is invoker, so a caller sees   */
/* places only for children they may see.                                      */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_rank_list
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
  r.student_id,
  st.admission_no,
  r.roll_no,
  r.student_name,
  r.subjects_counted,
  r.subjects_failed,
  r.total,
  r.out_of,
  r.percent,
  r.grade,
  r.grace_marks,
  r.result_status,
  r.rank,
  r.rank_of
  from scope
  join public.exams e           on e.id = scope.exam_id
  left join public.classes c    on c.id = scope.class_id
  left join public.sections sec on sec.id = scope.section_id
  cross join lateral public.exam_results(scope.exam_id, scope.class_id, scope.section_id) r
  -- Invoker-side, and therefore the boundary: a caller sees only their children.
  join public.students st on st.id = r.student_id;

comment on view public.vw_exam_rank_list is
  '§7 Rank List. Reads exam_results() so the card, the list and the pass/fail '
  'summary cannot disagree. The join to students is what scopes it.';

/* -------------------------------------------------------------------------- */
/* 5. Pass / Fail Summary — "pass %, fail %, compartment list"                 */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_passfail_summary
with (security_invoker = true) as
select
  rl.school_id,
  rl.exam_id,
  rl.exam_name,
  rl.class_id,
  rl.class_name,
  rl.section_id,
  rl.section_name,
  rl.result_status,
  count(*)::int                                       as students,
  round(avg(rl.percent), 2)                           as average_percent,
  count(*) filter (where rl.grace_marks > 0)::int     as given_grace,
  round(
    count(*) * 100.0 / nullif(sum(count(*)) over (
      partition by rl.exam_id, rl.class_id, rl.section_id), 0), 2)
                                                      as share_percent
  from public.vw_exam_rank_list rl
 where rl.result_status is not null
 group by rl.school_id, rl.exam_id, rl.exam_name, rl.class_id, rl.class_name,
          rl.section_id, rl.section_name, rl.result_status;

comment on view public.vw_exam_passfail_summary is
  '§7 Pass/Fail Summary. One row per outcome per class-section, with its share '
  'of that group — the labels are the school''s own (§3.5), so a school using '
  'Compartment gets a Compartment row rather than a bucket called "other".';

/* -------------------------------------------------------------------------- */
/* 6. Grade Distribution — "count of students per grade, per subject"          */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_grade_distribution
with (security_invoker = true) as
select
  ms.school_id,
  ms.exam_id,
  ms.exam_name,
  ms.class_id,
  ms.class_name,
  ms.section_id,
  ms.section_name,
  ms.subject_name,
  coalesce(ms.grade, 'Not graded') as grade,
  count(*)::int                    as students,
  round(
    count(*) * 100.0 / nullif(sum(count(*)) over (
      partition by ms.exam_id, ms.class_id, ms.section_id, ms.subject_name), 0), 2)
                                   as share_percent
  from public.vw_exam_mark_sheet ms
 group by ms.school_id, ms.exam_id, ms.exam_name, ms.class_id, ms.class_name,
          ms.section_id, ms.section_name, ms.subject_name, ms.grade;

comment on view public.vw_exam_grade_distribution is
  '§7 Grade Distribution Report.';

/* -------------------------------------------------------------------------- */
/* 7. Mark Entry Status — "entered, submitted, approved, locked"               */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_entry_status
with (security_invoker = true) as
select
  m.school_id,
  m.exam_id,
  e.name                                    as exam_name,
  e.status                                  as exam_status,
  m.class_id,
  c.name                                    as class_name,
  b.section_id,
  sec.name                                  as section_name,
  xs.name                                   as subject_name,
  m.id                                      as subject_map_id,
  (select count(*) from public.exam_activities a
    where a.subject_map_id = m.id)::int     as activities,
  (select count(distinct am.student_id) from public.exam_activity_marks am
    where am.subject_map_id = m.id
      and (b.section_id is null or am.section_id = b.section_id))::int
                                            as students_with_marks,
  (select count(*) from public.students s
    where s.class_id = m.class_id and s.status = 'active'
      and (b.section_id is null or s.section_id = b.section_id))::int
                                            as roll,
  coalesce(b.status, 'draft')               as batch_status,
  b.submitted_at,
  b.reviewed_at,
  b.review_note
  from public.exam_subject_maps m
  join public.exams e            on e.id = m.exam_id
  join public.exam_subjects xs   on xs.id = m.exam_subject_id
  left join public.classes c     on c.id = m.class_id
  left join public.exam_mark_batches b on b.subject_map_id = m.id
  left join public.sections sec  on sec.id = b.section_id;

comment on view public.vw_exam_entry_status is
  '§7 Mark Entry Status Report. The one an exam coordinator opens the day '
  'before a lock, to find the subject nobody has keyed.';

/* -------------------------------------------------------------------------- */
/* 8. Report Card Publish Status — "published vs pending, per class/section"   */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_publish_status
with (security_invoker = true) as
select
  p.school_id,
  p.exam_id,
  e.name                       as exam_name,
  p.class_id,
  c.name                       as class_name,
  p.section_id,
  sec.name                     as section_name,
  p.status,
  p.published_at,
  p.unpublished_at,
  p.reason,
  p.notified_at,
  (select count(*) from public.students s
    where s.class_id = p.class_id and s.status = 'active'
      and (p.section_id is null or s.section_id = p.section_id))::int as roll,
  (select count(distinct em.student_id) from public.exam_marks em
    where em.exam_id = p.exam_id and em.class_id = p.class_id
      and (p.section_id is null or em.section_id = p.section_id))::int as with_results
  from public.exam_publications p
  join public.exams e           on e.id = p.exam_id
  left join public.classes c    on c.id = p.class_id
  left join public.sections sec on sec.id = p.section_id;

comment on view public.vw_exam_publish_status is
  '§7 Report Card Publish Status. A class-section with no row here has never '
  'been released, which is the "pending" the report is asking about.';

/* -------------------------------------------------------------------------- */
/* 9. Student Progress — "term-over-term trend for an individual student"      */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_student_progress
with (security_invoker = true) as
select
  rl.school_id,
  rl.student_id,
  rl.admission_no,
  rl.student_name,
  rl.class_id,
  rl.class_name,
  rl.section_id,
  rl.exam_id,
  rl.exam_name,
  e.term_id,
  t.name                     as term_name,
  e.starts_on,
  rl.total,
  rl.out_of,
  rl.percent,
  rl.grade,
  rl.result_status,
  rl.rank,
  rl.rank_of,
  -- The trend itself, rather than leaving every reader to compute it.
  rl.percent - lag(rl.percent) over (
    partition by rl.student_id order by e.starts_on nulls last, rl.exam_name)
                             as change_from_previous
  from public.vw_exam_rank_list rl
  join public.exams e            on e.id = rl.exam_id
  left join public.exam_terms t  on t.id = e.term_id;

comment on view public.vw_exam_student_progress is
  '§7 Student Progress Report. `change_from_previous` is the number a parent '
  'meeting actually turns on, so it is computed here rather than in each of '
  'the three screens that would otherwise each do it slightly differently.';

/* -------------------------------------------------------------------------- */
/* 10. Audit Log — "every mark edit, approval, unlock and publish"             */
/*                                                                            */
/* 0105 widened `audit_logs.action` with submit/lock/unlock/publish/unpublish  */
/* precisely so this could be ONE list rather than a second trail. The view is */
/* the filter, not a copy.                                                     */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_exam_audit
with (security_invoker = true) as
select
  l.school_id,
  l.id,
  l.created_at,
  l.actor_id,
  l.actor_name,
  l.actor_role,
  l.action,
  l.entity_type,
  l.entity_id,
  l.entity_label,
  l.summary,
  l.changes
  from public.audit_logs l
 where l.entity_type in
   ('exam_marks', 'exam_mark_batch', 'exam_remark', 'exam_publication', 'exams');

comment on view public.vw_exam_audit is
  '§7 Audit Log Report, scoped to the examination module.';

/* -------------------------------------------------------------------------- */
/* Grants                                                                     */
/*                                                                            */
/* `security_invoker` means the caller''s own policies decide what comes back, */
/* so a grant to `authenticated` hands nobody anything they could not already  */
/* read one query at a time.                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare v text;
begin
  foreach v in array array[
    'vw_exam_mark_sheet', 'vw_exam_subject_performance', 'vw_exam_activity_analysis',
    'vw_exam_rank_list', 'vw_exam_passfail_summary', 'vw_exam_grade_distribution',
    'vw_exam_entry_status', 'vw_exam_publish_status', 'vw_exam_student_progress',
    'vw_exam_audit'
  ] loop
    execute format('revoke all on public.%I from anon', v);
    execute format('grant select on public.%I to authenticated', v);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* Two claims, and neither is "the view exists": every one of them must be     */
/* `security_invoker`, or a narrowed teacher reads the school; and each must   */
/* actually answer, because a view with a bad join compiles and fails on the   */
/* first select.                                                              */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_name  text;
  v_count bigint;
  v_bad   text[] := '{}';
begin
  foreach v_name in array array[
    'vw_exam_mark_sheet', 'vw_exam_subject_performance', 'vw_exam_activity_analysis',
    'vw_exam_rank_list', 'vw_exam_passfail_summary', 'vw_exam_grade_distribution',
    'vw_exam_entry_status', 'vw_exam_publish_status', 'vw_exam_student_progress',
    'vw_exam_audit'
  ] loop
    if not exists (
      select 1 from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = 'public' and c.relname = v_name
         and c.reloptions @> array['security_invoker=true']
    ) then
      v_bad := v_bad || v_name;
    end if;

    execute format('select count(*) from public.%I', v_name) into v_count;
  end loop;

  if array_length(v_bad, 1) is not null then
    raise exception
      '0112: % view(s) are not security_invoker, so RLS is skipped on them: %',
      array_length(v_bad, 1), array_to_string(v_bad, ', ');
  end if;

  raise notice '0112: verified — 10 views answer, and every one of them defers to the caller''s RLS';
end $$;

notify pgrst, 'reload schema';
