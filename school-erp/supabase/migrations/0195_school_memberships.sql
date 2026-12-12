-- =============================================================================
-- 0195 — one person, many schools, many roles.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- `profiles` carried ONE `school_id` and ONE `role_id`, and `auth.users` keeps
-- email unique per project. Between them, an email was a single person at a
-- single school holding a single role. A teacher who also covers a sister
-- branch, or an accountant who is also a class teacher, had no way to exist —
-- the workaround was a second account with a second email, which is why the
-- account switcher (0-account vault) was built.
--
-- ── The shape this adds ────────────────────────────────────────────────────
-- `school_members`      one row per (person, school) — the fact of belonging.
-- `school_member_roles` many roles per membership — the grants they hold there.
--
-- ── Why `profiles` keeps its school_id and role_id ─────────────────────────
-- `current_school_id()` reads `profiles.school_id`, and 933 of this database's
-- 983 RLS policies are written against it. Re-pointing that function at a
-- session-carried school would rewrite the tenant boundary of every table at
-- once — the single change most likely to leak one school's rows into another.
--
-- So `profiles` stays, demoted in meaning: it is no longer WHO YOU ARE, it is
-- WHICH MEMBERSHIP IS CURRENTLY ACTIVE. Sign-in re-points it to the school
-- being entered, and every policy in the database keeps working unread and
-- unchanged. The cost is honest and stated here rather than discovered later:
-- the active school is per-ACCOUNT, not per-session, so the same account open
-- in two tabs on two schools resolves to whichever signed in last. Two schools
-- at once still needs two logins and the switcher.
--
-- ── What actually changes behaviour ────────────────────────────────────────
-- Only `can_access()`, and only additively: it keeps its existing single-role
-- check and UNIONs the roles held through the active membership. Nobody's
-- permissions shrink. `is_school_admin()` and `current_school_id()` are not
-- touched, because sign-in keeps `profiles.role` truthful for the active school.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Membership                                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.school_members (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id)     on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,

  -- Mirrors `profiles.role` but PER SCHOOL: admin at one branch, staff at the
  -- next. Sign-in copies this onto the profile, which is what `is_school_admin()`
  -- and every legacy check already read.
  coarse_role text not null default 'staff' check (coarse_role in ('admin', 'staff')),

  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  created_by  uuid references auth.users(id) on delete set null,

  unique (user_id, school_id)
);

create index if not exists school_members_user_idx   on public.school_members(user_id);
create index if not exists school_members_school_idx on public.school_members(school_id);

comment on table public.school_members is
  'One row per (person, school). The active one is mirrored onto profiles.school_id by sign-in.';

/* -------------------------------------------------------------------------- */
/* 2. Roles held within a membership                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.school_member_roles (
  member_id uuid not null references public.school_members(id) on delete cascade,
  role_id   uuid not null references public.roles(id)          on delete cascade,
  primary key (member_id, role_id)
);

/*
 * A role belongs to a school. Attaching school A's role to a membership of
 * school B would hand out A's grants while B's rows are the ones on screen —
 * a cross-tenant escalation that no RLS policy downstream would catch, because
 * by then `can_access()` has already said yes. The FKs cannot express this
 * (they point at different tables), so it is a trigger.
 */
create or replace function public.school_member_role_same_school()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member_school uuid;
  v_role_school   uuid;
begin
  select school_id into v_member_school from public.school_members where id = new.member_id;
  select school_id into v_role_school   from public.roles          where id = new.role_id;

  if v_member_school is null or v_role_school is null or v_member_school <> v_role_school then
    raise exception
      'role % belongs to school %, not to the membership''s school %',
      new.role_id, v_role_school, v_member_school;
  end if;

  return new;
end $$;

drop trigger if exists school_member_roles_same_school on public.school_member_roles;
create trigger school_member_roles_same_school
  before insert or update on public.school_member_roles
  for each row execute function public.school_member_role_same_school();

/* -------------------------------------------------------------------------- */
/* 3. Backfill — today's state, expressed in the new shape                    */
/*                                                                            */
/* Every existing profile that belongs to a school becomes a membership        */
/* holding exactly the role it already had, so nobody's access changes on the  */
/* deploy. Operators (`super_admin`, school_id null) are deliberately excluded: */
/* they belong to no school and sign in through MASTER.                        */
/* -------------------------------------------------------------------------- */

insert into public.school_members (user_id, school_id, coarse_role, is_active)
select p.id,
       p.school_id,
       case when p.role = 'admin' then 'admin' else 'staff' end,
       coalesce(p.is_active, true)
from public.profiles p
where p.school_id is not null
  and p.role <> 'super_admin'
on conflict (user_id, school_id) do nothing;

insert into public.school_member_roles (member_id, role_id)
select m.id, p.role_id
from public.school_members m
join public.profiles p
  on p.id = m.user_id and p.school_id = m.school_id
join public.roles r
  on r.id = p.role_id and r.school_id = m.school_id   -- skip stale cross-school pointers
where p.role_id is not null
on conflict do nothing;

/* -------------------------------------------------------------------------- */
/* 4. Permission resolution — union the roles of the ACTIVE membership        */
/*                                                                            */
/* Additive by construction: branch one is the previous body verbatim, so no   */
/* grant that worked yesterday stops working. Branch two adds the roles held   */
/* through the membership matching `profiles.school_id`.                       */
/*                                                                            */
/* The legacy branch gains `r.school_id = p.school_id`, which it never had.    */
/* It could not matter before — school_id and role_id were written together    */
/* and never diverged. Now that sign-in re-points both on every school switch, */
/* a half-applied write would leave the old school's role against the new      */
/* school's rows, and this is the line that refuses it.                        */
/* -------------------------------------------------------------------------- */

