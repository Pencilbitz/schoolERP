-- =============================================================================
-- 0016 — FIX: a user must be able to read their own permissions.
--
-- 0001 protected `role_permissions` with the standard generator:
--
--     select public.apply_tenant_rls('role_permissions', 'roles');
--
-- which makes *reading* the table require the `roles` page grant. But
-- `getSession()` reads exactly that table to discover what the caller may do,
-- so anyone without the `roles` grant got an empty permission map and was
-- denied every page — including pages the database had explicitly granted them.
--
-- Administrators never saw it: `can_access()` returns true for them before it
-- consults the table at all. The bug only appears once a tenant has real
-- non-admin logins, where the symptom is a teacher with `attendance` access
-- being bounced off /attendance.
--
-- The fix: reading your OWN role's grants needs no permission. Reading anyone
-- else's still requires the `roles` grant, and changing any of them still
-- requires `roles` + edit, so the roles editor stays privileged.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- The caller's role, resolved without tripping RLS on profiles.
create or replace function public.current_role_id()
returns uuid language sql stable security definer set search_path = public as $$
  select role_id from public.profiles where id = auth.uid()
$$;

grant execute on function public.current_role_id() to authenticated;

-- -----------------------------------------------------------------------------
-- Replace only the SELECT policy. The insert/update/delete policies generated
-- by apply_tenant_rls stay exactly as they were: still gated on can_access
-- ('roles', true), so no one can widen their own access.
-- -----------------------------------------------------------------------------
drop policy if exists role_permissions_select on public.role_permissions;
create policy role_permissions_select on public.role_permissions
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      -- Your own grants: always readable, or you could never be authorised.
      role_id = (select public.current_role_id())
      -- Everyone else's: only for those who administer roles.
      or (select public.can_access('roles', false))
    )
  );

-- -----------------------------------------------------------------------------
-- `roles` itself has the same shape of problem, though a milder one: the
-- sidebar and profile screens show a user their role's name. Reading the row
-- you are assigned to needs no privilege either.
-- -----------------------------------------------------------------------------
drop policy if exists roles_select on public.roles;
create policy roles_select on public.roles
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      id = (select public.current_role_id())
      or (select public.can_access('roles', false))
    )
  );

notify pgrst, 'reload schema';
