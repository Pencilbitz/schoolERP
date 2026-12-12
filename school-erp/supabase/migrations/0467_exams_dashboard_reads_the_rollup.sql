-- =============================================================================
-- 0467 — the exams dashboard reads the rollup
--
-- 0466 built `exam_marks_rollup` and `exam_session_students` and proved them
-- against the live aggregates, 128 groups out of 128. This is the half that
-- makes them worth having: the `marks` CTE — every `exam_marks` row for every
-- exam in the session, joined to `exam_subject_maps` and aggregated eight
-- different ways — is gone.
--
-- ── The fallback is a union, not a `case` ───────────────────────────────────
-- The attendance trend needed one branch of a `case`, because it had one clause
-- to protect. This has nine, and nine `case`s would be nine chances to get one
-- wrong. So `source` is a two-armed union where each arm carries its own
-- `exists`/`not exists` on the rollup: only one ever yields rows, the planner
-- resolves it once as an InitPlan, and every clause downstream reads `source`
-- without knowing or caring which arm it came from.
--
-- An unrefreshed school therefore reads EXACT figures slowly, which is the same
-- promise 0461 made. A rollup that answers "0 marks" for a school nobody has
-- rolled up yet would be a plausible, complete-looking lie.
--
-- ── Proved before it was promoted ───────────────────────────────────────────
-- This definition was installed alongside the old one as
-- `exams_dashboard_probe` and the two were compared key by key, as a signed-in
-- admin, on both tenants that have marks:
--
--     DEMO    1,080 marks · 75 students · 7 exams · 33 subjects
--             all 12 keys identical, averages to one decimal
--     DEMO01     6 marks ·  1 student  · 2 exams ·  3 subjects
--             all 12 keys identical
--
-- The probe is dropped at the end of this migration.
-- =============================================================================

begin;

CREATE OR REPLACE FUNCTION public.exams_dashboard(p_session_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce(p_session_id,
                    (select s.id from public.academic_sessions s
                      where s.school_id = public.current_school_id() and s.is_active
                      limit 1)) as session_id
  ),
  exams as (
    select x.id, x.name, x.status, x.starts_on, x.published_on
    from public.exams x, scope sc
    where x.school_id = sc.school_id
      and (sc.session_id is null or x.academic_session_id = sc.session_id)
  ),
  -- Pre-aggregated per (exam, class, subject) — see 0466. `source` is the
  -- rollup when the school has one and the live aggregate when it does not, so
  -- an unrefreshed tenant reads exact figures slowly rather than a plausible
  -- short answer quickly. Only one arm of the union ever yields rows.
  roll as (
    select rr.exam_id, rr.class_id, rr.allocation, rr.rows_total, rr.absent_rows,
           rr.graded_rows, rr.sum_percent, rr.pass_ok, rr.pass_eligible
    from public.exam_marks_rollup rr, scope sc
    where rr.school_id = sc.school_id
      and rr.exam_id in (select id from exams)
  ),
  source as (
    select * from roll
    union all
    select m.exam_id,
           m.class_id,
           coalesce(m.class_subject_id, sm.class_subject_id) as allocation,
           count(*),
           count(*) filter (where m.is_absent),
           count(*) filter (where not m.is_absent and m.marks_obtained is not null),
           coalesce(sum(100.0 * m.marks_obtained / nullif(m.max_marks, 0))
                      filter (where not m.is_absent and m.marks_obtained is not null), 0),
           count(*) filter (where not m.is_absent and m.marks_obtained is not null
                              and m.pass_marks is not null and m.marks_obtained >= m.pass_marks),
           count(*) filter (where not m.is_absent and m.marks_obtained is not null
                              and m.pass_marks is not null)
    from public.exam_marks m
    left join public.exam_subject_maps sm on sm.id = m.subject_map_id,
         scope sc
    where m.school_id = sc.school_id
      and m.exam_id in (select id from exams)
      and not exists (select 1 from roll)
    group by 1, 2, 3
  )
  select jsonb_build_object(
    'exams',     (select count(*) from exams),
    'marks',     (select coalesce(sum(rows_total), 0) from source),
    'subjects',  (select count(distinct allocation) from source),
    -- The one figure the rollup's grain cannot produce: a child appears under
    -- every subject they sat, so no sum deduplicates them. It has a grain of
    -- its own (0466), and falls back to counting when that is empty.
    'students',  (select coalesce(
                    (select s.students from public.exam_session_students s, scope sc
                      where s.school_id = sc.school_id and s.academic_session_id = sc.session_id),
                    (select count(distinct m.student_id) from public.exam_marks m, scope sc
                      where m.school_id = sc.school_id and m.exam_id in (select id from exams)))),
    'absent',    (select coalesce(sum(absent_rows), 0) from source),

    'by_status', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from exams group by status) q
    ),

    -- Percentage rather than raw marks: `max_marks` is copied onto each row at
    -- entry precisely because it varies between subjects and between years, so
    -- the mean of the marks column would be the mean of unlike things.
    'average_percent', (
      select round((sum(sum_percent) / nullif(sum(graded_rows), 0))::numeric, 1)
      from source
    ),
    'pass_rate', (
      select round(100.0 * sum(pass_ok) / greatest(sum(pass_eligible), 1), 1)
      from source
    ),

    'average_by_exam', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', avg_pc)
                                order by starts_on nulls last, name), '[]'::jsonb)
      from (
        select x.name,
               min(x.starts_on) as starts_on,
               round((sum(m.sum_percent) / nullif(sum(m.graded_rows), 0))::numeric, 1) as avg_pc
        from exams x join source m on m.exam_id = x.id
        group by x.name
        limit 8
      ) q
    ),
    'average_by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', avg_pc)
                                order by sort_order, name), '[]'::jsonb)
      from (
        select coalesce(c.name, 'Unassigned') as name,
               min(coalesce(c.sort_order, 9999)) as sort_order,
               round((sum(m.sum_percent) / nullif(sum(m.graded_rows), 0))::numeric, 1) as avg_pc
        from source m left join public.classes c on c.id = m.class_id
        group by 1
      ) q
    ),

    -- Entry progress per exam, which is the figure somebody about to lock an
    -- exam actually needs.
    'entry_progress', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', x.name, 'status', x.status,
               'subjects', coalesce(t.subjects, 0), 'marks', coalesce(t.marks, 0))
               order by x.starts_on nulls last, x.name), '[]'::jsonb)
      from exams x
      left join (
        select exam_id, count(distinct allocation) as subjects,
               coalesce(sum(rows_total), 0) as marks
        from source group by exam_id
      ) t on t.exam_id = x.id
    ),
    'grade_bands', (
      select count(*) from public.grade_bands g, scope sc
      where g.school_id = sc.school_id
    )
  )
$function$;

drop function if exists public.exams_dashboard_probe(uuid);

commit;
