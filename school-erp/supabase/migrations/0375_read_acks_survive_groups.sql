-- =============================================================================
-- 0375 — READ AND DELIVERED ACKS SURVIVE GROUPS.
--
-- `mark_conversation_read` and `mark_conversation_delivered` were written in
-- 0111, when a conversation was exactly two people and membership was two
-- columns on the row: `auth.uid() in (c.participant_a, c.participant_b)`.
--
-- 0116 replaced that pair with `conversation_participants` and dropped both
-- columns. It rewrote every RLS policy that named them — and missed these two
-- functions, because a plpgsql body is not parsed when the column goes: `drop
-- column ... cascade` takes constraints, indexes and policies with it and
-- cannot see inside a function at all. So both have raised
--
--     column c.participant_a does not exist
--
-- on every single call since 0116, and the failure is silent in the way that
-- matters least to a developer and most to a user: sending and receiving work
-- perfectly, so chat LOOKS healthy, but nothing is ever marked read. The unread
-- badge never clears, `conversation_state.last_read_at` is never written, and
-- the ticks on a sent message never turn. Nobody reported it as a bug because
-- "the unread count is wrong" reads as a counting error, not a broken write.
--
-- The participant test becomes `is_conversation_participant()` — the same
-- SECURITY DEFINER helper 0116's policies already use, so there is now ONE
-- statement of "is this caller in this conversation" rather than a copy in
-- every function that happens to need it. Nothing else about either function
-- changes: same signature, same effects, same security posture.
-- =============================================================================

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_conversation_participant(p_conversation_id) then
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

comment on function public.mark_conversation_read is
  'Marks everyone else''s messages in a conversation read for the caller, and stamps their last_read_at. Membership via is_conversation_participant (0375).';


create or replace function public.mark_conversation_delivered(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not public.is_conversation_participant(p_conversation_id) then
    raise exception 'Not a participant in this conversation';
  end if;

  update public.messages
     set delivered_at = now()
   where conversation_id = p_conversation_id
     and sender_id <> v_uid
     and delivered_at is null;
end $$;

comment on function public.mark_conversation_delivered is
  'Marks everyone else''s messages in a conversation delivered to the caller. Membership via is_conversation_participant (0375).';


-- -----------------------------------------------------------------------------
-- Self-verification: no function in `public` may still name a column that
-- 0116 dropped. This is the check that would have caught the original miss,
-- so it is written to fail loudly rather than to pass quietly today.
-- -----------------------------------------------------------------------------
do $$
declare
  v_stale text;
begin
  select string_agg(p.oid::regprocedure::text, ', ')
    into v_stale
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public'
     and p.prosrc ~ 'participant_a|participant_b';

  if v_stale is not null then
    raise exception 'Functions still read the columns 0116 dropped: %', v_stale;
  end if;
end $$;
