-- =============================================================================
-- 0116 — CHAT GROUPS: replace the fixed participant_a/participant_b pair with
-- a conversation_participants membership table, so a conversation can hold
-- two people (a DM) or many (a group) under the same `conversations` and
-- `messages` rows. Everything Phase 1 built — realtime, read receipts,
-- typing, presence, attachments — keeps working unchanged for DMs and gets
-- groups for free, because none of it actually depended on the two-column
-- shape once RLS is rewritten against the join table.
--
-- `find_or_create_conversation` (0111) loses the free "one row per unordered
-- pair" guarantee that `unique(school_id, participant_a, participant_b)`
-- gave it. `dm_key` (least/greatest of the two ids, populated only for
-- kind = 'dm') plus a partial unique index restores the same guarantee.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. conversation_participants
-- -----------------------------------------------------------------------------
create table if not exists public.conversation_participants (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  role            text not null default 'member' check (role in ('member', 'admin')),
  -- Rows the sync trigger owns (0117, migration adding it comes next) — no
  -- client-facing RPC may insert or delete one with is_synced = true.
  is_synced       boolean not null default false,
  joined_at       timestamptz not null default now(),
  primary key (conversation_id, profile_id)
);

create index if not exists idx_conversation_participants_profile
  on public.conversation_participants (profile_id);

-- Backfill from the two fixed columns before anything below touches them.
insert into public.conversation_participants (conversation_id, profile_id)
select id, participant_a from public.conversations
union
select id, participant_b from public.conversations
on conflict do nothing;


-- -----------------------------------------------------------------------------
-- 2. conversations — group columns, then retire the fixed pair.
-- -----------------------------------------------------------------------------
alter table public.conversations
  add column if not exists kind                text not null default 'dm' check (kind in ('dm', 'group')),
  add column if not exists name                 text,
  add column if not exists description          text,
  add column if not exists icon_url             text,
  add column if not exists group_kind           text check (group_kind in ('custom', 'class', 'department')),
  add column if not exists sync_section_id       uuid references public.sections(id) on delete cascade,
  add column if not exists sync_department_id    uuid references public.departments(id) on delete cascade,
  add column if not exists send_policy          text not null default 'everyone' check (send_policy in ('everyone', 'admins_only')),
  add column if not exists created_by           uuid references public.profiles(id) on delete set null,
  add column if not exists archived_at          timestamptz,
  add column if not exists dm_key               text;

-- While participant_a/b still exist: give every current (all-dm) row its key.
update public.conversations
   set dm_key = least(participant_a::text, participant_b::text) || ':' || greatest(participant_a::text, participant_b::text)
 where dm_key is null;

-- Cascade takes the old check/unique constraints and the two participant
-- indexes (0111) with it — nothing references these columns after this.
alter table public.conversations drop column if exists participant_a cascade;
alter table public.conversations drop column if exists participant_b cascade;

create unique index if not exists conversations_dm_key_unique
  on public.conversations (school_id, dm_key) where kind = 'dm';
create index if not exists idx_conversations_kind
  on public.conversations (school_id, kind);
create index if not exists idx_conversations_sync_section
  on public.conversations (sync_section_id) where sync_section_id is not null;
create index if not exists idx_conversations_sync_department
  on public.conversations (sync_department_id) where sync_department_id is not null;


-- -----------------------------------------------------------------------------
-- 3. RLS — conversation_participants itself: select-only. Every mutation
--    (create a DM/group, add/remove/promote a member) goes through a
--    security-definer RPC below; there is deliberately no insert/update/
--    delete policy at all, tighter than 0111's defence-in-depth insert
--    policy on `conversations` — a group's safeguarding rule (at least one
--    staff-capable member across an arbitrary-length list) cannot be
--    expressed as a single-row WITH CHECK the way a DM's could.
-- -----------------------------------------------------------------------------
alter table public.conversation_participants enable row level security;
alter table public.conversation_participants force row level security;

drop policy if exists conversation_participants_select on public.conversation_participants;
create policy conversation_participants_select on public.conversation_participants for select to authenticated
  using (
    exists (
      select 1 from public.conversation_participants me
      where me.conversation_id = conversation_participants.conversation_id
        and me.profile_id = auth.uid()
    )
  );


-- -----------------------------------------------------------------------------
-- 4. RLS — conversations, messages, conversation_state, message_attachments:
--    every policy that checked `auth.uid() in (participant_a, participant_b)`
--    now checks membership in conversation_participants instead.
-- -----------------------------------------------------------------------------
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = conversations.id and cp.profile_id = auth.uid()
    )
  );

-- No insert policy: see §3.
drop policy if exists conversations_insert on public.conversations;

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = messages.conversation_id and cp.profile_id = auth.uid()
    )
  );

-- The "who can send" setting (send_policy = 'admins_only') is enforced right
-- here rather than only in the app: a group whose policy is announcements-only
-- refuses a non-admin's insert at the database layer.
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and sender_id = auth.uid()
    and exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = messages.conversation_id and cp.profile_id = auth.uid()
    )
    and (
      (select c.send_policy from public.conversations c where c.id = messages.conversation_id) = 'everyone'
      or exists (
        select 1 from public.conversation_participants cp2
        where cp2.conversation_id = messages.conversation_id
          and cp2.profile_id = auth.uid()
          and cp2.role = 'admin'
      )
    )
  );

