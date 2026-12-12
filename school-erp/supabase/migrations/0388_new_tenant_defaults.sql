-- =============================================================================
-- 0388 — A new school can be created, and lands usable
--
-- Three faults, all found by creating a tenant from scratch through the UI and
-- then trying to run a school in it.
--
-- 1. `/setup` could not create a school AT ALL.
--
--    `trg_school_parent_role` fires `ensure_parent_role(new.id)` on insert,
--    which opens with `assert_tenant(p_school_id)` (0287). At that instant the
--    creator's profile is not yet bound to the school — `createSchool` binds it
--    on the NEXT statement — so `current_school_id()` is null, the guard raises
--    42501, and the whole insert rolls back. Self-serve onboarding was dead;
--    every tenant had to be inserted with the service-role key.
--
--    The guard is right for the RPC, which `authenticated` may call with any
--    school id it likes. It is wrong for the trigger, where the id is `new.id`
--    — a row Postgres is inserting this instant, which no caller chose and no
--    other tenant can name. So the body moves into an unguarded inner function
--    that the trigger calls, and the public RPC keeps the guard and delegates.
--
-- 2. A new tenant had no staff roles.
--
--    `seed_school_defaults` seeds `template_merge_fields` and nothing else,
--    though `createSchool` reads back an 'Administrator' role immediately after
--    and its comment says the trigger has already made one. It had not: the
--    founder's `profiles.role_id` was left null, and the staff form's Access
--    role list offered "No access" and "Parent" — the parent-portal role — so
--    no employee could be given a working login until somebody hand-built the
--    roles. The four staff roles every established tenant carries are seeded
--    here, matching their existing names, codes and descriptions exactly.
--
-- 3. A new tenant had no `chat_settings` row.
--
--    Every switch in that table defaults false, so with no row a parent could
--    not open a conversation with their own class teacher — and the portal
--    said nothing, it just redirected them back to the home screen. DEMO,
--    DEMO01, GREEN and OAK all carry a row (a backfill gave them one); schools
--    created after it did not. Seeded on create, and backfilled again for any
--    school that has been created since.
--
-- All three seeds are `on conflict do nothing`, so this is safe to re-run and
-- safe on a school that already has some of them.
-- =============================================================================

-- ── 1. The parent role, without the guard on the create path ────────────────

/**
 * The body of `ensure_parent_role`, with no tenant check.
 *
 * Private on purpose: revoked from `anon` and `authenticated` below, so the
 * only callers are the create trigger and the guarded public wrapper. Anything
 * reachable by a signed-in user goes through the wrapper and is checked there.
 */
