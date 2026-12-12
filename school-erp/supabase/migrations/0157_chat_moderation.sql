-- =============================================================================
-- 0157 — CHAT MODERATION: block a person (DMs only), report a message
-- (human or automatic), and a per-school keyword filter that can flag or
-- outright block a message on send.
--
-- Three independent additions, same "no new abstraction where an existing
-- one fits" rule the rest of chat follows:
--   * chat_blocks / chat_is_blocked() — directional block, checked from
--     find_or_create_conversation (new DM) and messages_insert (further
--     sends in an existing DM). Deliberately DM-only: blocking has no
--     meaning inside a shared Smart Group or committee both parties belong
--     to by role, not by choice.
--   * chat_reports — one flat table for BOTH a human "Report" action and an
--     automatic keyword match, distinguished only by reporter_id being null
--     for the latter. One review queue, not two.
--   * chat_keyword_filters + two triggers on messages — a BEFORE trigger can
--     abort the insert (block-action keywords) but cannot see new.id yet; an
--     AFTER trigger can file a chat_reports row (needs new.id) but cannot
--     abort. Two small triggers, not one relying on cross-trigger state.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. chat_blocks
-- -----------------------------------------------------------------------------
create table if not exists public.chat_blocks (
  school_id          uuid not null references public.schools(id) on delete cascade,
  profile_id         uuid not null references public.profiles(id) on delete cascade,
  blocked_profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at         timestamptz not null default now(),
  primary key (school_id, profile_id, blocked_profile_id),
  check (profile_id <> blocked_profile_id)
);

alter table public.chat_blocks enable row level security;
alter table public.chat_blocks force row level security;

drop policy if exists chat_blocks_select on public.chat_blocks;
create policy chat_blocks_select on public.chat_blocks for select to authenticated
  using (profile_id = auth.uid());

drop policy if exists chat_blocks_insert on public.chat_blocks;
create policy chat_blocks_insert on public.chat_blocks for insert to authenticated
  with check (school_id = (select public.current_school_id()) and profile_id = auth.uid());

drop policy if exists chat_blocks_delete on public.chat_blocks;
create policy chat_blocks_delete on public.chat_blocks for delete to authenticated
  using (profile_id = auth.uid());

-- Not granted to authenticated — same "definer-only caller" precedent as
-- chat_roles_may_interact (0125): a direct grant would let any signed-in
-- user probe arbitrary profile-id pairs for a block relationship.
create or replace function public.chat_is_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.chat_blocks
    where (profile_id = p_a and blocked_profile_id = p_b)
       or (profile_id = p_b and blocked_profile_id = p_a)
  )
$$;

revoke all on function public.chat_is_blocked(uuid, uuid) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- 2. find_or_create_conversation — create or replace, 0125's body verbatim
--    plus one new check.
-- -----------------------------------------------------------------------------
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

  if public.chat_is_blocked(v_uid, p_other_profile_id) then
    raise exception 'You can''t message this person';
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


-- -----------------------------------------------------------------------------
-- 3. messages_insert — reproduce 0117's current text, add one clause
--    restricted to kind = 'dm' only; never applies inside a group.
-- -----------------------------------------------------------------------------
drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and sender_id = auth.uid()
    and public.is_conversation_participant(conversation_id)
    and (
      (select c.send_policy from public.conversations c where c.id = messages.conversation_id) = 'everyone'
      or public.is_conversation_admin(conversation_id)
    )
    and not (
      (select c.kind from public.conversations c where c.id = messages.conversation_id) = 'dm'
      and exists (
        select 1 from public.conversation_participants cp
        where cp.conversation_id = messages.conversation_id
          and cp.profile_id <> auth.uid()
          and public.chat_is_blocked(auth.uid(), cp.profile_id)
      )
    )
  );


-- -----------------------------------------------------------------------------
-- 4. chat_reports — reporter_id null means system/keyword-flagged.
-- -----------------------------------------------------------------------------
-- `message_preview`/`conversation_name` are snapshots at report time, not a
-- live join — a communication_chat moderator resolving reports is very
-- often NOT a participant (or monitor) of the flagged conversation, so
-- messages_select's RLS (is_conversation_participant OR
-- is_conversation_monitor, 0117/0156) would hide the very content the
-- report queue needs to show. Same "snapshot, don't rely on a cross-RLS
-- join" precedent as audit_logs.entity_label and message_log.preview.
create table if not exists public.chat_reports (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  message_id        uuid not null references public.messages(id) on delete cascade,
  conversation_id   uuid not null references public.conversations(id) on delete cascade,
  reporter_id       uuid references public.profiles(id) on delete set null,
  reason            text not null,
  message_preview   text,
  conversation_name text,
  status            text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  resolved_by       uuid references public.profiles(id) on delete set null,
  resolved_at       timestamptz,
  resolution_note   text,
  created_at        timestamptz not null default now()
);

create index if not exists idx_chat_reports_status on public.chat_reports (school_id, status, created_at desc);
create index if not exists idx_chat_reports_message on public.chat_reports (message_id);

alter table public.chat_reports enable row level security;
alter table public.chat_reports force row level security;

-- Human report path only — the system/keyword path (reporter_id null)
-- writes from a security-definer trigger (section 6 below), which bypasses
-- RLS entirely, so no policy branch is needed for it.
drop policy if exists chat_reports_insert on public.chat_reports;
create policy chat_reports_insert on public.chat_reports for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and reporter_id = auth.uid()
    and public.is_conversation_participant(conversation_id)
  );

