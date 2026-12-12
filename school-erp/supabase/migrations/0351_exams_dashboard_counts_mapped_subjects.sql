/*
 * 0351 — the examinations dashboard could not see a column-built assessment.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `exams_dashboard` counted subject-classes as
 * `count(distinct exam_marks.class_subject_id)`. That column is filled only by
 * the whole-paper entry path. Every assessment built the way the product itself
 * builds one — `/exams/new` → `/exams/[id]/build`, or `exam_build_from_wizard`
 * — records marks per COLUMN in `exam_activity_marks`, and `exam_recalc_subject`
 * totals them into an `exam_marks` row keyed by `subject_map_id` with
 * `class_subject_id` left NULL (0104's `exam_marks_has_a_subject` allows either,
 * and the totalling path deliberately writes the map).
 *
 * So a school on the default path saw:
 *
 *   Marks entered   864     Across 0 subject-classes
 *   Readiness       Subject-classes with marks — 0
 *   Mark entry, exam by exam — "Nothing entered yet", on every row, including
 *                              two published assessments with 360 marks each
 *
 * Three panels reporting nothing while the same page's "average by exam" and
 * "average by class" — which do not touch `class_subject_id` — reported the
 * marks correctly. It reads exactly like data loss, and the figure it breaks is
 * the one the panel itself names as "the figure to check before locking".
 *
 * ── The fix ─────────────────────────────────────────────────────────────────
 * Resolve the allocation through the subject map when the row does not carry it
 * directly. `exam_subject_maps.class_subject_id` is NOT NULL, so the coalesce
 * always lands on something, and the two entry shapes count into the same
 * bucket — which matters, because a subject keyed one way in Term I and the
 * other in Term II is one subject.
 *
 * `session-tree.ts` (the assessment list) already did this, which is why the
 * list said "360 marks in 33 subjects" on the same data the dashboard called
 * empty. This makes the RPC agree with it.
 *
 * `entry_progress.marks` was always right; only its `subjects` was wrong — but
 * the panel prints "Nothing entered yet" when subjects is 0, so the marks count
 * never reached the screen.
 *
 * No table changes, no data changes: one function body.
 */

create or replace function public.exams_dashboard(p_session_id uuid default null)
returns jsonb
language sql
stable
set search_path to 'public'
as $$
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
  marks as (
    /*
      `allocation` is the subject-class this mark belongs to, however it was
      keyed. A whole-paper row carries it; a totalled row carries the map that
      names it. Counting the raw column saw only the first kind.
    */
    select m.exam_id,
           coalesce(m.class_subject_id, sm.class_subject_id) as allocation,
           m.student_id, m.class_id,
           m.marks_obtained, m.max_marks, m.pass_marks, m.is_absent
    from public.exam_marks m
    left join public.exam_subject_maps sm on sm.id = m.subject_map_id,
         scope sc
    where m.school_id = sc.school_id
      and m.exam_id in (select id from exams)
  )
  select jsonb_build_object(
    'exams',     (select count(*) from exams),
    'marks',     (select count(*) from marks),
    'subjects',  (select count(distinct allocation) from marks),
    'students',  (select count(distinct student_id) from marks),
    'absent',    (select count(*) from marks where is_absent),

    'by_status', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from exams group by status) q
    ),

    -- Percentage rather than raw marks: `max_marks` is copied onto each row at
    -- entry precisely because it varies between subjects and between years, so
    -- the mean of the marks column would be the mean of unlike things.
    'average_percent', (
      select round(avg(100.0 * marks_obtained / nullif(max_marks, 0))::numeric, 1)
      from marks where not is_absent and marks_obtained is not null
    ),
    'pass_rate', (
      select round(
        100.0 * count(*) filter (
          where pass_marks is not null and marks_obtained >= pass_marks
        ) / greatest(count(*) filter (where pass_marks is not null), 1), 1)
      from marks where not is_absent and marks_obtained is not null
    ),

    'average_by_exam', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', avg_pc)
                                order by starts_on nulls last, name), '[]'::jsonb)
      from (
        select x.name,
               min(x.starts_on) as starts_on,
               round(avg(100.0 * m.marks_obtained / nullif(m.max_marks, 0))::numeric, 1) as avg_pc
        from exams x join marks m on m.exam_id = x.id
        where not m.is_absent and m.marks_obtained is not null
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
               round(avg(100.0 * m.marks_obtained / nullif(m.max_marks, 0))::numeric, 1) as avg_pc
        from marks m left join public.classes c on c.id = m.class_id
        where not m.is_absent and m.marks_obtained is not null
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
        select exam_id, count(distinct allocation) as subjects, count(*) as marks
        from marks group by exam_id
      ) t on t.exam_id = x.id
    ),
    'grade_bands', (
      select count(*) from public.grade_bands g, scope sc
      where g.school_id = sc.school_id
    )
  )
$$;
