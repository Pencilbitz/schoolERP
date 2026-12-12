-- =============================================================================
-- 0125 — CHAT PERMISSION MATRIX: server-side who-may-chat-whom, by role.
--
-- Until now, the only rule governing who may start a conversation has been a
-- single existence check inside find_or_create_conversation (0116): "at least
-- one of the two participants must be staff-capable." That is a binary
-- staff/not-staff gate, not a policy — any staff member can already DM any
-- other staff member or any parent, unrestricted, and there is no way to say
-- e.g. "the Accountant role may not message parents directly."
--
-- This migration replaces that single check with an admin-configurable
-- matrix of which role-pairs may interact, following the same deny-by-default,
-- sparse-allow-list shape role_permissions already uses ("any grant row = has
-- it, absence = denied" — see saveRolePermissions in src/features/access).
--
-- Known, accepted limitation: a parent and their child share one portal login
-- (profiles.role = 'parent' always — 'student' is declared in the enum but
-- never actually issued, see src/features/students/portal-actions.ts). There
-- is no session-level way to tell "the guardian is typing" from "the student
-- is typing" for the same account, so the matrix has exactly one portal-side
-- subject, 'parent', covering both. No schema change here can fix that — it
-- is an identity-layer gap, not a permissions one.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. chat_permission_matrix — a subject key is one of:
--      * a roles.id::text            — a real, school-defined staff role
--      * 'unassigned'                — a staff/teacher profile with no role_id
--        (role_id is nullable; this is a real, reachable state, not a theoretical one)
--      * 'parent'                    — every portal profile
--    Row existence = allowed. Ordering is canonicalised (subject_a <= subject_b,
--    same idea as conversations.dm_key in 0116) so there is exactly one row per
--    unordered pair; enforced by an explicit CHECK rather than convention alone,
--    since three different writers (this backfill, and the admin save action)
--    must all agree on it.
-- -----------------------------------------------------------------------------
create table if not exists public.chat_permission_matrix (
  school_id  uuid not null references public.schools(id) on delete cascade,
  subject_a  text not null,
  subject_b  text not null,
  created_at timestamptz not null default now(),
  primary key (school_id, subject_a, subject_b),
  check (subject_a <= subject_b)
);

create index if not exists idx_chat_permission_matrix_school on public.chat_permission_matrix (school_id);

alter table public.chat_permission_matrix enable row level security;
alter table public.chat_permission_matrix force row level security;

-- Any signed-in tenant member may read the matrix (same openness as `roles`/
-- `role_permissions` themselves — the admin settings *page* is what's gated,
-- via requirePage('roles'), not the row data). Writes require edit on the
-- same 'roles' page, expressed here as ordinary row-level policies (unlike
-- chat's own group RPCs, a whole-matrix replace — delete mine, insert the
-- checked set — is a single-row-shaped operation per row, so it doesn't need
-- a bespoke RPC the way an arbitrary-length group member list did in 0116).
drop policy if exists chat_permission_matrix_select on public.chat_permission_matrix;
create policy chat_permission_matrix_select on public.chat_permission_matrix for select to authenticated
  using (school_id = (select public.current_school_id()));

drop policy if exists chat_permission_matrix_insert on public.chat_permission_matrix;
create policy chat_permission_matrix_insert on public.chat_permission_matrix for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and public.can_do('roles', 'edit')
  );

drop policy if exists chat_permission_matrix_delete on public.chat_permission_matrix;
create policy chat_permission_matrix_delete on public.chat_permission_matrix for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and public.can_do('roles', 'edit')
  );


