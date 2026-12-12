-- =============================================================================
-- 0385 — CHAT 2.0, part three: finding a message, sending one later, saying the
-- same thing twice, and knowing who has actually read it.
--
-- Four things a school messenger is expected to have and this one did not. They
-- land together because they are all about the composer and all touch
-- `messages`, and a live tenant should pay for one schema reload, not four.
--
--   1. SEARCH. There was no way to find anything ever said. The conversation
--      list's search box matched names only, so "what did we agree about the
--      trip" had no answer short of scrolling a year of a group.
--
--   2. SCHEDULED SENDS. `communications.scheduled_for` has been able to time a
--      campaign since 0115; a person writing to a parent at 11pm had no way to
--      have it arrive at 8am.
--
--   3. TEMPLATES. The office answers the same six questions every week, and
--      answered them by retyping.
--
--   4. RECEIPTS. `messages.read_at` is ONE column, stamped by whichever
--      recipient reads first — fine for a DM, meaningless in a group of
--      thirty, where the sender's double tick meant "somebody". The per-member
--      answer already existed in `conversation_state.last_read_at` (0111, fixed
--      by 0375) and nothing had ever read it back.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Search.
--
-- Trigram, not a tsvector. A school's messages are short, half of them are
-- names, numbers and fragments ("Aadhya", "8-B", "₹4,500"), and a
-- stemmed/stop-worded index answers "8-B" with nothing at all. `ilike '%…%'`
-- over a GIN trigram index is both what people expect of a chat search box and
-- what the data suits.
-- -----------------------------------------------------------------------------
create extension if not exists pg_trgm;

create index if not exists idx_messages_body_trgm
  on public.messages using gin (body gin_trgm_ops);

/**
 * Every message the CALLER can see that contains this text.
 *
 * Scoped by starting from `conversation_participants` rather than by asking
 * `is_conversation_participant()` per row: the second reads correctly and
 * turns a search into one membership check per message in the tenant.
 *
 * Monitors are deliberately NOT included. Oversight has its own console and
 * its own audit trail (0383/0384); folding somebody else's private chat into
 * the sender's own search results would put it on screen with no record that it
 * was read.
 */
create or replace function public.chat_search_messages(
  p_query text,
  p_limit  integer default 40
)
returns table (
  message_id           uuid,
  conversation_id      uuid,
  conversation_kind    text,
  group_kind           text,
  conversation_name    text,
  sender_id            uuid,
  sender_name          text,
  body                 text,
  created_at           timestamptz,
  total_matches        integer
)
language sql stable security definer set search_path = public as $$
  with term as (
    select btrim(coalesce(p_query, '')) as q
  ),
  mine as (
    select cp.conversation_id
      from public.conversation_participants cp
     where cp.profile_id = auth.uid()
  ),
  hits as (
    select m.id,
           m.conversation_id,
           c.kind::text       as conversation_kind,
           c.group_kind::text as group_kind,
           -- A DM's row has no name; the other side IS the name.
           coalesce(
             c.name,
             (select p2.full_name
                from public.conversation_participants cp2
                join public.profiles p2 on p2.id = cp2.profile_id
               where cp2.conversation_id = c.id and cp2.profile_id <> auth.uid()
               limit 1)
           ) as conversation_name,
           m.sender_id,
           p.full_name as sender_name,
           m.body,
           m.created_at
      from term, public.messages m
      join mine on mine.conversation_id = m.conversation_id
      join public.conversations c on c.id = m.conversation_id
      left join public.profiles p on p.id = m.sender_id
     where length(term.q) >= 2
       and m.deleted_at is null
       and m.body ilike '%' || term.q || '%'
  )
  select h.id, h.conversation_id, h.conversation_kind, h.group_kind, h.conversation_name,
         h.sender_id, h.sender_name, h.body, h.created_at,
         count(*) over ()::integer as total_matches
    from hits h
   order by h.created_at desc
   limit greatest(1, least(coalesce(p_limit, 40), 200))
$$;

