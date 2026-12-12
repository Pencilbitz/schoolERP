-- =============================================================================
-- 0496 — removing a role is ONE statement, and 0495's proof actually proves it
--
-- Two defects in 0495, both found by review after it had already been applied.
--
-- ── 1. The adopt branch can resurrect a role being removed ─────────────────
-- 0495 wrote, at the head of its adopt branch, that a role taken away on
-- purpose could never come back "because `assignUserRole` clears
-- `profiles.role_id` in the same save that empties `school_member_roles`".
--
-- They are not one save. They are two PostgREST round trips, and the action
-- says so itself: "None of this is one transaction — a server action cannot
-- be." Between the DELETE landing and the UPDATE landing, the database sits in
-- exactly the state the adopt branch is looking for — `school_member_roles`
-- empty, `profiles.role_id` still naming a role of this school.
--
-- So: an administrator sets somebody to "No role". The DELETE lands. That
-- person — who has just been told to sign out and back in — enters the door.
-- `activate_membership` finds nothing enforced, adopts the pointer, and writes
-- the row back. The administrator's UPDATE then nulls `profiles.role_id`, and
-- nothing removes the row it re-inserted. `/settings/users` renders "No role
-- (no access)" off the nulled pointer while `my_active_roles()` keeps serving
-- every grant of the role that was supposed to be gone.
--
-- That is the exact defect 0495 exists to close, re-opened through a window it
-- created. Against 0343's body the same interleaving was harmless, because the
-- door wrote NULL over the pointer and the removal still converged.
--
-- The window cannot be closed by reordering two statements — whichever lands
-- first, the other state is reachable. It is closed by making the removal one
-- statement, which is what `set_member_role` is. The action calls this instead
-- of writing the two tables itself.
--
-- ── 2. 0495's verification block did not test half of what it changed ──────
-- The block has two scenarios, and neither reaches the adopt branch's INSERT:
--
--   scenario 1 gives the profile a `role_id`, so section 1's trigger writes the
--     enforced row and `activate_membership` finds it — the branch is skipped;
--   scenario 2 empties BOTH places, so the branch is entered but its SELECT
--     finds nothing and the INSERT arm never runs.
--
-- Demonstrated by replacing section 2 with 0343's unmodified body — the body
-- whose whole fault was erasing the role — and watching the block still report
-- `0495 OK`. Section 1 was genuinely proven (reverting IT raises). Section 2
-- shipped on an assertion that could not fail.
--
-- The missing case is a membership that has no enforced role while the profile
-- still points at one — which is precisely the state the adopt branch was
-- written for, and the state every unsynced teacher account was in.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. One statement that changes a person's role                              */
/*                                                                            */
/* `p_role_id => null` means "no role", and that is the case the split write   */
/* got wrong, so it is the case this is shaped around: the delete is           */
/* unconditional and the insert is what is optional.                          */
/* -------------------------------------------------------------------------- */

create or replace function public.set_member_role(
  p_profile uuid,
  p_role_id uuid default null
)
returns boolean
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_school uuid;
  v_member uuid;
begin
  select p.school_id into v_school
    from public.profiles p
   where p.id = p_profile;

  if v_school is null then
    raise exception 'That account does not belong to a school.' using errcode = '42704';
  end if;

  /*
   * The caller is re-checked here rather than trusted, which is the whole point
   * of 0287: a `security definer` that takes an id and believes whoever called
   * it is how one tenant reached another's rows. Same exemption as 0400's and
   * no wider — a service-role caller (a seed, the credential desk) is not
   * `authenticated` and passes through.
   */
  if coalesce((select auth.role()), '') = 'authenticated'
     and not (
       (select public.is_super_admin())
       or ((select public.current_school_id()) = v_school
           and (select public.can_do('roles', 'edit')))
     ) then
    raise exception 'You may not change the roles of this school.' using errcode = '42501';
  end if;

  if p_role_id is not null
     and not exists (select 1 from public.roles r
                      where r.id = p_role_id and r.school_id = v_school) then
    raise exception 'That role belongs to another school.' using errcode = '42501';
  end if;

  select m.id into v_member
    from public.school_members m
   where m.user_id = p_profile and m.school_id = v_school;

  if v_member is null then
    raise exception 'That account has no membership of this school.' using errcode = '42704';
  end if;

  /*
   * Out with all of them, then in with the chosen one. A membership may hold
   * several roles (0195), but this screen offers exactly one, so leaving the
   * others would mean the screen showed one answer and RLS applied another.
   *
   * Both writes are inside this function, so they are inside one transaction,
   * so there is no instant at which `school_member_roles` is empty while
   * `profiles.role_id` still names a role — which is the window the door's
   * adopt branch would otherwise walk into.
   */
  delete from public.school_member_roles where member_id = v_member;

  if p_role_id is not null then
    insert into public.school_member_roles (member_id, role_id)
    values (v_member, p_role_id);
  end if;

  update public.profiles
     set role_id            = p_role_id,
         permission_version = coalesce(permission_version, 0) + 1
   where id = p_profile;

  /*
   * And every session this person is holding right now, so a removal takes
   * effect in the browser they are sitting in front of rather than at their
   * next sign-in.
   */
  update public.session_identity
     set role_id = p_role_id
   where user_id = p_profile and school_id = v_school;

  return true;
