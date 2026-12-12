-- =============================================================================
-- 0158 — BROADCAST LISTS: a one-way announcement channel, admin-created,
-- targeted at a class/section and/or department scope (plus optional
-- individually-added people).
--
-- Deliberately NOT a new group_kind — `is_broadcast` is a flag on an
-- ordinary group_kind='custom' conversation, forced to send_policy=
-- 'admins_only'. Every existing custom-group RPC (add_group_member,
-- remove_group_member, set_group_admin) already only operates on
-- group_kind='custom' rows (0125), so a broadcast list gets manual
-- post-creation membership editing for free, with zero changes to those
-- three functions.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. conversations.is_broadcast
-- -----------------------------------------------------------------------------
alter table public.conversations add column if not exists is_broadcast boolean not null default false;

alter table public.conversations drop constraint if exists conversations_broadcast_admins_only;
alter table public.conversations
  add constraint conversations_broadcast_admins_only
  check (not is_broadcast or send_policy = 'admins_only');


-- -----------------------------------------------------------------------------
-- 2. create_group_conversation — create or replace, 0125's pairwise-checked
--    body verbatim plus one new trailing optional param. Postgres allows
--    appending a default-valued parameter via CREATE OR REPLACE without
--    breaking existing 3-arg call sites (createGroupConversation still
--    calls it with exactly name/description/memberIds).
-- -----------------------------------------------------------------------------
create or replace function public.create_group_conversation(
  p_name text,
  p_description text,
  p_member_ids uuid[],
  p_is_broadcast boolean default false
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

  insert into public.conversations (school_id, kind, name, description, group_kind, created_by, is_broadcast, send_policy)
  values (
    v_school, 'group', btrim(p_name), nullif(btrim(coalesce(p_description, '')), ''), 'custom', v_uid,
    coalesce(p_is_broadcast, false),
    case when coalesce(p_is_broadcast, false) then 'admins_only' else 'everyone' end
  )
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

grant execute on function public.create_group_conversation(text, text, uuid[], boolean) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. update_group_conversation — create or replace, 0116's body verbatim
--    plus one guard. Without it, any admin of a broadcast list could flip
--    send_policy back to 'everyone' via the existing GroupInfoPanel switch,
--    hitting the raw CHECK violation from section 1 instead of a clear
--    error — this closes that gap.
-- -----------------------------------------------------------------------------
create or replace function public.update_group_conversation(
  p_conversation_id uuid,
  p_name text default null,
  p_description text default null,
  p_send_policy text default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_conv record;
begin
  select * into v_conv from public.conversations where id = p_conversation_id and kind = 'group';
  if not found then
    raise exception 'Group not found';
  end if;
  if v_conv.group_kind <> 'custom' then
    raise exception 'This group''s details are managed automatically';
  end if;
  if not exists (
    select 1 from public.conversation_participants cp
    where cp.conversation_id = p_conversation_id and cp.profile_id = v_uid and cp.role = 'admin'
  ) then
    raise exception 'Only a group admin can edit this group';
  end if;
  if p_send_policy is not null and p_send_policy not in ('everyone', 'admins_only') then
    raise exception 'Invalid send policy';
  end if;
  if v_conv.is_broadcast and p_send_policy = 'everyone' then
    raise exception 'A broadcast list always stays admins-only';
  end if;

  update public.conversations
     set name = coalesce(nullif(btrim(p_name), ''), name),
         description = case when p_description is not null then nullif(btrim(p_description), '') else description end,
         send_policy = coalesce(p_send_policy, send_policy)
   where id = p_conversation_id;
end $$;


-- -----------------------------------------------------------------------------
-- 4. chat_broadcast_candidates — resolves a section/department scope to
--    profile ids, same eligibility rule as sync_section_chat_group/
--    sync_department_chat_group (0121/0155): active status, profile_id not
--    null. Security definer because a communication_chat admin resolving a
--    broadcast audience does not necessarily hold the separate `students`/
--    `staff` page grant those tables are otherwise gated by.
-- -----------------------------------------------------------------------------
create or replace function public.chat_broadcast_candidates(p_section_ids uuid[], p_department_ids uuid[])
returns table (profile_id uuid, full_name text, role text)
language plpgsql security definer set search_path = public as $$
begin
  if not public.can_do('communication_chat', 'edit') then
    raise exception 'Not authorised';
  end if;

  return query
    select distinct p.id, p.full_name, p.role
      from public.profiles p
     where (
       p.id in (
         select s.profile_id from public.students s
          where s.section_id = any(coalesce(p_section_ids, '{}'::uuid[]))
            and s.profile_id is not null and s.status = 'active'
       )
       or p.id in (
         select st.profile_id from public.staff st
          where st.department_id = any(coalesce(p_department_ids, '{}'::uuid[]))
            and st.profile_id is not null and st.status = 'active'
       )
     );
end $$;

grant execute on function public.chat_broadcast_candidates(uuid[], uuid[]) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. Self-verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school_id uuid;
  v_test_id   uuid;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'conversations' and column_name = 'is_broadcast'
  ) then
    raise exception '0158: conversations.is_broadcast was not added';
  end if;
  if not exists (select 1 from pg_constraint where conname = 'conversations_broadcast_admins_only') then
    raise exception '0158: conversations_broadcast_admins_only was not added';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_broadcast_candidates') then
    raise exception '0158: chat_broadcast_candidates was not created';
  end if;
  if not exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'create_group_conversation'
       and pg_get_function_identity_arguments(p.oid) = 'p_name text, p_description text, p_member_ids uuid[], p_is_broadcast boolean'
  ) then
    raise exception '0158: create_group_conversation was not extended with p_is_broadcast';
  end if;

  -- Proves the CHECK constraint is live, not just declared.
  select id into v_school_id from public.schools limit 1;
  if v_school_id is not null then
    begin
      insert into public.conversations (school_id, kind, name, group_kind, is_broadcast, send_policy)
      values (v_school_id, 'group', '0158 self-check — safe to delete', 'custom', true, 'everyone')
      returning id into v_test_id;
      raise exception '0158: conversations_broadcast_admins_only did not reject is_broadcast with send_policy=everyone';
    exception when check_violation then
      null; -- expected
    end;
  end if;
end $$;

notify pgrst, 'reload schema';
