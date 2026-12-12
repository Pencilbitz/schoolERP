-- ─────────────────────────────────────────────────────────────────────────────
-- 0583 — a login can name its own staff row
--
-- Every screen where a person acts ON THEMSELVES needs one thing first: which
-- `staff` row is me. The web gets it from `getMyStaff()`, a plain select — and
-- that works there because every page it runs on is already behind a staff
-- grant that `staff_select` accepts.
--
-- It does not work for a teacher. `staff_select` wants `can_access('staff')`
-- while `iam.rls_enabled()` is false, which it is on this deployment, so a
-- class teacher reading her OWN row gets nothing back. The leave screens are
-- where that bites: `my_leave_types()` and the balance ledger are both keyed on
-- a staff id the applicant cannot look up, so the apply form has no
-- entitlement to show and no way to find out that it should.
--
-- The exams module already hit this and answered it as `exam_my_staff_id()`
-- (0565) — the right question under a module-shaped name. This is that function
-- promoted to the name it always had, with the exam one delegating so the two
-- cannot drift apart.
--
-- The identity IS the authorisation: no arguments, and nothing to pass that
-- could name somebody else's row.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.my_staff_id()
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  select s.id
    from public.staff s
   where s.profile_id = (select auth.uid())
     and s.school_id = (select public.current_school_id())
$function$;

comment on function public.my_staff_id() is
  'The staff row behind the signed-in login, in the session''s school. Definer because staff_select refuses a teacher her own row while iam.rls_enabled() is false.';

revoke all on function public.my_staff_id() from public, anon;
grant execute on function public.my_staff_id() to authenticated;

-- One definition, two names. 0565's caller stays exactly as it was.
create or replace function public.exam_my_staff_id()
returns uuid
language sql
stable security definer
set search_path to ''
as $function$
  select public.my_staff_id()
$function$;
