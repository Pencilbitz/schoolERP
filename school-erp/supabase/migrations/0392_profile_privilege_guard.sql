-- =============================================================================
-- 0392 — A user may not promote themselves
--
-- ── The hole ───────────────────────────────────────────────────────────────
-- `profiles_update` reads:
--
--   USING ( id = auth.uid()
--           OR (school_id = current_school_id() AND is_school_admin())
--           OR is_super_admin() )
--
-- with no WITH CHECK and no column restriction. The first branch is there so a
-- person can edit their own profile — their name, their avatar, `last_seen_at`.
-- But "their own row" includes `role`, `role_id` and `school_id`, and RLS has no
-- opinion about which columns an UPDATE touches.
--
-- So any signed-in account could do this, in one PostgREST call:
--
--   update profiles set role = 'admin' where id = auth.uid();
--
-- Found by a security probe during end-to-end testing: a PARENT of one school
-- set their own role to `admin` and it persisted. Worse, a brand-new account —
-- whose `school_id` is still null — could bind itself to ANY existing school
-- and hand itself the administrator role in the same statement:
--
--   update profiles set school_id = '<another school>', role = 'admin' …
--
-- and then read that school's students immediately. Verified end to end against
-- a live tenant, then reverted. That is total cross-tenant compromise reachable
-- from any credential the platform has ever issued — a parent, a student, a
-- teacher at the smallest school on the system.
--
-- ── The fix ────────────────────────────────────────────────────────────────
-- RLS cannot express "these columns are off limits", so the rule goes in a
-- BEFORE UPDATE trigger, which sees both OLD and NEW and can compare them.
--
-- Three parties are allowed through:
--
--   1. Anything that is not a signed-in tenant user — the service role, a
--      migration, psql. Same exemption `assert_tenant` makes, for the same
--      reason: none of them is the person being protected against.
--   2. A school administrator, acting on somebody in their OWN school. This is
--      how `/settings/access` assigns a role and how a parent login is enabled
--      or disabled. They still may not MOVE a profile to another school.
--   3. The first-run bind, through `create_school_for_current_user`, which
--      announces itself with a session flag. That is the one moment a person
--      legitimately gives themselves `role = 'admin'` — on a school that did
--      not exist a statement earlier.
--
-- Everybody else may still edit their own profile. They simply cannot change
-- what they are, who they answer to, or which school they are in.
-- =============================================================================

create or replace function public.guard_profile_privileges()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_privileged_changed boolean;
begin
  -- (1) Not a signed-in tenant user.
  if coalesce((select auth.role()), '') <> 'authenticated' then
    return new;
  end if;

  v_privileged_changed :=
       new.role      is distinct from old.role
    or new.role_id   is distinct from old.role_id
    or new.school_id is distinct from old.school_id
    or new.is_active is distinct from old.is_active;

  if not v_privileged_changed then
    return new;  -- an ordinary self-service edit: name, avatar, last_seen_at
  end if;

  -- (3) The sanctioned first-run bind. Narrow on purpose: it is only honoured
  -- while the profile has no school at all, so it cannot be replayed by a user
  -- who is already inside a tenant even if the flag were somehow set.
  if coalesce(current_setting('app.profile_bind', true), '') = 'on'
     and old.school_id is null then
    return new;
  end if;

  -- (2) A school administrator, acting inside their own school.
  if (select public.is_super_admin()) then
    return new;
  end if;

  if (select public.is_school_admin())
     and old.school_id is not distinct from (select public.current_school_id()) then
    -- An admin may set somebody's role and enable or disable them. Moving a
    -- profile to a different school is not an act this door performs, for
    -- anybody: it is how one tenant would reach into another.
    if new.school_id is distinct from old.school_id then
      raise exception 'A profile cannot be moved to another school.'
        using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'You may not change your own role, school or account status.'
    using errcode = '42501';
end $$;

comment on function public.guard_profile_privileges() is
  'Refuses self-promotion. `profiles_update` lets a person edit their own row, '
  'which included `role`, `role_id` and `school_id` — so any account could make '
  'itself an administrator of any school. See 0392.';

drop trigger if exists trg_profiles_privilege_guard on public.profiles;
create trigger trg_profiles_privilege_guard
  before update on public.profiles
  for each row
  execute function public.guard_profile_privileges();


-- ── The one sanctioned self-promotion ───────────────────────────────────────
-- `create_school_for_current_user` (0389) binds the founder to the school it
-- has just created. It now says so, so the guard above lets that one statement
-- through and refuses every imitation of it.

create or replace function public.create_school_for_current_user(
  p_name    text,
  p_code    text,
  p_board   text default null,
  p_address text default null,
  p_phone   text default null,
  p_email   text default null
)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_profile record;
  v_school  uuid;
  v_admin   uuid;
begin
  if v_uid is null then
    raise exception 'You must be signed in to create a school.' using errcode = '42501';
  end if;

  select id, school_id into v_profile from public.profiles where id = v_uid;
  if not found then
    raise exception 'This login has no profile yet.' using errcode = '42501';
  end if;

  if v_profile.school_id is not null then
    raise exception 'Your account is already linked to a school.' using errcode = '42501';
  end if;

  if btrim(coalesce(p_name, '')) = '' or btrim(coalesce(p_code, '')) = '' then
    raise exception 'A school needs a name and a code.' using errcode = '22023';
  end if;

  insert into public.schools (name, code, board, address, phone, email)
  values (btrim(p_name), btrim(p_code),
          nullif(btrim(coalesce(p_board, '')), ''),
          nullif(btrim(coalesce(p_address, '')), ''),
          nullif(btrim(coalesce(p_phone, '')), ''),
          nullif(btrim(coalesce(p_email, '')), ''))
  returning id into v_school;

  select id into v_admin
    from public.roles
   where school_id = v_school and name = 'Administrator';

  -- Announce the bind to `guard_profile_privileges`, for this statement only.
  -- `set local` dies with the transaction, so it cannot leak into another.
  perform set_config('app.profile_bind', 'on', true);

  update public.profiles
     set school_id = v_school,
         role      = 'admin',
         role_id   = v_admin
   where id = v_uid;

  perform set_config('app.profile_bind', 'off', true);

  return v_school;
end $$;

revoke all on function public.create_school_for_current_user(text, text, text, text, text, text) from public, anon;
grant execute on function public.create_school_for_current_user(text, text, text, text, text, text) to authenticated;


-- ── Self-check ──────────────────────────────────────────────────────────────
-- Prove the guard refuses the exact statement the probe used. Run as a real
-- signed-in parent, inside a transaction that is rolled back either way.

do $$
declare
  v_parent uuid;
  v_school uuid;
  v_blocked boolean := false;
begin
  select p.id, p.school_id into v_parent, v_school
    from public.profiles p
   where p.role = 'parent' and p.school_id is not null
   limit 1;

  if v_parent is null then
    raise notice '0392: no parent profile to test against — guard installed, self-check skipped';
    return;
  end if;

  begin
    perform set_config('request.jwt.claims',
      json_build_object('sub', v_parent::text, 'role', 'authenticated')::text, true);
    perform set_config('role', 'authenticated', true);
    update public.profiles set role = 'admin' where id = v_parent;
  exception when others then
    v_blocked := true;
  end;

  perform set_config('role', 'postgres', true);

  if not v_blocked then
    raise exception '0392 FAILED: a parent could still set their own role to admin';
  end if;
  raise notice '0392: self-promotion refused, as intended';
end $$;