grant execute on function public.chat_search_messages(text, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. Scheduled messages.
--
-- A row of intent, exactly like `communications.scheduled_for`, and a sweeper
-- that turns it into a `messages` row when the clock says so.
-- -----------------------------------------------------------------------------
create table if not exists public.chat_scheduled_messages (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  sender_id       uuid not null references public.profiles(id) on delete cascade,
  body            text not null check (btrim(body) <> ''),
  send_at         timestamptz not null,
  status          text not null default 'pending'
                    check (status in ('pending', 'sent', 'cancelled', 'failed')),
  -- Carried into the message it becomes, so the dispatcher is idempotent the
  -- same way a retried send is (0383): a sweep that runs twice, or is killed
  -- between the insert and the status update, cannot post the message twice.
  client_token    uuid not null default gen_random_uuid(),
  sent_message_id uuid references public.messages(id) on delete set null,
  failure_reason  text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  sent_at         timestamptz,
  cancelled_at    timestamptz
);

create index if not exists idx_chat_scheduled_due
  on public.chat_scheduled_messages (send_at) where status = 'pending';
create index if not exists idx_chat_scheduled_sender
  on public.chat_scheduled_messages (sender_id, status);
create index if not exists idx_chat_scheduled_conversation
  on public.chat_scheduled_messages (conversation_id);

alter table public.chat_scheduled_messages enable row level security;
alter table public.chat_scheduled_messages force row level security;

-- A scheduled message is the sender's own draft until it is sent. Nobody else
-- in the conversation can see it, which is the whole point of scheduling
-- rather than sending — including the administrator, who oversees what was
-- SAID, not what somebody is thinking of saying.
drop policy if exists chat_scheduled_select on public.chat_scheduled_messages;
create policy chat_scheduled_select on public.chat_scheduled_messages for select to authenticated
  using (school_id = (select public.current_school_id()) and sender_id = auth.uid());

drop policy if exists chat_scheduled_insert on public.chat_scheduled_messages;
create policy chat_scheduled_insert on public.chat_scheduled_messages for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and sender_id = auth.uid()
    and public.is_conversation_participant(conversation_id)
  );

drop policy if exists chat_scheduled_update on public.chat_scheduled_messages;
create policy chat_scheduled_update on public.chat_scheduled_messages for update to authenticated
  using (school_id = (select public.current_school_id()) and sender_id = auth.uid())
  with check (school_id = (select public.current_school_id()) and sender_id = auth.uid());

drop policy if exists chat_scheduled_delete on public.chat_scheduled_messages;
create policy chat_scheduled_delete on public.chat_scheduled_messages for delete to authenticated
  using (school_id = (select public.current_school_id()) and sender_id = auth.uid());

/**
 * Turn everything that is due into real messages.
 *
 * Definer and caller-agnostic on purpose: the sweeper reaches this through the
 * service role, where `auth.uid()` is null and every RLS-shaped check would
 * evaluate to false. So membership is re-tested here, against the SENDER,
 * at send time — somebody who left the group between scheduling and sending
 * must not still be able to post into it, and a group that has since gone
 * admins-only must still refuse them.
 *
 * Takes no school argument. It sweeps every tenant, because the thing calling
 * it is a clock, not a person (0287's rule is about a definer accepting a
 * tenant from an untrusted CALLER; this one has no caller).
 */
create or replace function public.chat_dispatch_scheduled(p_limit integer default 100)
returns table (scheduled_id uuid, message_id uuid, outcome text)
language plpgsql security definer set search_path = public as $$
declare
  v_row       record;
  v_message   uuid;
  v_existing  uuid;
  v_policy    text;
  v_is_admin  boolean;