-- -----------------------------------------------------------------------------
-- 2. chat_roles_may_interact — the single source of truth every call site
--    below shares. Deliberately NOT granted to authenticated: it is
--    security definer and reads profiles/roles across the tenant boundary by
--    id alone, so a direct grant would let any signed-in user probe arbitrary
--    profile-id pairs (including across schools) for a role-relationship
--    answer with no legitimate UI need. Every real caller below already
--    knows both profiles belong to its own school before reaching this.
-- -----------------------------------------------------------------------------
create or replace function public.chat_roles_may_interact(p_profile_a uuid, p_profile_b uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_a record;
  v_b record;
  v_key_a text;
  v_key_b text;
begin
  select role, role_id, school_id into v_a from public.profiles where id = p_profile_a;
  select role, role_id, school_id into v_b from public.profiles where id = p_profile_b;

  if v_a.role is null or v_b.role is null then
    return false;
  end if;

  -- Admins/super-admins must always stay reachable — same bypass precedent
  -- as isAdminRole()/is_school_admin() everywhere else in this app.
  if v_a.role in ('admin', 'super_admin') or v_b.role in ('admin', 'super_admin') then
    return true;
  end if;

  if v_a.school_id is distinct from v_b.school_id then
    return false;
  end if;

  v_key_a := case when v_a.role in ('staff', 'teacher') then coalesce(v_a.role_id::text, 'unassigned') else 'parent' end;
  v_key_b := case when v_b.role in ('staff', 'teacher') then coalesce(v_b.role_id::text, 'unassigned') else 'parent' end;

  return exists (
    select 1 from public.chat_permission_matrix m
     where m.school_id = v_a.school_id
       and m.subject_a = least(v_key_a, v_key_b)
       and m.subject_b = greatest(v_key_a, v_key_b)
  );
end $$;

-- Postgres grants EXECUTE on a new function to PUBLIC by default — the
-- absence of an explicit `grant ... to authenticated` above does NOT mean
-- this is actually unreachable from the client without this revoke.
revoke all on function public.chat_roles_may_interact(uuid, uuid) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- 3. Call sites. The matrix is only as strong as its weakest membership-
--    changing entry point, and messages_insert (0116) never re-checks
--    audience per message — so every RPC that can add someone to a room has
--    to be gated, not just conversation creation.
-- -----------------------------------------------------------------------------

-- 3a. find_or_create_conversation — replace the "at least one staff" check.
create or replace function public.find_or_create_conversation(p_other_profile_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_key    text;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if p_other_profile_id = v_uid then
    raise exception 'Cannot start a conversation with yourself';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = p_other_profile_id and p.school_id = v_school
  ) then
    raise exception 'That person is not part of this school';
  end if;

  if not public.chat_roles_may_interact(v_uid, p_other_profile_id) then
    raise exception 'Your school''s chat policy does not allow this conversation';
  end if;

  v_key := least(v_uid::text, p_other_profile_id::text) || ':' || greatest(v_uid::text, p_other_profile_id::text);

  select id into v_id from public.conversations where school_id = v_school and kind = 'dm' and dm_key = v_key;

  if v_id is null then
    begin
      insert into public.conversations (school_id, kind, dm_key, created_by)
      values (v_school, 'dm', v_key, v_uid)
      returning id into v_id;

      insert into public.conversation_participants (conversation_id, profile_id)
      values (v_id, v_uid), (v_id, p_other_profile_id);
    exception when unique_violation then
      select id into v_id from public.conversations where school_id = v_school and kind = 'dm' and dm_key = v_key;
    end;
  end if;

  insert into public.conversation_state (conversation_id, profile_id)
  values (v_id, v_uid)
  on conflict (conversation_id, profile_id) do nothing;

  return v_id;
end $$;

-- 3b. create_group_conversation — full pairwise compatibility across creator
--     + every invited member, not creator-outward only. A creator-outward
--     check is bypassable: two mutually-blocked invitees would still end up
--     in the same room together, free to message each other once it exists.
create or replace function public.create_group_conversation(
  p_name text,
  p_description text,
  p_member_ids uuid[]
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school   uuid := public.current_school_id();
  v_uid      uuid := auth.uid();
  v_id       uuid;
  v_member   uuid;
  v_all_ids  uuid[] := array_append(p_member_ids, auth.uid());
  i          int;
  j          int;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_uid and p.role in ('admin', 'staff', 'teacher')) then
    raise exception 'Only staff may create a group';
  end if;
  if coalesce(btrim(p_name), '') = '' then
    raise exception 'Give the group a name';
  end if;

  for i in 1 .. array_length(v_all_ids, 1) loop
    for j in i + 1 .. array_length(v_all_ids, 1) loop
      if not public.chat_roles_may_interact(v_all_ids[i], v_all_ids[j]) then
        raise exception 'Your school''s chat policy does not allow every pair of members in this group';
      end if;
    end loop;
  end loop;

  insert into public.conversations (school_id, kind, name, description, group_kind, created_by)
  values (v_school, 'group', btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), 'custom', v_uid)
  returning id into v_id;

  insert into public.conversation_participants (conversation_id, profile_id, role)
  values (v_id, v_uid, 'admin')
  on conflict do nothing;

  foreach v_member in array p_member_ids loop
    if v_member <> v_uid and exists (select 1 from public.profiles p where p.id = v_member and p.school_id = v_school) then
      insert into public.conversation_participants (conversation_id, profile_id)
      values (v_id, v_member)
      on conflict do nothing;
    end if;
  end loop;

  insert into public.conversation_state (conversation_id, profile_id)
  values (v_id, v_uid)
  on conflict do nothing;

  return v_id;
end $$;

-- 3c. add_group_member — previously had no audience check at all (only
--     "caller is admin" + "target is in this school"). Without this, the
--     matrix and even 3b's pairwise check are fully bypassable: add people
--     one at a time into an initially-empty or single-member group.
create or replace function public.add_group_member(p_conversation_id uuid, p_profile_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_conv record;
begin
  select * into v_conv from public.conversations where id = p_conversation_id and kind = 'group';
  if not found then
    raise exception 'Group not found';
  end if;
  if v_conv.group_kind <> 'custom' then
    raise exception 'This group''s membership is managed automatically';
  end if;
  if not exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id and cp.profile_id = v_uid and cp.role = 'admin'
  ) then
    raise exception 'Only a group admin can add members';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile_id and p.school_id = v_conv.school_id) then
    raise exception 'That person is not part of this school';
  end if;

  if exists (
    select 1 from public.conversation_participants cp
     where cp.conversation_id = p_conversation_id
       and not public.chat_roles_may_interact(p_profile_id, cp.profile_id)
  ) then
    raise exception 'Your school''s chat policy does not allow this person to join this group';
  end if;

  insert into public.conversation_participants (conversation_id, profile_id)
  values (p_conversation_id, p_profile_id)
  on conflict do nothing;
