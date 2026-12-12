/*
 * 0356 — the assessment list stopped counting at a thousand marks.
 *
 * ── What was wrong ──────────────────────────────────────────────────────────
 * `loadExamSession` read EVERY mark row for the session —
 * `from('exam_marks').select('exam_id, class_subject_id, subject_map_id')
 *  .in('exam_id', ids)` — and counted them in TypeScript. PostgREST caps an
 * unranged select at a thousand rows, so on a session with more than that the
 * last assessments in the result simply lost their marks.
 *
 * On DEMO, with 1,080 marks across three assessments, the list read:
 *
 *   Unit Test I    360 marks in 33 subjects     ✓
 *   Unit Test II   360 marks in 33 subjects     ✓
 *   Half-Yearly    280 marks in 27 subjects     ✗  (it also has 360 in 33)
 *
 * Exactly the eighty rows over the cap, missing from whichever assessment
 * happened to sort last. A school of any size is over the cap on its first
 * term, and the figure this breaks is the one the screen itself names as what
 * you check before locking an assessment — so it under-reports precisely when
 * somebody is asking "is anything still missing?".
 *
 * Paging the read would fix the count and replace it with a worse problem: a
 * secondary with forty classes keys hundreds of thousands of marks a year, and
 * drawing a list of five assessments should not stream all of them into Node.
 *
 * ── The fix ─────────────────────────────────────────────────────────────────
 * Count where the rows are. One row per (assessment, class) — the two figures
 * the list shows, plus the class linkage it needs anyway — so the payload is
 * proportional to the timetable rather than to the roll.
 *
 * SECURITY INVOKER on purpose: `exam_marks` already has a scope-aware select
 * policy, so a class teacher's counts describe the classes they can see, which
 * is what every other number on that screen already does. A definer function
 * would quietly show them the whole school's.
 *
 * `subjects` counts the allocation however the mark names it — directly when it
 * was keyed as one whole paper, through the subject map when the engine
 * totalled it from columns. Same coalesce as 0351 and 0355.
 */

create or replace function public.exam_session_mark_counts(p_session_id uuid)
returns table (
  exam_id uuid,
  class_id uuid,
  marks bigint,
  subjects bigint
)
language sql
stable
security invoker
set search_path to ''
as $$
  select
    em.exam_id,
    /*
      `exam_marks.class_id` is filled by trigger on both entry paths, but is
      nullable and ON DELETE SET NULL — the allocation is the fallback, and
      reaching it goes through the map when the mark carries one.
    */
    coalesce(em.class_id, cs.class_id) as class_id,
    count(*) as marks,
    /*
      Distinct per (exam, class) rather than per exam, because the caller sums
      these rows: a subject map belongs to exactly one class, so the per-class
      distincts add up to the per-exam distinct with no double counting.
    */
    count(distinct coalesce(em.subject_map_id, em.class_subject_id)) as subjects
  from public.exam_marks em
  join public.exams e on e.id = em.exam_id
  left join public.exam_subject_maps map on map.id = em.subject_map_id
  left join public.class_subjects cs
    on cs.id = coalesce(em.class_subject_id, map.class_subject_id)
  where e.academic_session_id = p_session_id
  group by 1, 2
$$;

grant execute on function public.exam_session_mark_counts(uuid) to authenticated;