create or replace function public.ensure_parent_role_unchecked(p_school_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f'],
    array['parent_forms',      't', 't', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, code, description, is_system, scope)
    values (p_school_id, 'Parent', 'parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    -- `school_id` is NOT NULL on this table and is carried explicitly, exactly
    -- as 0217's version of this loop does.
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values (p_school_id, v_role_id, v_page,
            v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

revoke all on function public.ensure_parent_role_unchecked(uuid) from public, anon, authenticated;

comment on function public.ensure_parent_role_unchecked(uuid) is
  'The parent role and its grants, with no tenant check. Private: only the '
  'school-create trigger and the guarded `ensure_parent_role` wrapper may call '
  'it. See 0388.';

/** The public RPC keeps the guard, and delegates the work. */
create or replace function public.ensure_parent_role(p_school_id uuid)
returns uuid
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform public.assert_tenant(p_school_id);
  return public.ensure_parent_role_unchecked(p_school_id);
end $$;

grant execute on function public.ensure_parent_role(uuid) to authenticated;

/**
 * The create trigger, calling the unguarded body.
 *
 * `new.id` is the row being inserted. It cannot be another tenant's school, so
 * there is nothing for `assert_tenant` to protect against here — and running it
 * refused every school creation, because the creator is bound to the school one
 * statement later.
 */
create or replace function public.on_school_created_parent_role()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform public.ensure_parent_role_unchecked(new.id);
  return new;
end $$;


-- ── 2 & 3. What a new school starts with ────────────────────────────────────

/**
 * The staff roles and the chat settings row a school needs on day one.
 *
 * Kept apart from `seed_school_defaults` so it can be called on its own for a
 * backfill, and so the merge-field seed — which is long, and rewritten by
 * several later migrations — does not have to be touched to add a role.
 *
 * Administrator is `is_system`, matching every existing tenant: it is the role
 * `createSchool` looks up by name the moment the school exists.
 */
create or replace function public.seed_school_starting_roles(p_school_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $$
begin
  insert into public.roles (school_id, name, code, description, is_system, scope)
  values
    (p_school_id, 'Administrator', 'administrator', 'Full access to every module',        true,  'staff'),
    (p_school_id, 'Teacher',       'teacher',       'Attendance and student records',     false, 'staff'),
    (p_school_id, 'Accountant',    'accountant',    'Fee collection and reports',         false, 'staff'),
    (p_school_id, 'Front Desk',    'front_desk',    'Admission enquiries and follow-ups', false, 'staff')
  on conflict (school_id, name) do nothing;

  /*
   * Chat settings, matching what every existing school was backfilled with.
   *
   * The columns default FALSE, so `insert (school_id) values (…)` would give a
   * new school a row of noes — stricter than every tenant already running, and
   * it would take parent-to-class-teacher chat away from them on day one. 0296
   * backfilled the schools that existed with all-true (the behaviour before
   * there were settings at all), and one school has since turned things off by
   * hand. A new school starts where the others started; the screen is there to
   * tighten it.
   */
  insert into public.chat_settings (
    school_id,
    staff_direct_messages,
    class_teacher_initiates, parent_initiates_class_teacher,
    subject_teacher_initiates, parent_initiates_subject_teacher
  )
  values (p_school_id, true, true, true, true, true)
  on conflict (school_id) do nothing;
end $$;

revoke all on function public.seed_school_starting_roles(uuid) from public, anon, authenticated;

comment on function public.seed_school_starting_roles(uuid) is
  'The four staff roles and the chat_settings row a new school starts with. '
  'Called from the create trigger; safe to re-run. See 0388.';

/** Fire it from the same trigger that seeds the merge fields. */
create or replace function public.on_school_created()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform public.seed_school_defaults(new.id);
  perform public.seed_school_starting_roles(new.id);
  return new;
end $$;


-- ── 4. One parent may not message another ───────────────────────────────────
--
-- `chat_settings_allow_conversation` decides every pair. Its switches cover
-- staff-to-staff and the teaching relationship in both directions; two people
-- who are NEITHER staff fall through to a bare `return true`.
--
-- That made the whole family directory browsable from a parent's own login: the
-- New conversation picker showed one father "Staff (9)" and "Parents (51)" —
-- fifty-one other families, by name, with a Parents tab to list only them — and
-- every one of them was selectable. No switch governs it, so a school could not
-- turn it off either.
--
-- A parent talks to the school. Two parents talking through the school's system
-- is a different product, and if it is ever wanted it needs a switch of its own
-- and a decision behind it. Student-to-student is deliberately NOT touched here:
-- classmates messaging each other is an existing behaviour of the student
-- portal, and quietly removing it is not this migration's business.

create or replace function public.chat_settings_allow_conversation(
  p_profile_a uuid,
  p_profile_b uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_a      record;
  v_b      record;
  v_set    public.chat_settings;
  v_staff  uuid;
  v_parent uuid;
begin
  select role, school_id into v_a from public.profiles where id = p_profile_a;
  select role, school_id into v_b from public.profiles where id = p_profile_b;
  if v_a.role is null or v_b.role is null then
    return false;
  end if;

  if v_a.role in ('admin', 'super_admin') or v_b.role in ('admin', 'super_admin') then
    return true;
  end if;
  if v_a.school_id is distinct from v_b.school_id then
    return false;
  end if;

  -- A parent and anybody who is not staff — another parent, or somebody else's
  -- child. Refused before the settings row is consulted, so a school with no
  -- row yet is not an open directory either.
  --
  -- Student-to-student is deliberately still allowed: classmates messaging each
  -- other is existing behaviour of the student portal, and removing it is not
  -- this migration's business.
  if (v_a.role = 'parent' and v_b.role in ('parent', 'student'))
     or (v_b.role = 'parent' and v_a.role in ('parent', 'student')) then
    return false;
  end if;

  select * into v_set from public.chat_settings where school_id = v_a.school_id;
  if not found then
    -- A school created after 0296's backfill, before anyone opened the screen.
    -- Errs the way the product did before there were settings. 0388 seeds the
    -- row on create, so this is now only a safety net.
    return true;
  end if;

  if v_a.role in ('staff', 'teacher') and v_b.role in ('staff', 'teacher') then
    return v_set.staff_direct_messages;
  end if;

  if v_a.role in ('staff', 'teacher') and v_b.role not in ('staff', 'teacher') then
    v_staff := p_profile_a; v_parent := p_profile_b;
  elsif v_b.role in ('staff', 'teacher') and v_a.role not in ('staff', 'teacher') then
    v_staff := p_profile_b; v_parent := p_profile_a;
  else
    return true;
  end if;

  if (v_set.class_teacher_initiates or v_set.parent_initiates_class_teacher)
     and public.chat_is_class_teacher_of_child(v_staff, v_parent, v_set.additional_class_teacher) then
    return true;
  end if;

  if (v_set.subject_teacher_initiates or v_set.parent_initiates_subject_teacher)
     and public.chat_is_subject_teacher_of_child(v_staff, v_parent, v_set.additional_subject_teacher) then
    return true;
  end if;

  -- Office, accounts, front desk — staff with no teaching relationship to this
  -- child. These settings are only about the teaching relationship, so they do
  -- not speak to this pair and it is allowed.
  if not exists (select 1 from public.staff sf where sf.profile_id = v_staff) then
    return true;
  end if;
  return not (
    public.chat_is_class_teacher_of_child(v_staff, v_parent, true)
    or public.chat_is_subject_teacher_of_child(v_staff, v_parent, true)
  );
end $$;


-- ── 5. The child's own class teacher, first in the directory ────────────────
--
-- `chat_directory` orders by name and stops at 60. On a school of any size that
-- is a slice of the alphabet: the picker showed one father nine staff — Anitha
-- through Meera — and then stopped, and the ONE person the portal tells him to
-- contact, his son's class teacher Suresh Kumar, was past the cut. He was
-- findable by typing his name, which is no help to somebody who does not know
-- it. (§4 above is most of the cure — fifty-one parents were eating the limit —
-- but the ordering is worth fixing on its own, for the school where the staff
-- list alone is longer than sixty.)

-- The parameter DEFAULTS are part of the existing signature — `create or
-- replace` cannot drop them, and the callers rely on them.
create or replace function public.chat_directory(
  p_query text default ''::text,
  p_group text default null::text
)
returns table (
  id uuid,
  full_name text,
  role text,
  avatar_url text,
  last_seen_at timestamptz,
  group_key text
)
language plpgsql
stable
security definer
set search_path to ''
as $$
declare
  v_uid     uuid := auth.uid();
  v_school  uuid := public.current_school_id();
  v_trimmed text := btrim(coalesce(p_query, ''));
  v_group   text := nullif(btrim(coalesce(p_group, '')), '');
begin
  if v_school is null then
    return;
  end if;

  return query
    select p.id,
           p.full_name,
           p.role,
           p.avatar_url,
           p.last_seen_at,
           case p.role
             when 'parent'  then 'parent'
             when 'student' then 'student'
             else 'staff'
           end
      from public.profiles p
     where p.school_id = v_school
       and p.id <> v_uid
       and p.is_active = true
       -- An empty query is a browse, not a refusal.
       and (v_trimmed = '' or p.full_name ilike '%' || v_trimmed || '%')
       and (
         v_group is null
         or v_group = 'all'
         or (v_group = 'parent'  and p.role = 'parent')
         or (v_group = 'student' and p.role = 'student')
         or (v_group = 'staff'   and p.role not in ('parent', 'student'))
       )
       and public.chat_roles_may_interact(v_uid, p.id)
     order by
       -- Nought for the caller's own child's class teacher, one for everybody
       -- else. False for a staff caller, who has no child here — so their list
       -- is ordered by name exactly as before.
       case when public.chat_is_class_teacher_of_child(p.id, v_uid, true) then 0 else 1 end,
       p.full_name
     limit 60;
end $$;


-- ── Backfill, for schools created after the earlier backfills ───────────────

do $$
declare
  r record;
begin
  for r in select id from public.schools loop
    perform public.seed_school_starting_roles(r.id);
    perform public.ensure_parent_role_unchecked(r.id);
  end loop;
end $$;

/**
 * And bind any founding admin left without a role_id.
 *
 * A school created while the Administrator role did not exist has an admin
 * whose `profiles.role_id` is null. They keep access through the legacy
 * `role = 'admin'` column, which bypasses the permission matrix — so nothing
 * was broken for them, but the matrix could not describe what they may do.
 */
update public.profiles p
   set role_id = r.id
  from public.roles r
 where r.school_id = p.school_id
   and r.name = 'Administrator'
   and p.role = 'admin'
   and p.role_id is null;


-- ── Self-check ──────────────────────────────────────────────────────────────
-- A school with no Administrator, or no chat_settings row, is the state this
-- migration exists to end. Fail loudly rather than leaving one behind.

do $$
declare
  v_missing_role int;
  v_missing_chat int;
begin
  select count(*) into v_missing_role
    from public.schools s
   where not exists (
     select 1 from public.roles r
      where r.school_id = s.id and r.name = 'Administrator');

  select count(*) into v_missing_chat
    from public.schools s
   where not exists (
     select 1 from public.chat_settings c where c.school_id = s.id);

  if v_missing_role > 0 or v_missing_chat > 0 then
    raise exception
      '0388 backfill incomplete: % school(s) without an Administrator role, % without chat settings',
      v_missing_role, v_missing_chat;
  end if;
end $$;
