/*
 * 0358 — the family's PRINTED card still dropped the co-scholastic subjects.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * 0352 fixed `my_child_results`, which is the LIST on /parent/results. The
 * "Report card" button on the same rows goes through `my_child_result_lines`
 * (0193), a different function, and that one was left reading `exam_marks`
 * alone — where a `grade`/`rating` subject never has a row, because
 * `exam_recalc_subject` returns early for one (0192).
 *
 * So after 0352 the page listed nine subjects and the card printed from it
 * listed six. That is the exact disagreement 0352's own header says it removed,
 * moved one click to the right — and the card is the copy a family keeps.
 *
 * ── Why a union and not a fix at the source ─────────────────────────────────
 * `exam_marks.max_marks` is `not null check (max_marks > 0)` (0071), and 0105
 * states the position: "out of 0" is not a result, which is why the roll-up
 * DELETES rather than zeroes. A graded subject has no maximum, so the row
 * cannot exist. Union-at-read is the only shape the schema allows, and it is
 * the same shape 0352 used.
 *
 * `graded` false keeps the subject out of every total, exactly as a
 * `counts_to_total = false` marked subject already is. `max_marks` is 0 and
 * `marks_obtained` null, which is how `report-card-print.ts` tells a graded row
 * from an unmarked one and leaves the number columns empty rather than dashed.
 *
 * The three gates are repeated verbatim on the second leg rather than factored
 * out: this is SECURITY DEFINER, and a leg that skipped one would be a way
 * around all three.
 */

create or replace function public.my_child_result_lines(p_student_id uuid, p_exam_id uuid)
returns table (
  subject text,
  sort_order integer,
  max_marks numeric,
  marks_obtained numeric,
  is_absent boolean,
  pass_marks numeric,
  graded boolean,
  scale_id uuid,
  grade text
)
language sql
stable
security definer
set search_path to ''
as $$
  with marked as (
    select
      coalesce(mapped.name, direct.name, 'Subject') as subject,
      coalesce(map.sort_order, cs.sort_order, 0)    as sort_order,
      m.max_marks,
      m.marks_obtained,
      m.is_absent,
      m.pass_marks,
      coalesce(map.counts_to_total, mapped.is_graded, direct.is_graded, true) as graded,
      map.grade_scale_id as scale_id,
      m.grade
    from public.exam_marks m
    left join public.exam_subject_maps map on map.id = m.subject_map_id
    left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
    left join public.subjects mapped on mapped.id = map_cs.subject_id
    left join public.class_subjects cs on cs.id = m.class_subject_id
    left join public.subjects direct on direct.id = cs.subject_id
    where m.student_id = p_student_id
      and m.exam_id = p_exam_id
      and m.school_id = (select public.current_school_id())
      and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(m.exam_id, m.student_id))
  ),
  graded_only as (
    /*
      Art & Craft, Physical Education, Music — one grade each, no number.
      `distinct on` picks the last component in serial order where a school has
      given the subject more than one, which is the rule the entry grid shows.
    */
    select distinct on (gmap.sort_order, subject.name)
      subject.name              as subject,
      gmap.sort_order,
      0::numeric                as max_marks,
      null::numeric             as marks_obtained,
      am.presence <> 'present'  as is_absent,
      null::numeric             as pass_marks,
      false                     as graded,
      gmap.grade_scale_id       as scale_id,
      am.grade
    from public.exam_activity_marks am
    join public.exam_subject_maps gmap on gmap.id = am.subject_map_id
    join public.exam_activities act on act.id = am.activity_id
    join public.class_subjects gcs on gcs.id = gmap.class_subject_id
    join public.subjects subject on subject.id = gcs.subject_id
    where am.student_id = p_student_id
      and am.exam_id = p_exam_id
      and am.school_id = (select public.current_school_id())
      and gmap.entry_mode in ('grade', 'rating')
      and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
      and (select public.can_access('parent_results', false))
      and (select public.exam_result_published(am.exam_id, am.student_id))
    order by gmap.sort_order, subject.name, act.serial_no desc
  )
  select * from marked
  union all
  select * from graded_only
  order by 2, 1
$$;

grant execute on function public.my_child_result_lines(uuid, uuid) to authenticated;
