-- =============================================================================
-- 0400 — How far a role can see, decided in the product
--
-- ── What was missing ───────────────────────────────────────────────────────
-- The scoping engine is complete. `iam.scoped_sections()` resolves a staff
-- member's sections from every mapping a school already keeps — class teacher,
-- assistant class teacher, subject allocation, co-teachers on that allocation,
-- and the timetable. `iam.role_scope_defaults` ships an opinion for all 18 role
-- keys (`teacher → assigned`, `accountant → school`, `head_of_dept →
-- department`). 427 policies consult it. Switched on, it works: a class teacher
-- of two sections goes from seeing all 73 children in the school to the 7 in
-- her own, and her attendance rows from 2,211 to 221.
--
-- The one thing absent was a way to SAY so from inside the product. The reach
-- of a role lived in `iam.role_grants.scope`, and only SQL could change it —
-- `iam` is not exposed to PostgREST, and the `scope` column on `public.roles`
-- is a different idea entirely (`parent` vs `staff`, which KIND of role it is).
--
-- So a school could be given class-based visibility, and could never choose it,
-- change it for one role, or see what it currently was.
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- Two functions, both `public` so the application can reach them, both
-- answering only to somebody who may already edit roles in that school.
-- =============================================================================

/**
 * How far this role currently sees.
 *
 * Returns the scope its grants agree on, or `mixed` when they disagree —
 * which is possible, because `iam.role_grants.scope` is per grant and this is
 * the first door that writes them all together. `null` for a role with no
 * grants at all.
 */
create or replace function public.role_data_scope(p_role_id uuid)
returns text
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_school uuid;
  v_kinds  int;
  v_scope  text;
begin
  select r.school_id into v_school from public.roles r where r.id = p_role_id;
  if v_school is null then
    return null;
  end if;

  /*
    Readable by anyone who may look at the roles screen for that school.

    The first clause is the same exemption `assert_tenant` and 0392 make, for
    the same reason: a migration, psql or the service role is not the person
    this guard is about, and without it this function cannot be called from the
    self-check below or from any server-side maintenance path.
  */
  if coalesce((select auth.role()), '') = 'authenticated'
     and not (
       (select public.is_super_admin())
       or ((select public.current_school_id()) = v_school and (select public.can_do('roles', 'view')))
     ) then
    raise exception 'You may not read the roles of this school.' using errcode = '42501';
  end if;

  select count(distinct coalesce(g.scope, 'school')), min(coalesce(g.scope, 'school'))
    into v_kinds, v_scope
    from iam.role_grants g
   where g.role_id = p_role_id;

  if coalesce(v_kinds, 0) = 0 then return null; end if;
  if v_kinds > 1 then return 'mixed'; end if;
  return v_scope;
end $$;

comment on function public.role_data_scope(uuid) is
  'The reach a role''s grants agree on — `school`, `assigned`, `department`, '
  '`own`, or `mixed`. See 0400.';


/**
 * Set how far a role sees, across every grant it holds.
 *
 * ── Why every grant, and not one ───────────────────────────────────────────
 * `scope` is stored per (role, resource, action), which is finer than any
 * school would want to administer. A head teacher thinking "my class teachers
 * should see their own classes" is making one decision, not eighty-eight, and a
 * screen offering eighty-eight switches is a screen nobody touches. The finer
 * grain stays available to SQL for the rare case that needs it.
 *
 * ── What it refuses ────────────────────────────────────────────────────────
 * A scope that is not one of the four the engine understands, a role in another
 * school, and a caller who may not edit roles. `all` is deliberately NOT
 * offered: it means "across tenants" and belongs to the platform operator, not
 * to a school administrator choosing what their staff can see.
 */
create or replace function public.set_role_data_scope(p_role_id uuid, p_scope text)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_school  uuid;
  v_changed integer;
begin
  if p_scope is null or p_scope not in ('school', 'assigned', 'department', 'own') then
    raise exception 'A role can see its school, its assigned classes, its department or its own records.'
      using errcode = '22023';
  end if;

  select r.school_id into v_school from public.roles r where r.id = p_role_id;
  if v_school is null then
    raise exception 'That role no longer exists.' using errcode = '42704';
  end if;

  -- Same exemption as the reader, and no wider.
  if coalesce((select auth.role()), '') = 'authenticated'
     and not (
       (select public.is_super_admin())
       or ((select public.current_school_id()) = v_school and (select public.can_do('roles', 'edit')))
     ) then
    raise exception 'You may not change the roles of this school.' using errcode = '42501';
  end if;

  update iam.role_grants g
     set scope      = p_scope,
         updated_at = now(),
         updated_by = (select auth.uid())
   where g.role_id = p_role_id
     and coalesce(g.scope, 'school') is distinct from p_scope;

  get diagnostics v_changed = row_count;
  return v_changed;
end $$;

comment on function public.set_role_data_scope(uuid, text) is
  'Sets the reach of every grant a role holds. One decision per role, because '
  'that is the decision a school actually makes. See 0400.';

revoke all on function public.role_data_scope(uuid) from public, anon;
revoke all on function public.set_role_data_scope(uuid, text) from public, anon;
grant execute on function public.role_data_scope(uuid) to authenticated;
grant execute on function public.set_role_data_scope(uuid, text) to authenticated;


-- ── Self-check ──────────────────────────────────────────────────────────────

do $$
declare
  v_role  uuid;
  v_scope text;
begin
  select id into v_role from public.roles where lower(name) like '%teacher%' limit 1;
  if v_role is null then
    raise notice '0400: no teacher role to read — functions installed, self-check skipped';
    return;
  end if;

  -- As postgres the permission branch is exempt, so this proves the reading
  -- half agrees with the table and nothing about the guard.
  select public.role_data_scope(v_role) into v_scope;
  raise notice '0400: a teacher role currently reads as %', coalesce(v_scope, 'no grants');
end $$;

notify pgrst, 'reload schema';
