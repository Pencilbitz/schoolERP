-- =============================================================================
-- 0159 — CHAT: @mentions, message reactions, link previews.
--
-- Three independent additions, each following an existing 0122 pattern rather
-- than inventing a new one:
--
--   * message_reactions — one reaction per (message, profile), plain RLS, same
--     tier as message_stars (0122). Unlike message_stars, `conversation_id` is
--     denormalized onto the row via a BEFORE INSERT trigger purely so
--     Realtime's `postgres_changes` can filter `conversation_id=eq.<id>` the
--     same way `useMessagesChannel` already filters `messages` — there is no
--     other way to scope a `postgres_changes` subscription to "one open
--     thread" without a column on the table itself.
--
--   * message_mentions — private per-user rows, same shape as message_stars,
--     but written server-side only (inside insertMessage, see actions.ts) by
--     parsing `@[Name](uuid)` tokens out of a just-sent message's body. Not
--     writable by the client directly.
--
--   * link_previews — a plain cache of public og: metadata keyed by URL (no
--     tenant scoping — the data itself is public), plus a `messages.link_preview
--     jsonb` snapshot column so a message keeps showing whatever preview it
--     had at send time even if the cache entry later expires or changes.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. message_reactions
-- -----------------------------------------------------------------------------
create table if not exists public.message_reactions (
  message_id      uuid not null references public.messages(id) on delete cascade,
  profile_id      uuid not null references public.profiles(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  emoji           text not null,
  created_at      timestamptz not null default now(),
  primary key (message_id, profile_id)
);

create index if not exists idx_message_reactions_conversation
  on public.message_reactions (conversation_id);

-- Populates conversation_id from the target message — the client never sends
-- it, so a stale/forged value can never be smuggled in either.
create or replace function public.set_reaction_conversation_id()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  select conversation_id into new.conversation_id
    from public.messages where id = new.message_id;
  if new.conversation_id is null then
    raise exception 'Message not found';
  end if;
  return new;
end $$;

drop trigger if exists trg_set_reaction_conversation_id on public.message_reactions;
create trigger trg_set_reaction_conversation_id
  before insert on public.message_reactions
  for each row execute function public.set_reaction_conversation_id();

alter table public.message_reactions enable row level security;
alter table public.message_reactions force row level security;

drop policy if exists message_reactions_select on public.message_reactions;
create policy message_reactions_select on public.message_reactions for select to authenticated
  using (public.is_conversation_participant(conversation_id));

-- conversation_id on NEW is already set by the BEFORE INSERT trigger above by
-- the time this WITH CHECK evaluates, so it can be checked directly rather
-- than re-joining back through messages.
drop policy if exists message_reactions_insert on public.message_reactions;
create policy message_reactions_insert on public.message_reactions for insert to authenticated
  with check (
    profile_id = auth.uid()
    and public.is_conversation_participant(conversation_id)
  );

-- Needed alongside the insert policy: the app upserts on (message_id,
-- profile_id) to replace a prior reaction with a new emoji, which takes the
-- ON CONFLICT DO UPDATE path for a repeat reactor.
drop policy if exists message_reactions_update on public.message_reactions;
create policy message_reactions_update on public.message_reactions for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

drop policy if exists message_reactions_delete on public.message_reactions;
create policy message_reactions_delete on public.message_reactions for delete to authenticated
  using (profile_id = auth.uid());


-- -----------------------------------------------------------------------------
-- 2. is_conversation_participant_profile — same idea as
--    is_conversation_participant (0117), generalised to check an arbitrary
--    profile rather than always auth.uid(); needed below because the profile
--    being checked (the mentioned person) is not the caller (the sender).
--    Must exist before message_mentions_insert (next section), which calls it.
-- -----------------------------------------------------------------------------
create or replace function public.is_conversation_participant_profile(p_conversation_id uuid, p_profile_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_participants
    where conversation_id = p_conversation_id and profile_id = p_profile_id
  )
$$;

grant execute on function public.is_conversation_participant_profile(uuid, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. message_mentions — private per-user, server-written only.
-- -----------------------------------------------------------------------------
create table if not exists public.message_mentions (
  message_id uuid not null references public.messages(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (message_id, profile_id)
);

create index if not exists idx_message_mentions_profile on public.message_mentions (profile_id);

alter table public.message_mentions enable row level security;
alter table public.message_mentions force row level security;

drop policy if exists message_mentions_select on public.message_mentions;
create policy message_mentions_select on public.message_mentions for select to authenticated
  using (profile_id = auth.uid());

-- Only the message's own sender may record a mention on it, and only for a
-- profile that is actually a participant of that same conversation — a
-- forged/stale `@[Name](id)` token in the body can never create a mention row
-- for someone outside the room.
drop policy if exists message_mentions_insert on public.message_mentions;
create policy message_mentions_insert on public.message_mentions for insert to authenticated
  with check (
    exists (
      select 1 from public.messages m
       where m.id = message_mentions.message_id
         and m.sender_id = auth.uid()
    )
    and exists (
      select 1 from public.messages m
       where m.id = message_mentions.message_id
         and public.is_conversation_participant_profile(m.conversation_id, message_mentions.profile_id)
    )
  );

-- No update/delete policy: a mention is immutable once the message that
-- created it exists (it cascades away with the message itself).


-- -----------------------------------------------------------------------------
-- 4. link previews — messages.link_preview snapshot + link_previews cache.
-- -----------------------------------------------------------------------------
alter table public.messages add column if not exists link_preview jsonb;

create table if not exists public.link_previews (
  url          text primary key,
  title        text,
  description  text,
  image_url    text,
  site_name    text,
  fetched_at   timestamptz not null default now(),
  fetch_failed boolean not null default false
);

-- Public metadata about a URL, not participant-scoped data — every signed-in
-- user may read and populate the cache, same trust tier as reading any
-- website directly.
alter table public.link_previews enable row level security;
alter table public.link_previews force row level security;

drop policy if exists link_previews_select on public.link_previews;
create policy link_previews_select on public.link_previews for select to authenticated
  using (true);

drop policy if exists link_previews_insert on public.link_previews;
create policy link_previews_insert on public.link_previews for insert to authenticated
  with check (true);

drop policy if exists link_previews_update on public.link_previews;
create policy link_previews_update on public.link_previews for update to authenticated
  using (true) with check (true);


-- -----------------------------------------------------------------------------
-- 5. set_message_link_preview — `messages` has never had an UPDATE policy at
--    all (see 0111's own comment on this: a WITH CHECK permissive enough to
--    let a participant stamp one column would let them rewrite `body` too).
--    Attaching a link preview after the insert therefore needs the same
--    "security-definer RPC re-checks its own authorisation" shape as
--    `edit_message` (0122), scoped to exactly what `insertMessage` actually
--    does: the sender attaching a preview to the message they just sent.
-- -----------------------------------------------------------------------------
create or replace function public.set_message_link_preview(p_message_id uuid, p_link_preview jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_msg record;
begin
  select * into v_msg from public.messages where id = p_message_id;
  if not found then
    raise exception 'Message not found';
  end if;
  if v_msg.sender_id <> auth.uid() then
    raise exception 'Only the sender can attach a link preview';
  end if;

  update public.messages set link_preview = p_link_preview where id = p_message_id;
end $$;

grant execute on function public.set_message_link_preview(uuid, jsonb) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. touch_conversation_on_message (0111) — the conversation-list preview must
--    never show a raw `@[Name](id)` mention token, so this re-derives the
--    preview from the mention-stripped body. Same trigger, same column, only
--    the string it derives `last_message_preview` from has changed.
-- -----------------------------------------------------------------------------
create or replace function public.touch_conversation_on_message()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_plain text := regexp_replace(coalesce(new.body, ''), '@\[([^\]]+)\]\([0-9a-fA-F-]{36}\)', '@\1', 'g');
begin
  update public.conversations
     set last_message_at = new.created_at,
         last_message_preview = left(coalesce(nullif(btrim(v_plain), ''), '📎 Attachment'), 140)
   where id = new.conversation_id;
  return new;
end $$;


-- -----------------------------------------------------------------------------
-- 7. Realtime — message_reactions joins messages/conversations (0111/0112) in
--    the supabase_realtime publication; guarded the same way for a clean
--    replay on a project where Realtime isn't enabled yet.
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'message_reactions'
    ) then
      execute 'alter publication supabase_realtime add table public.message_reactions';
    end if;
  end if;
end $$;


-- -----------------------------------------------------------------------------
-- 8. Self-verification — catalogue only.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.message_reactions') is null then
    raise exception '0159: message_reactions was not created';
  end if;
  if to_regclass('public.message_mentions') is null then
    raise exception '0159: message_mentions was not created';
  end if;
  if to_regclass('public.link_previews') is null then
    raise exception '0159: link_previews was not created';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'messages' and column_name = 'link_preview') then
    raise exception '0159: messages.link_preview was not added';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_set_reaction_conversation_id') then
    raise exception '0159: reaction conversation_id trigger missing';
  end if;
  if not exists (select 1 from pg_proc where proname = 'set_message_link_preview') then
    raise exception '0159: set_message_link_preview was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'is_conversation_participant_profile') then
    raise exception '0159: is_conversation_participant_profile was not created';
  end if;
end $$;

notify pgrst, 'reload schema';
