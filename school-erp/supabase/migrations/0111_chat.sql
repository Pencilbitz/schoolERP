-- =============================================================================
-- 0111 — CHAT: 1:1 real-time messaging.
--
-- Strictly two participants per conversation — `conversations.participant_a/b`
-- are `profiles.id`, canonically ordered (`a < b`) so the same pair can never
-- open two rows. Delivery/read status lives directly on `messages`
-- (`delivered_at`/`read_at`) rather than a receipts table: with exactly one
-- sender and one recipient per row, a join table would be an abstraction for a
-- shape that never has more than one recipient.
--
-- Audience rule (the safeguarding default the product decided on): every
-- conversation must include at least one staff-capable participant
-- (admin/staff/teacher). Parent<->parent and student<->student are refused —
-- enforced here, in `find_or_create_conversation()` and in the insert RLS
-- policy, not just in the UI.
--
-- RLS is bespoke, same shape as `student_leave_requests` (0093), but simpler:
-- a leave request has a fixed "student" and "teacher" role, so that RLS goes
-- through `iam.current_staff_id()`/`iam.current_student_id()`. A chat
-- participant can be either side, so the direct check applies —
-- `auth.uid() in (participant_a, participant_b)` — with no indirection through
-- the staff/student tables.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Tables
-- -----------------------------------------------------------------------------
create table if not exists public.conversations (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete cascade,
  participant_a         uuid not null references public.profiles(id) on delete cascade,
  participant_b         uuid not null references public.profiles(id) on delete cascade,
  last_message_at       timestamptz,
  last_message_preview  text,
  created_at            timestamptz not null default now(),
  check (participant_a < participant_b),
  unique (school_id, participant_a, participant_b)
);

create index if not exists idx_conversations_school
  on public.conversations (school_id, last_message_at desc);
create index if not exists idx_conversations_participant_a
  on public.conversations (school_id, participant_a);
create index if not exists idx_conversations_participant_b
  on public.conversations (school_id, participant_b);

-- Per-user mutable state: mute/archive/hide, read cursor. A row is created
-- lazily (find_or_create_conversation for the starter, mark_conversation_read
-- for the other side) rather than eagerly for both participants up front.
create table if not exists public.conversation_state (
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  profile_id       uuid not null references public.profiles(id) on delete cascade,
  muted            boolean not null default false,
  archived         boolean not null default false,
  hidden_at        timestamptz,
  last_read_at     timestamptz,
  primary key (conversation_id, profile_id)
);

create index if not exists idx_conversation_state_profile
  on public.conversation_state (profile_id);

create table if not exists public.messages (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  conversation_id  uuid not null references public.conversations(id) on delete cascade,
  sender_id        uuid not null references public.profiles(id) on delete cascade,
  body             text,
  created_at       timestamptz not null default now(),
  delivered_at     timestamptz,
  read_at          timestamptz
);

create index if not exists idx_messages_conversation
  on public.messages (conversation_id, created_at desc);
create index if not exists idx_messages_school
  on public.messages (school_id, created_at desc);

create table if not exists public.message_attachments (
  id           uuid primary key default gen_random_uuid(),
  message_id   uuid not null references public.messages(id) on delete cascade,
  school_id    uuid not null references public.schools(id) on delete cascade,
  storage_path text not null,
  file_name    text not null,
  mime_type    text not null,
  size_bytes   bigint not null,
  created_at   timestamptz not null default now()
);

create index if not exists idx_message_attachments_message
  on public.message_attachments (message_id);

alter table public.profiles add column if not exists last_seen_at timestamptz;

comment on column public.profiles.last_seen_at is
  'Heartbeat from the chat presence channel (0111). Self-updated only — see '
  'profiles_update in 0001_foundation.sql, which already allows id = auth.uid().';


-- -----------------------------------------------------------------------------
-- 2. Keep the conversation row's preview/ordering in step with its messages.
--
-- A trigger rather than a client-writable `conversations` update policy — the
-- client never needs to update `conversations` directly, so no update policy
-- is defined for it at all (see §3).
-- -----------------------------------------------------------------------------
create or replace function public.touch_conversation_on_message()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.conversations
     set last_message_at = new.created_at,
         last_message_preview = left(coalesce(nullif(btrim(new.body), ''), '📎 Attachment'), 140)
   where id = new.conversation_id;
  return new;
end $$;

drop trigger if exists trg_messages_touch_conversation on public.messages;
create trigger trg_messages_touch_conversation after insert on public.messages
  for each row execute function public.touch_conversation_on_message();

drop trigger if exists trg_conversation_state_touch on public.conversation_state;
create trigger trg_conversation_state_touch before update on public.conversation_state
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 3. RLS
-- -----------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversations force row level security;

drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and auth.uid() in (participant_a, participant_b)
  );

-- Defence in depth: the app always starts a conversation through
-- find_or_create_conversation() (security definer, below), which enforces the
-- same audience rule itself. This policy is what stops a hand-crafted insert
-- straight against PostgREST from bypassing it.
drop policy if exists conversations_insert on public.conversations;
create policy conversations_insert on public.conversations for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and auth.uid() in (participant_a, participant_b)
    and exists (
      select 1 from public.profiles p
      where p.id in (participant_a, participant_b)
        and p.role in ('admin', 'staff', 'teacher')
    )
  );

-- No update/delete policy: nothing about a conversation row is ever changed
-- directly by a client (see the trigger in §2).

alter table public.conversation_state enable row level security;
alter table public.conversation_state force row level security;

drop policy if exists conversation_state_select on public.conversation_state;
create policy conversation_state_select on public.conversation_state for select to authenticated
  using (profile_id = auth.uid());