begin
  for v_row in
    select s.* from public.chat_scheduled_messages s
     where s.status = 'pending' and s.send_at <= now()
     order by s.send_at
     limit greatest(1, least(coalesce(p_limit, 100), 500))
  loop
    -- Already posted by an earlier sweep that died before it could say so.
    select m.id into v_existing
      from public.messages m
     where m.conversation_id = v_row.conversation_id
       and m.client_token = v_row.client_token::text;

    if v_existing is not null then
      update public.chat_scheduled_messages
         set status = 'sent', sent_message_id = v_existing, sent_at = now(), updated_at = now()
       where id = v_row.id;
      scheduled_id := v_row.id; message_id := v_existing; outcome := 'already-sent';
      return next;
      continue;
    end if;

    if not exists (
      select 1 from public.conversation_participants cp
       where cp.conversation_id = v_row.conversation_id and cp.profile_id = v_row.sender_id
    ) then
      update public.chat_scheduled_messages
         set status = 'failed',
             failure_reason = 'The sender is no longer in this conversation.',
             updated_at = now()
       where id = v_row.id;
      scheduled_id := v_row.id; message_id := null; outcome := 'not-a-member';
      return next;
      continue;
    end if;

    select c.send_policy::text into v_policy
      from public.conversations c where c.id = v_row.conversation_id;

    select coalesce(cp.role = 'admin', false) into v_is_admin
      from public.conversation_participants cp
     where cp.conversation_id = v_row.conversation_id and cp.profile_id = v_row.sender_id;

    if v_policy = 'admins_only' and not v_is_admin then
      update public.chat_scheduled_messages
         set status = 'failed',
             failure_reason = 'Only admins can post in this group now.',
             updated_at = now()
       where id = v_row.id;
      scheduled_id := v_row.id; message_id := null; outcome := 'refused-by-policy';
      return next;
      continue;
    end if;

    insert into public.messages (school_id, conversation_id, sender_id, body, client_token)
    values (v_row.school_id, v_row.conversation_id, v_row.sender_id, v_row.body, v_row.client_token::text)
    returning id into v_message;

    update public.chat_scheduled_messages
       set status = 'sent', sent_message_id = v_message, sent_at = now(), updated_at = now()
     where id = v_row.id;

    scheduled_id := v_row.id; message_id := v_message; outcome := 'sent';
    return next;
  end loop;
end $$;

revoke execute on function public.chat_dispatch_scheduled(integer) from public, anon, authenticated;


-- -----------------------------------------------------------------------------
-- 3. Templates — the sentences a school says every week.
--
-- `owner_profile_id is null` means shared with the whole school: the office's
-- standard replies, which everyone can use and only a chat administrator can
-- change. A row with an owner is that person's own, invisible to everybody
-- else, so somebody's half-written phrasing is not the school's policy.
-- -----------------------------------------------------------------------------
create table if not exists public.chat_templates (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  owner_profile_id  uuid references public.profiles(id) on delete cascade,
  title             text not null check (btrim(title) <> ''),
  body              text not null check (btrim(body) <> ''),
  /** Typed as `/name` in the composer. Optional; unique per owner when set. */
  shortcut          text,
  usage_count       integer not null default 0,
  created_by        uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_chat_templates_school on public.chat_templates (school_id, owner_profile_id);
create unique index if not exists idx_chat_templates_shortcut
  on public.chat_templates (school_id, coalesce(owner_profile_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(shortcut))
  where shortcut is not null;

alter table public.chat_templates enable row level security;
alter table public.chat_templates force row level security;

drop policy if exists chat_templates_select on public.chat_templates;
create policy chat_templates_select on public.chat_templates for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (owner_profile_id is null or owner_profile_id = auth.uid())
  );

-- Anyone may keep their own. A SHARED one is the school speaking, so it takes
-- the same grant as the rest of chat administration.
drop policy if exists chat_templates_insert on public.chat_templates;
create policy chat_templates_insert on public.chat_templates for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      owner_profile_id = auth.uid()
      or (owner_profile_id is null and (select public.can_do('communication_chat', 'edit')))
    )
  );

drop policy if exists chat_templates_update on public.chat_templates;
create policy chat_templates_update on public.chat_templates for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (owner_profile_id = auth.uid() or (owner_profile_id is null and (select public.can_do('communication_chat', 'edit'))))
  )
  with check (
    school_id = (select public.current_school_id())
    and (owner_profile_id = auth.uid() or (owner_profile_id is null and (select public.can_do('communication_chat', 'edit'))))
  );

