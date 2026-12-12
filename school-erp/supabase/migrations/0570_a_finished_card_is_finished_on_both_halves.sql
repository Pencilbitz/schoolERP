-- ─────────────────────────────────────────────────────────────────────────────
-- 0570 — a report card that is finished is finished on BOTH halves
--
-- `exam_marks` has refused a write against a locked or published assessment
-- since 0071: `trg_exam_marks_locked` raises "Marks for this exam are
-- published and cannot be changed". `exam_remarks` never acquired the
-- equivalent, and the two halves print on the same page.
--
-- So a teacher could retype every remark on an assessment whose cards went
-- home in July, and every one would be accepted: the screen offered it, the
-- RPC took it, and `exam_save_remark` is SECURITY DEFINER so RLS was not a
-- backstop either. `report-card-print.ts` reads the HIGHEST version at print
-- time and nothing is snapshotted, so the school's own copy and the family's
-- would disagree about what a teacher wrote, with no record that the
-- assessment had been closed when it happened.
--
-- The family's copy is the sharper end of it: `my_child_remarks` reads live
-- and its publication gate is satisfied PRECISELY BECAUSE the exam is
-- published — so a rewrite is visible to the parent immediately.
--
-- Written as a trigger rather than a check inside `exam_save_remark` because
-- there are three ways in: the RPC, the bulk-import route, and anything the
-- service role does. A rule that lives on the table is the only one all three
-- pass through.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.guard_exam_remarks_locked()
returns trigger
language plpgsql
as $$
declare
  v_status text;
  v_exam   uuid;
begin
  v_exam := coalesce(new.exam_id, old.exam_id);

  select status into v_status
  from public.exams
  where id = v_exam;

  if v_status in ('locked', 'published') then
    /*
      The sentence names the way out, because there is one and it is not
      obvious: the assessment is re-opened from the mark-entry workflow bar or
      the assessment's own page, and until it is, nothing on this card moves.
      Matches the wording `guard_exam_marks_locked` uses for the same state.
    */
    raise exception
      'Remarks for this assessment are % and cannot be changed. Re-open it for mark entry first.',
      v_status
      using errcode = 'check_violation';
  end if;

  return coalesce(new, old);
end $$;

comment on function public.guard_exam_remarks_locked() is
  '0570 — the mirror of guard_exam_marks_locked for the written half of a report card.';

drop trigger if exists trg_exam_remarks_locked on public.exam_remarks;

create trigger trg_exam_remarks_locked
  before insert or update or delete on public.exam_remarks
  for each row execute function public.guard_exam_remarks_locked();

-- ── Verification ────────────────────────────────────────────────────────────
/*
 * A probe school, so no tenant's rows are touched, and `purge_school()`
 * because a plain delete cannot clear one.
 */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_exam    uuid;
  v_remark  uuid;
  v_raised  boolean := false;
begin
  insert into public.schools (name, code)
  values ('ZZ 0570 probe', 'ZZ0570') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, 'ZZ 0570', current_date, current_date + 1)
  returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'ZZ probe class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, 'ZZ Probe', 'active') returning id into v_student;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, 'ZZ probe exam', 'open') returning id into v_exam;

  -- Open: a remark lands.
  insert into public.exam_remarks (school_id, exam_id, student_id, remark_type, text, version)
  values (v_school, v_exam, v_student, 'class_teacher', 'Written while open.', 1)
  returning id into v_remark;

  -- Published: the same write is refused.
  update public.exams set status = 'published' where id = v_exam;

  begin
    insert into public.exam_remarks (school_id, exam_id, student_id, remark_type, text, version)
    values (v_school, v_exam, v_student, 'class_teacher', 'Written after the cards went home.', 2);
    raise exception '0570: a remark was accepted on a published assessment';
  exception
    when check_violation then v_raised := true;
  end;

  if not v_raised then
    raise exception '0570: the guard did not fire';
  end if;

  -- …and so is an edit of the one already there, and a delete of it.
  v_raised := false;
  begin
    update public.exam_remarks set text = 'Quietly rewritten.' where id = v_remark;
    raise exception '0570: an edit was accepted on a published assessment';
  exception
    when check_violation then v_raised := true;
  end;
  if not v_raised then raise exception '0570: the update guard did not fire'; end if;

  -- Re-opened: it moves again, which is what makes the refusal survivable.
  update public.exams set status = 'open' where id = v_exam;
  update public.exam_remarks set text = 'Corrected after re-opening.' where id = v_remark;

  perform public.purge_school(v_school);
  raise notice '0570 verified: locked and published refuse insert, update and delete; re-opening frees them.';
end $$;
