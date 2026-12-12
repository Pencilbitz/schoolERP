-- =============================================================================
-- 0495 — a removed role is really removed, and a teacher keeps the one they have
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- Since 0195 a person's role has lived in TWO places:
--
--   profiles.role_id          one role, what `/settings/users` displays
--   school_member_roles       many roles, what `my_active_roles()` ENFORCES
--
-- 0196 and 0197 kept them together with a trigger, and that held for as long as
-- every writer went through `profiles`. Two holes had opened by 0494, and they
-- compound.
--
-- ── 1. A teacher never got a role at all ───────────────────────────────────
-- `profile_membership_sync()` admits ('admin', 'staff', 'parent'). `'teacher'`
-- is not among them, though it is a first-class `UserRole` and 0296, 0297 and
-- 0388 all already spell the staff pair `in ('staff', 'teacher')`. A profile
-- carrying `role = 'teacher'` therefore never grew a `school_member_roles` row,
-- held zero grants, and was refused every screen it was created to work on.
--
-- Then it got worse. `activate_membership` reads the role out of the enforced
-- table and writes what it finds onto `profiles.role_id` — NULL included — so
-- the first sign-in destroyed the last remaining record of what the person had
-- been given. Ten of the eleven such profiles in this database had already lost
-- it by the time this was found; the eleventh had simply not signed in yet.
--
-- ── 2. Removing a role did nothing, then undid itself ──────────────────────
-- `assignUserRole` wrote `profiles.role_id` alone. The trigger catches an
-- ASSIGNMENT — it inserts the matching membership row — but a removal is
-- `role_id = null` and its insert is guarded on `new.role_id is not null`.
-- Nothing in the application or the database had ever DELETED a
-- `school_member_roles` row.
--
-- So taking a role away changed the label on the screen to "No role (no
-- access)" and left every grant in place. Reproduced on 2026-09-22 against the
-- TEST tenant through the real UI: an accountant given Teacher, then set back
-- to "No role", still rendered /attendance, /students and /exams. And because
-- `activate_membership` copies the enforced role back onto the profile, the
-- next sign-in restored the role the administrator had just removed, in front
-- of them.
--
-- That half is fixed in the action, which now rewrites both tables — it is the
-- only writer, and RLS already scopes the table, so there is nothing for the
-- database to add. What the database DOES have to stop doing is erasing a role
-- nobody asked it to erase, which is the rest of this migration.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A teacher is staff                                                      */
/*                                                                            */
/* The body 0197 left, with one more role admitted.                           */
/* -------------------------------------------------------------------------- */

create or replace function public.profile_membership_sync()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member uuid;
begin
  -- Students remain out: their school is fixed by the `students` row itself.
  if new.school_id is null
     or coalesce(new.role, '') not in ('admin', 'staff', 'teacher', 'parent') then
    return new;
  end if;

  /*
   * `coarse_role` still may not say 'teacher' — 0197's CHECK admits
   * ('admin', 'staff', 'parent'), and widening it would change what
   * `landingFor()` routes on for every existing session. A teacher IS staff as
   * far as the membership is concerned, so the coarse role is folded here and
   * the fine-grained answer stays where it belongs, in `school_member_roles`.
   */
  insert into public.school_members (user_id, school_id, coarse_role)
  values (new.id, new.school_id,
          case when new.role = 'teacher' then 'staff' else new.role end)
  on conflict (user_id, school_id)
    do update set coarse_role = excluded.coarse_role
  returning id into v_member;

  -- Only a role OF THIS SCHOOL, for the reason 0196 sets out at length: a
  -- cross-school pointer would abort the write that carried it, sign-in included.
  if new.role_id is not null
     and exists (select 1 from public.roles r
                  where r.id = new.role_id and r.school_id = new.school_id) then
    insert into public.school_member_roles (member_id, role_id)
    values (v_member, new.role_id)
    on conflict do nothing;
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* 2. The door adopts a role rather than erasing it                           */
/*                                                                            */
/* 0343's body, with the NULL case given somewhere to look before it gives up. */
/* -------------------------------------------------------------------------- */