end $$;

comment on function public.set_member_role(uuid, uuid) is
  'Sets the one role a membership holds, in school_member_roles AND profiles, '
  'in a single transaction so the door cannot adopt a role mid-removal. 0496.';

revoke all on function public.set_member_role(uuid, uuid) from public, anon;
grant execute on function public.set_member_role(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Prove it — including the case 0495 never reached                        */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_user   uuid;
  v_member uuid;
  v_roleA  uuid;
  v_roleB  uuid;
  v_count  integer;
begin
  insert into public.schools (name, code)
  values ('Zz Role Statement (throwaway)', 'ZZSTMT')
  returning id into v_school;

  insert into public.roles (school_id, name) values (v_school, 'Zz Role A') returning id into v_roleA;
  insert into public.roles (school_id, name) values (v_school, 'Zz Role B') returning id into v_roleB;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated',
          'authenticated', 'zzstmt@zzstmt.local', '', now(), now(), now())
  returning id into v_user;

  -- `on_auth_user_created` has already written the profile; this is an update.
  update public.profiles
     set school_id = v_school, role = 'teacher', role_id = v_roleA, full_name = 'Zz Teacher'
   where id = v_user;

  select id into v_member from public.school_members
   where user_id = v_user and school_id = v_school;

  /* ---- The case 0495 could not fail: the door must ADOPT an orphaned role.
         Enforced table emptied, profile pointer left standing — exactly the
         state an unsynced account was in. Reverting section 2 of 0495 makes
         THIS raise, which is what makes it a test. ---- */
  delete from public.school_member_roles where member_id = v_member;

  perform public.activate_membership(v_user, v_school, null);

  select count(*) into v_count from public.school_member_roles
   where member_id = v_member and role_id = v_roleA;
  if v_count <> 1 then
    raise exception '0496: the door did not adopt an orphaned role (% enforced)', v_count;
  end if;
  if (select role_id from public.profiles where id = v_user) is distinct from v_roleA then
    raise exception '0496: the door did not keep the adopted role on the profile';
  end if;

  /* ---- Switching roles leaves exactly the new one enforced. ---- */
  perform public.set_member_role(v_user, v_roleB);

  select count(*) into v_count from public.school_member_roles where member_id = v_member;
  if v_count <> 1 then
    raise exception '0496: % roles enforced after a switch, expected 1', v_count;
  end if;
  if not exists (select 1 from public.school_member_roles
                  where member_id = v_member and role_id = v_roleB) then
    raise exception '0496: the new role was not the one enforced';
  end if;

  /* ---- Removal empties BOTH places in one statement, so the door has
         nothing to adopt even if it runs immediately afterwards. ---- */
  perform public.set_member_role(v_user, null);

  select count(*) into v_count from public.school_member_roles where member_id = v_member;
  if v_count <> 0 then
    raise exception '0496: a removed role is still enforced (% rows)', v_count;
  end if;
  if (select role_id from public.profiles where id = v_user) is not null then
    raise exception '0496: a removed role is still shown on the profile';
  end if;

  perform public.activate_membership(v_user, v_school, null);

  select count(*) into v_count from public.school_member_roles where member_id = v_member;
  if v_count <> 0 then
    raise exception '0496: the door resurrected a role removed on purpose';
  end if;

  /* ---- A role of another school is refused rather than stored. ---- */
  begin
    perform public.set_member_role(
      v_user,
      (select id from public.roles where school_id <> v_school limit 1));
    raise exception '0496: a foreign role was accepted';
  exception
    when insufficient_privilege then null;
  end;

  perform public.purge_school(v_school);
  delete from auth.users where id = v_user;

  raise notice '0496 OK: the door adopts, a removal is one statement, and it stays removed';
end;
$$;