-- Reading/resolving a flagged message is an ACTION on chat content, gated by
-- the same grant that already gates createGroupConversation
-- (communication_chat) — not audit_logs, which stays reserved for read-only,
-- append-only history (chat_activity_log, the platform audit log).
drop policy if exists chat_reports_select on public.chat_reports;
create policy chat_reports_select on public.chat_reports for select to authenticated
  using (school_id = (select public.current_school_id()) and (select public.can_do('communication_chat', 'view')));

drop policy if exists chat_reports_update on public.chat_reports;
create policy chat_reports_update on public.chat_reports for update to authenticated
  using (school_id = (select public.current_school_id()) and (select public.can_do('communication_chat', 'edit')))
  with check (school_id = (select public.current_school_id()) and (select public.can_do('communication_chat', 'edit')));


-- -----------------------------------------------------------------------------
-- 5. chat_keyword_filters — per-school, action = flag (default) or block.
-- -----------------------------------------------------------------------------
create table if not exists public.chat_keyword_filters (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  keyword    text not null,
  action     text not null default 'flag' check (action in ('flag', 'block')),
  created_at timestamptz not null default now()
);

-- A plain UNIQUE table constraint can't take an expression like lower(keyword)
-- — a unique index is the correct shape for that.
create unique index if not exists idx_chat_keyword_filters_unique on public.chat_keyword_filters (school_id, lower(keyword));

alter table public.chat_keyword_filters enable row level security;
alter table public.chat_keyword_filters force row level security;

drop policy if exists chat_keyword_filters_select on public.chat_keyword_filters;
create policy chat_keyword_filters_select on public.chat_keyword_filters for select to authenticated
  using (school_id = (select public.current_school_id()) and (select public.can_do('communication_chat', 'view')));

drop policy if exists chat_keyword_filters_insert on public.chat_keyword_filters;
create policy chat_keyword_filters_insert on public.chat_keyword_filters for insert to authenticated
  with check (school_id = (select public.current_school_id()) and (select public.can_do('communication_chat', 'edit')));

drop policy if exists chat_keyword_filters_delete on public.chat_keyword_filters;
create policy chat_keyword_filters_delete on public.chat_keyword_filters for delete to authenticated
  using (school_id = (select public.current_school_id()) and (select public.can_do('communication_chat', 'edit')));


-- -----------------------------------------------------------------------------
-- 6. Keyword enforcement — two triggers, not one. A BEFORE trigger can abort
--    the insert but new.id does not exist yet; an AFTER trigger has new.id
--    (chat_reports.message_id is not null) but can no longer abort. Splitting
--    them avoids passing state between triggers (e.g. via set_config), which
--    only holds up for a single-row insert — messages are always inserted
--    one at a time here, but there's no reason to depend on that.
-- -----------------------------------------------------------------------------
create or replace function public.check_blocked_keywords()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_blocked text;
begin
  if new.body is null or btrim(new.body) = '' then
    return new;
  end if;

  select keyword into v_blocked
    from public.chat_keyword_filters
   where school_id = new.school_id
     and action = 'block'
     and new.body ilike '%' || keyword || '%'
   limit 1;

  if v_blocked is not null then
    raise exception 'Your message could not be sent — it contains a blocked word (%).', v_blocked;
  end if;

  return new;
end $$;

drop trigger if exists trg_check_blocked_keywords on public.messages;
create trigger trg_check_blocked_keywords
  before insert on public.messages
  for each row execute function public.check_blocked_keywords();

create or replace function public.flag_keyword_matches()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_flagged text[];
  v_conv_name text;
begin
  if new.body is null then
    return new;
  end if;

  select array_agg(keyword) into v_flagged
    from public.chat_keyword_filters
   where school_id = new.school_id
     and action = 'flag'
     and new.body ilike '%' || keyword || '%';

  if v_flagged is not null and array_length(v_flagged, 1) > 0 then
    select coalesce(name, 'Direct message') into v_conv_name from public.conversations where id = new.conversation_id;

    insert into public.chat_reports (school_id, message_id, conversation_id, reporter_id, reason, message_preview, conversation_name)
    values (
      new.school_id, new.id, new.conversation_id, null,
      'Automatically flagged: matched "' || array_to_string(v_flagged, '", "') || '"',
      left(new.body, 140),
      v_conv_name
    );
  end if;

  return new;
end $$;

drop trigger if exists trg_flag_keyword_matches on public.messages;
create trigger trg_flag_keyword_matches
  after insert on public.messages
  for each row execute function public.flag_keyword_matches();


-- -----------------------------------------------------------------------------
-- 7. Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.chat_blocks') is null then
    raise exception '0157: chat_blocks was not created';
  end if;
  if to_regclass('public.chat_reports') is null then
    raise exception '0157: chat_reports was not created';
  end if;
  if to_regclass('public.chat_keyword_filters') is null then
    raise exception '0157: chat_keyword_filters was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_is_blocked') then
    raise exception '0157: chat_is_blocked was not created';
  end if;
  if exists (
    select 1 from information_schema.role_routine_grants
     where routine_name = 'chat_is_blocked' and grantee = 'authenticated'
  ) then
    raise exception '0157: chat_is_blocked must not be granted to authenticated';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_check_blocked_keywords') then
    raise exception '0157: trg_check_blocked_keywords was not created';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_flag_keyword_matches') then
    raise exception '0157: trg_flag_keyword_matches was not created';
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_insert'
       and with_check ilike '%chat_is_blocked%'
  ) then
    raise exception '0157: messages_insert was not widened for blocking';
  end if;
end $$;

notify pgrst, 'reload schema';