drop policy if exists chat_templates_delete on public.chat_templates;
create policy chat_templates_delete on public.chat_templates for delete to authenticated
  using (
    school_id = (select public.current_school_id())
    and (owner_profile_id = auth.uid() or (owner_profile_id is null and (select public.can_do('communication_chat', 'edit'))))
  );

/** Bump a template's counter without an UPDATE policy round trip. Ordering the picker by what a school actually uses beats ordering it alphabetically. */
create or replace function public.chat_template_used(p_template_id uuid)
returns void language sql security definer set search_path = public as $$
  update public.chat_templates
     set usage_count = usage_count + 1
   where id = p_template_id
     and school_id = (select public.current_school_id())
     and (owner_profile_id is null or owner_profile_id = auth.uid());
$$;

grant execute on function public.chat_template_used(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. Receipts — who, of the people in this conversation, has actually read it.
--
-- `messages.read_at` cannot answer this and never could: it is one column on
-- the message, stamped by whichever recipient got there first, so in a group of
-- thirty the sender's double tick means "at least one of them". The per-member
-- fact is `conversation_state.last_read_at`, which has been written per
-- participant since 0111 and read by nothing.
--
-- "Read" is therefore `last_read_at >= created_at`, which is honest about what
-- is actually known: the person opened the conversation after this was sent.
-- -----------------------------------------------------------------------------
create or replace function public.chat_message_receipts(p_message_id uuid)
returns table (
  profile_id uuid,
  full_name  text,
  role       text,
  is_sender  boolean,
  read_at    timestamptz
)
language sql stable security definer set search_path = public as $$
  select cp.profile_id,
         coalesce(p.full_name, 'Unknown'),
         p.role,
         cp.profile_id = m.sender_id,
         case when cs.last_read_at >= m.created_at then cs.last_read_at else null end
    from public.messages m
    join public.conversation_participants cp on cp.conversation_id = m.conversation_id
    left join public.profiles p on p.id = cp.profile_id
    left join public.conversation_state cs
      on cs.conversation_id = m.conversation_id and cs.profile_id = cp.profile_id
   where m.id = p_message_id
     -- Only the people in the room, and only for somebody in it. A monitor
     -- reads the conversation, not its delivery report.
     and public.is_conversation_participant(m.conversation_id)
   order by (cp.profile_id = m.sender_id) desc,
            (cs.last_read_at >= m.created_at) desc nulls last,
            coalesce(p.full_name, '')
$$;

grant execute on function public.chat_message_receipts(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.chat_scheduled_messages') is null then
    raise exception '0385: chat_scheduled_messages was not created';
  end if;
  if to_regclass('public.chat_templates') is null then
    raise exception '0385: chat_templates was not created';
  end if;
  if not exists (select 1 from pg_indexes where indexname = 'idx_messages_body_trgm') then
    raise exception '0385: the trigram index is missing — search would scan every message';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_search_messages') then
    raise exception '0385: chat_search_messages was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_dispatch_scheduled') then
    raise exception '0385: chat_dispatch_scheduled was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_message_receipts') then
    raise exception '0385: chat_message_receipts was not created';
  end if;

  -- The sweeper's function must never be reachable by a signed-in user: it
  -- sends on behalf of other people, in every tenant.
  if has_function_privilege('authenticated', 'public.chat_dispatch_scheduled(integer)', 'execute') then
    raise exception '0385: chat_dispatch_scheduled is executable by authenticated';
  end if;

  -- A scheduled message is nobody else's business until it is sent.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'chat_scheduled_messages'
       and policyname = 'chat_scheduled_select' and qual ilike '%auth.uid()%'
  ) then
    raise exception '0385: chat_scheduled_select does not restrict to the sender';
  end if;
end $$;

notify pgrst, 'reload schema';