create or replace function public.can_access(p_page_key text, p_need_edit boolean default false)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when public.is_school_admin() then true
    else
      exists (
        select 1
        from public.role_permissions rp
        join public.profiles p on p.role_id = rp.role_id
        join public.roles    r on r.id = rp.role_id and r.school_id = p.school_id
        where p.id = auth.uid()
          and rp.page_key = p_page_key
          and rp.can_view
          and (not p_need_edit or rp.can_edit)
      )
      or exists (
        select 1
        from public.profiles p
        join public.school_members m
          on m.user_id = p.id and m.school_id = p.school_id and m.is_active
        join public.school_member_roles mr on mr.member_id = m.id
        join public.roles r  on r.id = mr.role_id and r.school_id = m.school_id
        join public.role_permissions rp on rp.role_id = mr.role_id
        where p.id = auth.uid()
          and rp.page_key = p_page_key
          and rp.can_view
          and (not p_need_edit or rp.can_edit)
      )
  end
$$;

/* -------------------------------------------------------------------------- */
/* 5. Which schools may this person enter?                                    */
/*                                                                            */
/* Sign-in asks this BEFORE a session exists for the school being entered, so  */
/* it takes the user id rather than reading `auth.uid()`, and is security      */
/* definer to see past the caller's current tenant.                            */
/* -------------------------------------------------------------------------- */

create or replace function public.memberships_for(p_user uuid)
returns table (school_id uuid, school_code text, school_name text, coarse_role text, role_ids uuid[])
language sql
stable
security definer
set search_path to 'public'
as $$
  select m.school_id,
         s.code,
         s.name,
         m.coarse_role,
         coalesce(array_agg(mr.role_id) filter (where mr.role_id is not null), '{}')
  from public.school_members m
  join public.schools s on s.id = m.school_id
  left join public.school_member_roles mr on mr.member_id = m.id
  where m.user_id = p_user and m.is_active
  group by m.school_id, s.code, s.name, m.coarse_role
$$;

revoke all on function public.memberships_for(uuid) from anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Activate a membership — the school switch, done atomically              */
/*                                                                            */
/* school_id, role and role_id move together or not at all. A half-written     */
/* switch is the cross-tenant bug this whole migration has to avoid, so it is  */
/* one statement rather than three from application code.                      */
/*                                                                            */
/* `role_id` keeps pointing at ONE role because the column is a single FK that */
/* legacy reads still use; when a membership holds several, the alphabetically */
/* first is chosen for that pointer while `can_access()` honours all of them.  */
/* -------------------------------------------------------------------------- */

create or replace function public.activate_membership(p_user uuid, p_school uuid)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member  public.school_members%rowtype;
  v_role_id uuid;
begin
  select * into v_member
    from public.school_members
   where user_id = p_user and school_id = p_school and is_active;

  if not found then
    return false;
  end if;

  select mr.role_id into v_role_id
    from public.school_member_roles mr
    join public.roles r on r.id = mr.role_id
   where mr.member_id = v_member.id
   order by r.name
   limit 1;

  update public.profiles
     set school_id          = p_school,
         role               = v_member.coarse_role,
         role_id            = v_role_id,
         permission_version = coalesce(permission_version, 0) + 1
   where id = p_user;

  return true;
end $$;

revoke all on function public.activate_membership(uuid, uuid) from anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 7. RLS                                                                     */
/*                                                                            */
/* Deliberately NOT `apply_tenant_rls`. That helper scopes every row to        */
/* `current_school_id()`, and the one read this table exists to serve — "which */
/* other schools may I enter?" — is by definition asked from outside those     */
/* schools. Self-reads therefore cross the tenant line on purpose, and are     */
/* narrowed to `user_id = auth.uid()` instead.                                 */
/* -------------------------------------------------------------------------- */

alter table public.school_members      enable row level security;
alter table public.school_member_roles enable row level security;

drop policy if exists school_members_self_select on public.school_members;
create policy school_members_self_select on public.school_members
  for select to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists school_members_admin_select on public.school_members;
create policy school_members_admin_select on public.school_members
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('accounts', false)));

drop policy if exists school_members_admin_write on public.school_members;
create policy school_members_admin_write on public.school_members
  for all to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('accounts', true)))
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('accounts', true)));

drop policy if exists school_member_roles_self_select on public.school_member_roles;
create policy school_member_roles_self_select on public.school_member_roles
  for select to authenticated
  using (exists (select 1 from public.school_members m
                  where m.id = member_id and m.user_id = (select auth.uid())));

drop policy if exists school_member_roles_admin_write on public.school_member_roles;
create policy school_member_roles_admin_write on public.school_member_roles
  for all to authenticated
  using (exists (select 1 from public.school_members m
                  where m.id = member_id
                    and m.school_id = (select public.current_school_id())
                    and (select public.can_access('accounts', true))))
  with check (exists (select 1 from public.school_members m
                       where m.id = member_id
                         and m.school_id = (select public.current_school_id())
                         and (select public.can_access('accounts', true))));

/* -------------------------------------------------------------------------- */
/* 8. Scope map — so the RLS generator does not re-scope these tables later    */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('school_members', 'iam.users',
   'Hand-written RLS: self-reads cross the tenant line on purpose so a person can see which schools they may enter.', false),
  ('school_member_roles', 'iam.users',
   'Hand-written RLS: scoped through school_members rather than a school_id column of its own.', false)
on conflict (table_name) do nothing;
