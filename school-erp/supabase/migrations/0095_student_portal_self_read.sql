-- =============================================================================
-- 0095 — student/parent portal: the missing self-read
--
-- 0093 gave a parent/student login self-read on `student_leave_requests`
-- (`iam.current_student_id()` in its own policies) and called out exactly why:
-- a parent's `profiles.role_id` is null by design, so `can_access()`/`can_do()`
-- can only ever answer false for them. The same reasoning was never carried
-- over to `public.students` itself, which `getStudentPortalSession` (the
-- portal's session resolver) reads directly through the RLS-bound client,
-- filtered on `profile_id = auth.uid()`.
--
-- The effect: that select returns zero rows for every real parent/student
-- login, `session.student` is always null, and the portal layout redirects to
-- /login — which middleware immediately bounces back to /my because the
-- profile's role IS parent/student. ERR_TOO_MANY_REDIRECTS, reproduced by
-- signing in as a freshly activated student login and requesting /my.
--
-- Fix, in the same idiom as 0026's `self_select_expr` for `roles`/
-- `role_permissions`: a parent/student may read the `students` row that
-- defines them, and nothing else — insert/update/delete are untouched.
-- `sections`/`staff` are not self-rows for a parent, so they stay locked; a
-- narrow SECURITY DEFINER function resolves the one fact the leave screens
-- need from them (the class teacher's name for the caller's own child),
-- the same shape as `iam.current_student_id()`.
-- =============================================================================

update iam.scope_map
   set self_select_expr = 'profile_id = (select auth.uid())'
 where table_name = 'students';

select public.apply_tenant_rls('students', 'students');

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
     )
$$;

comment on function public.class_teacher_for_student(uuid) is
  'The class teacher''s name for one student, for the leave screens. Bypasses '
  'RLS on sections/staff deliberately — a parent has no page grant on either '
  'table, only the narrower right to see who is assigned to their own '
  'child''s section. Staff calling it still need students.view.';

grant execute on function public.class_teacher_for_student(uuid) to authenticated;

-- The invariant this migration exists to restore, asserted structurally.
do $$
declare v_qual text;
begin
  select p.qual into v_qual from pg_policies p
   where p.schemaname = 'public' and p.tablename = 'students' and p.policyname = 'students_select';

  if coalesce(v_qual, '') not like '%profile_id%' then
    raise exception
      'public.students: the self-read exception did not take effect. A '
      'parent/student login still cannot read the row that defines them.';
  end if;
end $$;

notify pgrst, 'reload schema';
