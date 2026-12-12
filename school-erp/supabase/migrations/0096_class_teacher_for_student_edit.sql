-- =============================================================================
-- 0096 — the submit path was still reading `sections` directly
--
-- 0095 fixed the *display* half of the class-teacher lookup by giving
-- `getClassTeacher` a SECURITY DEFINER path (`class_teacher_for_student`).
-- `insertStudentLeaveRequest` (src/features/student-leave/actions.ts) had its
-- own, separate re-resolution of the class teacher at submit time, reading
-- `sections.class_teacher_id` straight through the caller's own RLS-bound
-- client — the exact same read a parent/student login cannot make. The apply
-- screen would correctly say "Goes to <name>" and then fail every submission
-- with "no class teacher assigned", because 0095's fix never reached that
-- code path. actions.ts now calls this same function instead.
--
-- While here: widen the staff arm to check `students.edit` as well as
-- `students.view`, matching 0094's own bespoke policies, which check both
-- rather than assuming one implies the other — `applyForStudentLeaveByStaff`
-- gates on `requirePage('students', 'edit')` alone.
-- =============================================================================

create or replace function public.class_teacher_for_student(p_student_id uuid)
returns table(id uuid, first_name text, last_name text)
language sql stable security definer set search_path = public as $$
  select st.id, st.first_name, st.last_name
    from public.students s
    join public.sections sec on sec.id = s.section_id
    join public.staff st on st.id = sec.class_teacher_id
   where s.id = p_student_id
     and s.school_id = (select public.current_school_id())
     and (
       s.id = (select iam.current_student_id())
       or (select public.can_do('students', 'view'))
       or (select public.can_do('students', 'edit'))
     )
$$;

notify pgrst, 'reload schema';