end $$;

-- set_group_admin / update_group_conversation are unchanged: neither alters
-- *who* is in the room (just roles-within-group and settings like
-- send_policy), so no new pairs are introduced and no matrix check applies.


-- -----------------------------------------------------------------------------
-- 4. chat_search_contacts — replaces the hand-rolled `onlyStaff` boolean in
--    src/features/chat/queries.ts's searchChatContacts with one server-side
--    source of truth. A portal caller's subject is always 'parent', and
--    ('parent','parent') is absent by default, so this reproduces "portal
--    can only reach staff" automatically, without a client-supplied flag —
--    while leaving room for a school to deliberately allow parent-parent
--    messaging later via the admin matrix.
-- -----------------------------------------------------------------------------
create or replace function public.chat_search_contacts(p_query text)
returns table (
  id uuid,
  full_name text,
  role text,
  avatar_url text,
  last_seen_at timestamptz
) language plpgsql security definer set search_path = public as $$
declare
  v_uid     uuid := auth.uid();
  v_school  uuid := public.current_school_id();
  v_trimmed text := btrim(coalesce(p_query, ''));
begin
  if v_school is null or length(v_trimmed) < 2 then
    return;
  end if;

  return query
    select p.id, p.full_name, p.role, p.avatar_url, p.last_seen_at
      from public.profiles p
     where p.school_id = v_school
       and p.id <> v_uid
       and p.is_active = true
       and p.full_name ilike '%' || v_trimmed || '%'
       and public.chat_roles_may_interact(v_uid, p.id)
     order by p.full_name
     limit 20;
end $$;

grant execute on function public.chat_search_contacts(text) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. Backfill — day-one parity for *existing* roles only, then deny-by-
--    default from here forward. Reproduces "at least one staff-capable
--    participant" exactly: every (role,role), (role,'unassigned') and
--    (role/'unassigned','parent') pair is seeded allowed; only
--    ('parent','parent') is left absent.
--
--    No trigger seeds a newly-created role's rows going forward — a brand
--    new role starts with zero matrix rows (fully closed), exactly matching
--    how createRole (src/features/access/actions.ts) already leaves a new
--    role with zero role_permissions rows until an admin explicitly grants
--    pages. Auto-opening a new role's chat reach would be the wrong failure
--    mode for a feature whose whole purpose is restricting who may talk to
--    whom.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   record;
  v_subjects text[];
  v_a        text;
  v_b        text;
  i          int;
  j          int;
begin
  for v_school in select id from public.schools loop
    select array_agg(id::text) into v_subjects from public.roles where school_id = v_school.id;
    v_subjects := coalesce(v_subjects, array[]::text[]) || array['unassigned', 'parent'];

    for i in 1 .. array_length(v_subjects, 1) loop
      for j in i .. array_length(v_subjects, 1) loop
        v_a := least(v_subjects[i], v_subjects[j]);
        v_b := greatest(v_subjects[i], v_subjects[j]);
        if not (v_a = 'parent' and v_b = 'parent') then
          insert into public.chat_permission_matrix (school_id, subject_a, subject_b)
          values (v_school.id, v_a, v_b)
          on conflict do nothing;
        end if;
      end loop;
    end loop;
  end loop;
end $$;


-- -----------------------------------------------------------------------------
-- 6. Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.chat_permission_matrix') is null then
    raise exception '0125: chat_permission_matrix was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_roles_may_interact') then
    raise exception '0125: chat_roles_may_interact was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_search_contacts') then
    raise exception '0125: chat_search_contacts was not created';
  end if;
  -- The one pairing the backfill must never produce, in any school.
  if exists (
    select 1 from public.chat_permission_matrix where subject_a = 'parent' and subject_b = 'parent'
  ) then
    raise exception '0125: backfill seeded a parent-parent row — that must stay denied by default';
  end if;
  -- Every school with at least one role must have picked up some backfilled
  -- rows (a school with roles and zero matrix rows would mean the backfill
  -- silently did nothing for it).
  if exists (
    select 1
      from public.roles r
     where not exists (select 1 from public.chat_permission_matrix m where m.school_id = r.school_id)
  ) then
    raise exception '0125: a school with roles has no backfilled matrix rows';
  end if;
  -- chat_roles_may_interact must not be directly callable by ordinary users.
  if exists (
    select 1
      from information_schema.routine_privileges
     where routine_name = 'chat_roles_may_interact'
       and grantee = 'authenticated'
  ) then
    raise exception '0125: chat_roles_may_interact must not be granted to authenticated';
  end if;
end $$;

notify pgrst, 'reload schema';
