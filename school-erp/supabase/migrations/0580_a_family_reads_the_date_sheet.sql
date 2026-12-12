-- ─────────────────────────────────────────────────────────────────────────────
-- 0580 — a family reads the date sheet
--
-- 0579 gave the papers their dates, behind the `exams` grant — a staff key a
-- guardian never holds. The portal reads through definers keyed on who is
-- asking (`my_children()`, 0342), so the date sheet gets the same door: the
-- caller's guardian links name the children, the children name the classes,
-- and the classes name the slots. No p_school argument — the identity IS the
-- authorisation, scoped by `current_school_id()` like every portal read.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.my_exam_timetable()
returns table(
  student_id   uuid,
  class_id     uuid,
  exam_id      uuid,
  exam_name    text,
  subject_name text,
  exam_date    date,
  starts_at    time,
  ends_at      time
)
language sql
stable security definer
set search_path to ''
as $function$
  select s.id,
         s.class_id,
         e.id,
         e.name,
         subj.name,
         slot.exam_date,
         slot.starts_at,
         slot.ends_at
    from public.students s
    join public.exam_timetable_slots slot
      on slot.class_id = s.class_id
     and slot.school_id = s.school_id
    join public.exams e on e.id = slot.exam_id
    join public.exam_subject_maps m on m.id = slot.exam_subject_map_id
    join public.class_subjects cs on cs.id = m.class_subject_id
    join public.subjects subj on subj.id = cs.subject_id
   where s.id = any ((select iam.guardian_student_ids())::uuid[])
     and s.school_id = (select public.current_school_id())
   order by slot.exam_date, slot.starts_at nulls last, subj.name
$function$;

revoke all on function public.my_exam_timetable() from public, anon;
grant execute on function public.my_exam_timetable() to authenticated;

comment on function public.my_exam_timetable() is
  'The date sheet for the calling guardian''s children — 0580. Identity is the authorisation; rows come only for their own classes in the active school.';

-- ── Verification ────────────────────────────────────────────────────────────
do $$
declare
  v_rows int;
begin
  /* With no auth identity there are no guardian links and no active school —
     the function must answer with silence, not an error. */
  select count(*) into v_rows from public.my_exam_timetable();
  if v_rows <> 0 then
    raise exception '0580: an anonymous caller read % date-sheet rows', v_rows;
  end if;

  if not exists (
    select 1
      from information_schema.routine_privileges
     where routine_schema = 'public'
       and routine_name = 'my_exam_timetable'
       and grantee = 'authenticated'
       and privilege_type = 'EXECUTE'
  ) then
    raise exception '0580: authenticated cannot execute my_exam_timetable';
  end if;

  raise notice '0580 verified: silence without identity, execute for the signed-in.';
end $$;
