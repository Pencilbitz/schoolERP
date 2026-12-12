-- ─────────────────────────────────────────────────────────────────────────────
-- 0571 — a remark answers to the timetable, the way a mark does
--
-- 0563 scoped MARK entry to the people who actually teach the class:
-- `exam_may_key(map, section)` is the rule, `guard_exam_activity_marks_locked`
-- enforces it, and `exams:edit` on its own stopped being enough. Remarks never
-- learned it. `exam_save_remark` checks the tenant and `can_access('exams')`
-- and nothing else — so any login holding the Examinations grant could write
-- any class's remarks, about any child, in any teacher's voice.
--
-- The screen was narrowed today; the database was not, and the database is the
-- part that matters. `exam_save_remark` is SECURITY DEFINER, so RLS was never
-- going to be the backstop either.
--
-- ── What a remark's scope actually is ────────────────────────────────────────
-- Not the same as a mark's, and the difference is the point:
--
--   subject_teacher — about ONE subject, so it is the subject teacher's rule:
--                     the allocation, or a co-teacher seat on it.
--   everything else — about the CHILD, so it is the class teacher's seat, or
--                     the whole-school one. A principal's line and a school's
--                     own commentary field are both "about this child".
--
-- `exam_my_scope()` (0564) already answers both halves for the caller and takes
-- no argument, which is what makes it safe to call from a trigger.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.exam_may_remark(
  p_student_id    uuid,
  p_remark_type   text,
  p_subject_map_id uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_class   uuid;
  v_section uuid;
  v_alloc   uuid;
begin
  /*
    The service role, and anything else with no JWT. That is a migration or a
    sweep, not a teacher outside their timetable — the same carve-out
    `guard_exam_activity_marks_locked` makes, and for the same reason.
  */
  if auth.uid() is null then return true; end if;

  -- The exam cell and administrators key from paper slips for the whole school.
  if public.is_school_admin() or public.can_do('exams', 'approve') then
    return true;
  end if;

  select class_id, section_id into v_class, v_section
  from public.students
  where id = p_student_id;

  if v_class is null then return false; end if;

  if p_remark_type = 'subject_teacher' then
    /*
      A sentence about one subject belongs to whoever teaches it. The map
      names the allocation; the allocation names the teacher, and
      `exam_my_scope()` has already resolved both the direct `staff_id` and
      any co-teacher seat for the caller.
    */
    if p_subject_map_id is null then return false; end if;

    select class_subject_id into v_alloc
    from public.exam_subject_maps
    where id = p_subject_map_id;

    return v_alloc is not null
       and v_alloc in (select allocation_id from public.exam_my_scope()
                       where allocation_id is not null);
  end if;

  /*
    Everything else is about the child, which is the class teacher's seat —
    their own section, or the class where the roll is not split.
  */
  return v_section in (select section_id from public.exam_my_scope()
                       where section_id is not null)
      or v_class in (select class_id from public.exam_my_scope()
                     where class_id is not null);
end $$;

comment on function public.exam_may_remark(uuid, text, uuid) is
  '0571 — the remark half of 0563''s exam_may_key: a subject remark answers to the allocation, every other kind to the class-teacher seat.';

revoke all on function public.exam_may_remark(uuid, text, uuid) from public;
grant execute on function public.exam_may_remark(uuid, text, uuid) to authenticated;

-- ── Enforced where every door passes ────────────────────────────────────────
/*
 * Folded into 0570's trigger rather than added beside it, so the two refusals
 * are read in a fixed order: "the card is finished" first, because that is the
 * one a teacher who may key will meet, and "not your class" second.
 */
create or replace function public.guard_exam_remarks_locked()
returns trigger
language plpgsql
as $$
declare
  v_status text;
  v_exam   uuid;
  v_row    public.exam_remarks;
begin
  v_row  := coalesce(new, old);
  v_exam := v_row.exam_id;

  select status into v_status from public.exams where id = v_exam;

  if v_status in ('locked', 'published') then
    raise exception
      'Remarks for this assessment are % and cannot be changed. Re-open it for mark entry first.',
      v_status
      using errcode = 'check_violation';
  end if;

  if not public.exam_may_remark(v_row.student_id, v_row.remark_type, v_row.subject_map_id) then
    raise exception
      'This child is not on a roll you write remarks for. A subject remark needs the subject on your timetable; any other kind needs the class-teacher seat.'
      using errcode = 'insufficient_privilege';
  end if;

  return v_row;
end $$;

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * Only the shapes that do not need a signed-in caller: the trigger body runs
 * as superuser here, where `auth.uid()` is null and the carve-out above
 * returns true, so a probe cannot prove the REFUSAL from inside a migration.
 * What it can prove is that the function exists with the right signature, is
 * revoked from public, and that 0570's half still fires.
 */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_exam    uuid;
  v_raised  boolean := false;
begin
  if to_regprocedure('public.exam_may_remark(uuid, text, uuid)') is null then
    raise exception '0571: exam_may_remark was not created';
  end if;

  if has_function_privilege('public', 'public.exam_may_remark(uuid, text, uuid)', 'execute') then
    raise exception '0571: exam_may_remark is still executable by public';
  end if;

  insert into public.schools (name, code)
  values ('ZZ 0571 probe', 'ZZ0571') returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, 'ZZ 0571', current_date, current_date + 1) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe class') returning id into v_class;
  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, 'ZZ Probe', 'active') returning id into v_student;
  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, 'ZZ probe exam', 'published') returning id into v_exam;

  begin
    insert into public.exam_remarks (school_id, exam_id, student_id, remark_type, text, version)
    values (v_school, v_exam, v_student, 'class_teacher', 'Should be refused.', 1);
    raise exception '0571: 0570''s published guard stopped firing';
  exception
    when check_violation then v_raised := true;
  end;
  if not v_raised then raise exception '0571: the published guard did not fire'; end if;

  perform public.purge_school(v_school);
  raise notice '0571 verified: exam_may_remark exists and is not public; 0570''s guard still fires.';
end $$;