create or replace function public.activate_membership(
  p_user    uuid,
  p_school  uuid,
  p_session uuid default null
)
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

  /*
   * Nothing enforced, but the profile still names a role of this school.
   *
   * That is an account 0196/0197 never synced — before this migration a
   * `role = 'teacher'` profile was exactly this — and the old body answered by
   * writing NULL over the pointer, throwing away the last evidence of what the
   * person had been granted. Adopt it instead, and write the row that should
   * have existed all along, so the account is repaired rather than repeatedly
   * re-broken.
   *
   * A role taken away ON PURPOSE cannot come back this way: `assignUserRole`
   * clears `profiles.role_id` in the same save that empties
   * `school_member_roles`, so there is nothing here to adopt.
   */
  if v_role_id is null then
    select p.role_id into v_role_id
      from public.profiles p
      join public.roles r on r.id = p.role_id and r.school_id = p_school
     where p.id = p_user;

    if v_role_id is not null then
      insert into public.school_member_roles (member_id, role_id)
      values (v_member.id, v_role_id)
      on conflict do nothing;
    end if;
  end if;

  update public.profiles
     set school_id          = p_school,
         role               = v_member.coarse_role,
         role_id            = v_role_id,
         permission_version = coalesce(permission_version, 0) + 1
   where id = p_user;

  /*
    Only for a session that actually exists. A `p_session` naming a session
    GoTrue has already retired would be refused by the foreign key and take the
    whole sign-in down with it, so it is checked rather than caught.
  */
  if p_session is not null
     and exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = p_user)
  then
    insert into public.session_identity (session_id, user_id, school_id, role, role_id)
    values (p_session, p_user, p_school, v_member.coarse_role, v_role_id)
    on conflict (session_id) do update
      set school_id  = excluded.school_id,
          role       = excluded.role,
          role_id    = excluded.role_id,
          entered_at = now();
  end if;

  return true;
end $$;

revoke all on function public.activate_membership(uuid, uuid, uuid) from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Repair the accounts already broken                                      */
/*                                                                            */
/* The adopt above heals an account when its owner next signs in; this is the  */
/* same repair applied to everybody who can be helped right now, rather than   */
/* waiting for each of them to try. An account whose `profiles.role_id` was    */
/* ALREADY overwritten with NULL has nothing left to recover from and needs an */
/* administrator — `/settings/users` reports it as "No role (no access)",      */
/* which is now the truth rather than a display bug.                          */
/* -------------------------------------------------------------------------- */

insert into public.school_member_roles (member_id, role_id)
select m.id, p.role_id
from public.school_members m
join public.profiles p on p.id = m.user_id and p.school_id = m.school_id
join public.roles r on r.id = p.role_id and r.school_id = m.school_id
where m.is_active
  and p.role_id is not null
  and not exists (
    select 1 from public.school_member_roles mr where mr.member_id = m.id
  )
on conflict do nothing;

/* -------------------------------------------------------------------------- */
/* 4. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_user   uuid;
  v_member uuid;
  v_role   uuid;
  v_count  integer;
begin
  /* A throwaway school, torn down at the end — 0264's rule: a verification
     block may not leave a row behind, and may not plain-delete a school. */
  insert into public.schools (name, code)
  values ('Zz Role Removal (throwaway)', 'ZZROLE')
  returning id into v_school;

  insert into public.roles (school_id, name)
  values (v_school, 'Zz Role A') returning id into v_role;

  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated',
          'authenticated', 'zzrole@zzrole.local', '', now(), now(), now())
  returning id into v_user;

  /*
   * A TEACHER profile must grow a membership and carry its role.
   *
   * The profile already exists by this line: `on_auth_user_created` (0001)
   * mirrors every new auth user into `public.profiles`, with role 'admin' and
   * no school. So this is an UPDATE, and inserting here raises
   * `profiles_pkey` — which is what the first attempt to apply this migration
   * did. It is the better write to test anyway: the trigger under test fires
   * `after insert or update of school_id, role, role_id`, and an account being
   * GIVEN a school and a role is the path a real staff account takes.
   */
  update public.profiles
     set school_id = v_school,
         role      = 'teacher',
         role_id   = v_role,
         full_name = 'Zz Teacher'
   where id = v_user;

  select id into v_member from public.school_members
   where user_id = v_user and school_id = v_school;

  if v_member is null then
    raise exception '0495: a teacher profile did not grow a membership';
  end if;

  select count(*) into v_count from public.school_member_roles where member_id = v_member;
  if v_count <> 1 then
    raise exception '0495: a teacher carried % enforced roles, expected 1', v_count;
  end if;

  /* Entering the door must not erase it. */
  perform public.activate_membership(v_user, v_school, null);

  select count(*) into v_count from public.school_member_roles where member_id = v_member;
  if v_count <> 1 then
    raise exception '0495: the door erased the role (% left)', v_count;
  end if;
  if (select role_id from public.profiles where id = v_user) is null then
    raise exception '0495: the door wrote NULL over profiles.role_id';
  end if;

  /* And a role removed the way the action removes it — both places at once —
     must stay removed, including across the next door. */
  delete from public.school_member_roles where member_id = v_member;
  update public.profiles set role_id = null where id = v_user;

  perform public.activate_membership(v_user, v_school, null);

  select count(*) into v_count from public.school_member_roles where member_id = v_member;
  if v_count <> 0 then
    raise exception '0495: the door resurrected a role that was removed on purpose';
  end if;
  if (select role_id from public.profiles where id = v_user) is not null then
    raise exception '0495: a removed role came back onto the profile';
  end if;

  perform public.purge_school(v_school);
  delete from auth.users where id = v_user;

  raise notice '0495 OK: a teacher keeps their role, and the door no longer erases one';
end;
$$;