drop policy if exists conversation_state_insert on public.conversation_state;
create policy conversation_state_insert on public.conversation_state for insert to authenticated
  with check (
    profile_id = auth.uid()
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and auth.uid() in (c.participant_a, c.participant_b)
    )
  );

drop policy if exists conversation_state_update on public.conversation_state;
create policy conversation_state_update on public.conversation_state for update to authenticated
  using (profile_id = auth.uid())
  with check (profile_id = auth.uid());

alter table public.messages enable row level security;
alter table public.messages force row level security;

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and auth.uid() in (c.participant_a, c.participant_b)
    )
  );

drop policy if exists messages_insert on public.messages;
create policy messages_insert on public.messages for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and sender_id = auth.uid()
    and exists (
      select 1 from public.conversations c
      where c.id = conversation_id and auth.uid() in (c.participant_a, c.participant_b)
    )
  );

-- No update policy on `messages`: delivered_at/read_at are stamped only through
-- mark_conversation_delivered()/mark_conversation_read() (security definer,
-- below), which is tighter than an UPDATE policy could be — RLS has no
-- column-level grant, so any update policy permissive enough for a recipient
-- to stamp read_at would also let them rewrite `body`.

alter table public.message_attachments enable row level security;
alter table public.message_attachments force row level security;

drop policy if exists message_attachments_select on public.message_attachments;
create policy message_attachments_select on public.message_attachments for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.id = message_id and auth.uid() in (c.participant_a, c.participant_b)
    )
  );

drop policy if exists message_attachments_insert on public.message_attachments;
create policy message_attachments_insert on public.message_attachments for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.id = message_id and m.sender_id = auth.uid()
        and auth.uid() in (c.participant_a, c.participant_b)
    )
  );


-- -----------------------------------------------------------------------------
-- 4. find_or_create_conversation — the only path that opens a new DM.
--
-- Security definer so it can look up the other profile without that profile
-- being visible through any policy the caller needs, and so the audience rule
-- (at least one staff-capable participant) is enforced once, centrally, rather
-- than trusted to every caller.
-- -----------------------------------------------------------------------------
create or replace function public.find_or_create_conversation(p_other_profile_id uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_a      uuid;
  v_b      uuid;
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

  v_a := least(v_uid, p_other_profile_id);
  v_b := greatest(v_uid, p_other_profile_id);

  insert into public.conversations (school_id, participant_a, participant_b)
  values (v_school, v_a, v_b)
  on conflict (school_id, participant_a, participant_b) do nothing;

  select id into v_id from public.conversations
   where school_id = v_school and participant_a = v_a and participant_b = v_b;

  insert into public.conversation_state (conversation_id, profile_id)
  values (v_id, v_uid)
  on conflict (conversation_id, profile_id) do nothing;

  return v_id;
end $$;

grant execute on function public.find_or_create_conversation(uuid) to authenticated;

comment on function public.find_or_create_conversation(uuid) is
  'Opens (or returns the existing) 1:1 conversation with p_other_profile_id, '
  'enforcing the staff-must-be-a-participant safeguarding rule. The only '
  'writer of conversations.participant_a/b — see conversations_insert for the '
  'RLS mirror of this same rule.';


-- -----------------------------------------------------------------------------
-- 5. Delivery / read receipts — privileged writes, same shape as
--    decide_student_leave (0093): the caller's own authorisation is
--    re-checked here rather than relying on a column-permissive UPDATE policy.
-- -----------------------------------------------------------------------------
create or replace function public.mark_conversation_delivered(p_conversation_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id and v_uid in (c.participant_a, c.participant_b)
  ) then
    raise exception 'Not a participant in this conversation';
  end if;

  update public.messages
     set delivered_at = now()
   where conversation_id = p_conversation_id
     and sender_id <> v_uid
     and delivered_at is null;
end $$;

grant execute on function public.mark_conversation_delivered(uuid) to authenticated;

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id and v_uid in (c.participant_a, c.participant_b)
  ) then
    raise exception 'Not a participant in this conversation';
  end if;

  update public.messages
     set delivered_at = coalesce(delivered_at, now()),
         read_at = now()
   where conversation_id = p_conversation_id
     and sender_id <> v_uid
     and read_at is null;

  insert into public.conversation_state (conversation_id, profile_id, last_read_at)
  values (p_conversation_id, v_uid, now())
  on conflict (conversation_id, profile_id) do update set last_read_at = excluded.last_read_at;
end $$;

grant execute on function public.mark_conversation_read(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. Realtime — first consumer in this codebase. `postgres_changes` only fires
--    for tables in the `supabase_realtime` publication; guarded so this
--    migration replays cleanly whether or not that publication exists yet
--    (it does not exist until Realtime is enabled on the project).
-- -----------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'conversations'
    ) then
      execute 'alter publication supabase_realtime add table public.conversations';
    end if;
    if not exists (
      select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages'
    ) then
      execute 'alter publication supabase_realtime add table public.messages';
    end if;
  end if;
end $$;


-- -----------------------------------------------------------------------------
-- 7. Page key — `communication_chat`. Existing system roles get it backfilled
--    here (the 0014/0015 pattern); `seed_school_defaults()` (0009) is left
--    untouched for brand-new schools, same as every page key added since —
--    see its `v_pages` array, which already omits nine of them.
-- -----------------------------------------------------------------------------
insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select r.school_id, r.id, 'communication_chat', true, true, true, true, true
from public.roles r
where r.is_system
on conflict (role_id, page_key) do nothing;


notify pgrst, 'reload schema';
