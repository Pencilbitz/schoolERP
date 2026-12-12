-- =============================================================================
-- 0094 — Office/staff may log a student's leave request from the student record.
--
-- 0093 built the parent/student self-service path: `student_leave_requests`
-- insert required `student_id = iam.current_student_id()`, which is exactly
-- right for a family applying through their own login and exactly wrong for
-- the front office logging a phoned-in absence from the child's own record —
-- that caller's `current_student_id()` is null, so the insert silently failed
-- RLS. Same story for `select`: a class teacher reading a student's leave tab
-- who is not that student's `class_teacher_id` and holds no `student_leave`
-- grant saw nothing.
--
-- Both gaps close on the SAME grant the student record page already checks —
-- `students`, not `student_leave` — because this is a capability of viewing
-- and editing that page, not a separate module a school opts into. A request
-- logged this way still starts `pending` and still needs the class teacher (or
-- HR) to decide it; nothing here bypasses approval, only who may open one.
-- =============================================================================

drop policy if exists student_leave_requests_select on public.student_leave_requests;
create policy student_leave_requests_select on public.student_leave_requests for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      student_id = (select iam.current_student_id())
      or class_teacher_id = (select iam.current_staff_id())
      or (select public.can_do('student_leave', 'view'))
      or (select public.can_do('students', 'view'))
    )
  );

drop policy if exists student_leave_requests_insert on public.student_leave_requests;
create policy student_leave_requests_insert on public.student_leave_requests for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      student_id = (select iam.current_student_id())
      or (select public.can_do('students', 'edit'))
    )
  );

notify pgrst, 'reload schema';
