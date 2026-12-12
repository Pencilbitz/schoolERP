/*
 * 0352 — a family's results list dropped every co-scholastic subject.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `my_child_results` reads `exam_marks`, and a subject whose entry mode is
 * `grade` or `rating` never gets a row there: `exam_recalc_subject` returns
 * early for one (0192 — a graded subject's mark is somebody's opinion, not that
 * function's), so the grade lives only in `exam_activity_marks.grade`.
 *
 * The result was a portal that listed four subjects for a class that teaches
 * nine, on the same page as a "Report card" button that hands the family a card
 * listing all nine. Same child, same afternoon, two different subject lists —
 * which is precisely the disagreement 0140 removed from the totals and this
 * left standing in the lines.
 *
 * ── The fix ─────────────────────────────────────────────────────────────────
 * A second leg, over the grade-only maps, unioned in. The three gates are
 * repeated on it verbatim rather than factored out: this is a SECURITY DEFINER
 * function and a leg that skipped one of them would be a way around all three.
 * They are (1) this child is mine, (2) my role may open Results, (3) the school
 * has released this exam.
 *
 * `grade` is a new output column, so the function has to be dropped and
 * recreated — Postgres will not change a return type in place. Nothing else
 * calls it: `/parent/results` and `/my/results` are the two readers, and both
 * take the row shape from the generated contract.
 *
 * A grade-only row carries `max_marks = 0` and a null `marks_obtained`, which
 * is how a reader tells "this subject is graded" from "this subject is marked
 * and has no mark yet" without a fourth column to explain it.
 */

drop function if exists public.my_child_results(uuid);

create function public.my_child_results(p_student_id uuid)
returns table (
  exam_id uuid,
  exam_name text,
  starts_on date,
  published_on timestamp with time zone,
  subject_label text,
  max_marks numeric,
  marks_obtained numeric,
  is_absent boolean,
  grade text,
  sort_order integer
)
language sql
stable
security definer
set search_path to ''
as $$
  /*
    Both legs are CTEs rather than two arms of a bare UNION: the graded leg
    needs its own `distinct on … order by` to pick a subject's last component,
    and an ORDER BY inside a UNION arm belongs to the union, not the arm.
  */
  with marked as (
  -- The marked subjects.
  select
    e.id,
    e.name,
    e.starts_on,
    e.published_on,
    coalesce(mapped.name, direct.name, 'Subject'),
    m.max_marks,
    m.marks_obtained,
    m.is_absent,
    m.grade,
    coalesce(map.sort_order, 0)
  from public.exam_marks m
  join public.exams e on e.id = m.exam_id
  -- Two ways a mark names its subject, and a mark uses exactly one of them: a
  -- computed roll-up goes through 0105's mapping (repointed at `class_subjects`
  -- by 0126), a manually keyed paper straight at the allocation.
  left join public.exam_subject_maps map on map.id = m.subject_map_id
  left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
  left join public.subjects mapped on mapped.id = map_cs.subject_id
  left join public.class_subjects cs on cs.id = m.class_subject_id
  left join public.subjects direct on direct.id = cs.subject_id
  where m.student_id = p_student_id
    and m.school_id = (select public.current_school_id())
    -- The three gates, unchanged from the policy: this child is mine, my role
    -- may open Results, and the school has released this exam. A definer
    -- function that skipped any of them would be a way around all three.
    and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
    and (select public.can_access('parent_results', false))
    and (select public.exam_result_published(m.exam_id, m.student_id))
  ),
  graded as (
  /*
    The graded subjects — Art & Craft, Physical Education, Music.

    One row per subject, not per component: a grade-only subject is one column
    by the way the builder makes one, and where a school has given it several
    the last in serial order is the subject's grade. `distinct on` is how that
    is said without a second aggregate over the same rows.
  */
  select distinct on (e.id, gmap.sort_order, subject.name)
    e.id,
    e.name,
    e.starts_on,
    e.published_on,
    subject.name,
    0::numeric,
    null::numeric,
    am.presence <> 'present',
    am.grade,
    gmap.sort_order
  from public.exam_activity_marks am
  join public.exam_subject_maps gmap on gmap.id = am.subject_map_id
  join public.exam_activities act on act.id = am.activity_id
  join public.exams e on e.id = am.exam_id
  join public.class_subjects gcs on gcs.id = gmap.class_subject_id
  join public.subjects subject on subject.id = gcs.subject_id
  where am.student_id = p_student_id
    and am.school_id = (select public.current_school_id())
    and gmap.entry_mode in ('grade', 'rating')
    and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
    and (select public.can_access('parent_results', false))
    and (select public.exam_result_published(am.exam_id, am.student_id))
  order by e.id, gmap.sort_order, subject.name, act.serial_no desc
  )
  select * from marked
  union all
  select * from graded
  order by 3 desc nulls last, 10, 5
$$;

grant execute on function public.my_child_results(uuid) to authenticated;
