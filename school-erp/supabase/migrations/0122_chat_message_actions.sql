-- =============================================================================
-- 0122 — MESSAGE ACTIONS: reply, forward, edit, delete-for-everyone, star, pin.
--
-- `messages` has never had an UPDATE/DELETE RLS policy (see 0111's own
-- comment) — every mutation goes through a security-definer RPC that
-- re-checks its own authorisation, same shape as `create_group_conversation`
-- (0116). Edit and delete-for-everyone follow that pattern exactly. Pin
-- follows it too, gated the same way messages_insert already gates sending
-- (admins_only groups: admin only).
--
-- Star is the one exception: it is purely private per-user state (which
-- messages I starred), the same tier as `conversation_state.muted` — a plain
-- single-row WITH CHECK is expressible, so it is a real table with RLS
-- rather than another RPC.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. messages — new columns.
-- -----------------------------------------------------------------------------
alter table public.messages
  add column if not exists reply_to_id  uuid references public.messages(id) on delete set null,
  add column if not exists is_forwarded boolean not null default false,
  add column if not exists edited_at    timestamptz,
  add column if not exists deleted_at   timestamptz,
  add column if not exists pinned_at    timestamptz,
  add column if not exists pinned_by    uuid references public.profiles(id) on delete set null;

create index if not exists idx_messages_reply_to
  on public.messages (reply_to_id) where reply_to_id is not null;
create index if not exists idx_messages_pinned
  on public.messages (conversation_id, pinned_at desc) where pinned_at is not null;

-- A reply must point within its own conversation — belt-and-suspenders
-- alongside RLS (which already scopes messages_insert to a conversation the
-- caller participates in), same as send_policy's own trigger-free RLS check.
create or replace function public.validate_message_reply()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.reply_to_id is not null and not exists (
    select 1 from public.messages m
     where m.id = new.reply_to_id and m.conversation_id = new.conversation_id
  ) then
    raise exception 'A reply must reference a message in the same conversation';
  end if;
  return new;
end $$;

drop trigger if exists trg_validate_message_reply on public.messages;
create trigger trg_validate_message_reply
  before insert on public.messages
  for each row execute function public.validate_message_reply();


-- -----------------------------------------------------------------------------
-- 2. message_stars — per-user, plain RLS (see header).
-- -----------------------------------------------------------------------------
create table if not exists public.message_stars (
  message_id uuid not null references public.messages(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, profile_id)
);

create index if not exists idx_message_stars_profile on public.message_stars (profile_id);

alter table public.message_stars enable row level security;
alter table public.message_stars force row level security;

drop policy if exists message_stars_select on public.message_stars;
create policy message_stars_select on public.message_stars for select to authenticated
  using (profile_id = auth.uid());

drop policy if exists message_stars_insert on public.message_stars;
create policy message_stars_insert on public.message_stars for insert to authenticated
  with check (
    profile_id = auth.uid()
    and exists (
      select 1 from public.messages m
       where m.id = message_stars.message_id
         and public.is_conversation_participant(m.conversation_id)
    )
  );

drop policy if exists message_stars_delete on public.message_stars;
create policy message_stars_delete on public.message_stars for delete to authenticated
  using (profile_id = auth.uid());


-- -----------------------------------------------------------------------------
-- 3. edit_message — sender-only, within 15 minutes of sending.
-- -----------------------------------------------------------------------------
create or replace function public.edit_message(p_message_id uuid, p_body text)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_msg  record;
  v_body text := nullif(btrim(coalesce(p_body, '')), '');
begin
  select * into v_msg from public.messages where id = p_message_id;
  if not found then
    raise exception 'Message not found';
  end if;
  if v_msg.sender_id <> v_uid then
    raise exception 'You can only edit your own messages';
  end if;
  if v_msg.deleted_at is not null then
    raise exception 'This message was deleted';
  end if;
  if v_msg.created_at < now() - interval '15 minutes' then
    raise exception 'This message can no longer be edited';
  end if;
  if v_body is null then
    raise exception 'A message needs a body';
  end if;

  update public.messages set body = v_body, edited_at = now() where id = p_message_id;
end $$;


-- -----------------------------------------------------------------------------
-- 4. delete_message_for_everyone — sender-only, any time. Clears the body and
--    the attachment rows (storage object cleanup is a server-side, best-
--    effort follow-up — RPCs don't touch Storage); the row itself stays so
--    the thread can render "This message was deleted".
-- -----------------------------------------------------------------------------
create or replace function public.delete_message_for_everyone(p_message_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_msg record;
begin
  select * into v_msg from public.messages where id = p_message_id;
  if not found then
    raise exception 'Message not found';
  end if;
  if v_msg.sender_id <> v_uid then
    raise exception 'You can only delete your own messages';
  end if;
  if v_msg.deleted_at is not null then
    return;
  end if;

  delete from public.message_attachments where message_id = p_message_id;

  update public.messages
     set body = null, deleted_at = now(), pinned_at = null, pinned_by = null
   where id = p_message_id;
end $$;


-- -----------------------------------------------------------------------------
-- 5. pin_message / unpin_message — any participant, except an admins_only
--    group restricts this to an admin (mirrors messages_insert's own gate).
-- -----------------------------------------------------------------------------
create or replace function public.pin_message(p_conversation_id uuid, p_message_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid  uuid := auth.uid();
  v_conv record;
begin
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    raise exception 'Conversation not found';
  end if;
  if not public.is_conversation_participant(p_conversation_id) then
    raise exception 'Not a participant of this conversation';
  end if;
  if v_conv.send_policy = 'admins_only' and not public.is_conversation_admin(p_conversation_id) then
    raise exception 'Only an admin can pin a message in this conversation';
  end if;
  if not exists (
    select 1 from public.messages where id = p_message_id and conversation_id = p_conversation_id
  ) then
    raise exception 'Message not found in this conversation';
  end if;

  update public.messages set pinned_at = now(), pinned_by = v_uid where id = p_message_id;
end $$;

create or replace function public.unpin_message(p_conversation_id uuid, p_message_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_conv record;
begin
  select * into v_conv from public.conversations where id = p_conversation_id;
  if not found then
    raise exception 'Conversation not found';
  end if;
  if not public.is_conversation_participant(p_conversation_id) then
    raise exception 'Not a participant of this conversation';
  end if;
  if v_conv.send_policy = 'admins_only' and not public.is_conversation_admin(p_conversation_id) then
    raise exception 'Only an admin can unpin a message in this conversation';
  end if;

  update public.messages
     set pinned_at = null, pinned_by = null
   where id = p_message_id and conversation_id = p_conversation_id;
end $$;

grant execute on function public.edit_message(uuid, text) to authenticated;
grant execute on function public.delete_message_for_everyone(uuid) to authenticated;
grant execute on function public.pin_message(uuid, uuid) to authenticated;
grant execute on function public.unpin_message(uuid, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. Self-verification — catalogue only.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'messages' and column_name = 'reply_to_id') then
    raise exception '0122: messages.reply_to_id was not added';
  end if;
  if to_regclass('public.message_stars') is null then
    raise exception '0122: message_stars was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'edit_message') then
    raise exception '0122: edit_message was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'delete_message_for_everyone') then
    raise exception '0122: delete_message_for_everyone was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'pin_message') then
    raise exception '0122: pin_message was not created';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_validate_message_reply') then
    raise exception '0122: reply validation trigger missing';
  end if;
end $$;

notify pgrst, 'reload schema';