drop policy if exists conversation_state_insert on public.conversation_state;
create policy conversation_state_insert on public.conversation_state for insert to authenticated
  with check (
    profile_id = auth.uid()
    and exists (
      select 1 from public.conversation_participants cp
      where cp.conversation_id = conversation_state.conversation_id and cp.profile_id = auth.uid()
    )
  );

drop policy if exists message_attachments_select on public.message_attachments;
create policy message_attachments_select on public.message_attachments for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      join public.conversation_participants cp on cp.conversation_id = m.conversation_id
      where m.id = message_attachments.message_id and cp.profile_id = auth.uid()
    )
  );

drop policy if exists message_attachments_insert on public.message_attachments;
create policy message_attachments_insert on public.message_attachments for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      join public.conversation_participants cp on cp.conversation_id = m.conversation_id
      where m.id = message_attachments.message_id
        and m.sender_id = auth.uid()
        and cp.profile_id = auth.uid()
    )
  );


-- -----------------------------------------------------------------------------
-- 5. RLS — storage.objects (0113): same rewrite, joined through
--    conversation_participants instead of the retired columns.
-- -----------------------------------------------------------------------------
drop policy if exists chat_attachments_select on storage.objects;
create policy chat_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      join public.conversation_participants cp on cp.conversation_id = c.id
      where c.id::text = (storage.foldername(name))[2]
        and c.school_id::text = (storage.foldername(name))[1]
        and cp.profile_id = auth.uid()
    )
  );

drop policy if exists chat_attachments_insert on storage.objects;
create policy chat_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      join public.conversation_participants cp on cp.conversation_id = c.id
      where c.id::text = (storage.foldername(name))[2]
        and c.school_id::text = (storage.foldername(name))[1]
        and cp.profile_id = auth.uid()
    )
  );


-- -----------------------------------------------------------------------------
-- 6. find_or_create_conversation — rewritten for dm_key, with the race
--    window (two simultaneous callers both seeing "no existing row") closed
--    by catching the unique_violation the partial index raises rather than
--    relying on a plain ON CONFLICT the way 0111 could when the pair itself
--    was the natural key.
-- -----------------------------------------------------------------------------
create or replace function public.find_or_create_conversation(p_other_profile_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_key    text;
  v_id     uuid;
  v_ok     boolean;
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

  select exists (
    select 1 from public.profiles p
    where p.id in (v_uid, p_other_profile_id) and p.role in ('admin', 'staff', 'teacher')
  ) into v_ok;
  if not v_ok then
    raise exception 'At least one participant must be a staff member';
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


-- -----------------------------------------------------------------------------
-- 7. Group RPCs. All of them re-check the caller's own authorisation inside
--    the function rather than trusting the app, same shape as
--    decide_student_leave (0093) — and all of them refuse a non-custom
--    (system) group outright, since 0117's sync trigger is that group's only
--    legitimate writer.
-- -----------------------------------------------------------------------------
create or replace function public.create_group_conversation(
  p_name text,
  p_description text,
  p_member_ids uuid[]
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_id     uuid;
  v_member uuid;
  v_ok     boolean;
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

  select exists (
    select 1 from public.profiles p
    where p.id = any(array_append(p_member_ids, v_uid)) and p.role in ('admin', 'staff', 'teacher')
  ) into v_ok;
  if not v_ok then
    raise exception 'At least one participant must be a staff member';
  end if;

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

  insert into public.conversation_participants (conversation_id, profile_id)
  values (p_conversation_id, p_profile_id)
  on conflict do nothing;
end $$;

create or replace function public.remove_group_member(p_conversation_id uuid, p_profile_id uuid)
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
    raise exception 'Only a group admin can remove members';
  end if;

  delete from public.conversation_participants
   where conversation_id = p_conversation_id and profile_id = p_profile_id and is_synced = false;
end $$;

create or replace function public.set_group_admin(p_conversation_id uuid, p_profile_id uuid, p_is_admin boolean)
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
    raise exception 'Only a group admin can promote or demote members';
  end if;

  update public.conversation_participants
     set role = case when p_is_admin then 'admin' else 'member' end
   where conversation_id = p_conversation_id and profile_id = p_profile_id;
end $$;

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

  update public.conversations
     set name = coalesce(nullif(btrim(p_name), ''), name),
         description = case when p_description is not null then nullif(btrim(p_description), '') else description end,
         send_policy = coalesce(p_send_policy, send_policy)
   where id = p_conversation_id;
end $$;

grant execute on function public.create_group_conversation(text, text, uuid[]) to authenticated;
grant execute on function public.add_group_member(uuid, uuid) to authenticated;
grant execute on function public.remove_group_member(uuid, uuid) to authenticated;
grant execute on function public.set_group_admin(uuid, uuid, boolean) to authenticated;
grant execute on function public.update_group_conversation(uuid, text, text, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 8. Realtime — conversation_participants joins the same publication as
--    conversations/messages (0111/0112), so a member added to a group sees
--    it appear without a manual refresh.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversation_participants'
    ) then
      execute 'alter publication supabase_realtime add table public.conversation_participants';
    end if;
  end if;
end $$;

notify pgrst, 'reload schema';
