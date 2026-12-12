-- =============================================================================
-- 0160 — CHAT: a grantable precheck for the messages_insert block clause
-- (0157), so a blocked send fails with a clear, specific message instead of a
-- raw RLS "insufficient_privilege" (42501) surfaced to the user as the
-- generic "You do not have permission to perform this action."
--
-- This matters most for the exact case that motivated it: A blocks B, then
-- A clicks Unblock. `unblockProfile` only ever deletes A's own `chat_blocks`
-- row (RLS on that table is strictly `profile_id = auth.uid()` — a user can
-- never see or touch a block row the *other* party created). If B
-- independently blocked A too, A's unblock still leaves messaging closed,
-- and A has no way to know why — `chat_blocks_select` deliberately hides
-- whether someone else has you blocked. `insertMessage` now calls this first
-- and reports that plainly, rather than attempting the insert and relaying
-- Postgres's opaque privilege error.
-- =============================================================================

create or replace function public.chat_conversation_send_blocked(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.conversations c
    join public.conversation_participants cp
      on cp.conversation_id = c.id and cp.profile_id <> auth.uid()
    where c.id = p_conversation_id
      and c.kind = 'dm'
      and public.chat_is_blocked(auth.uid(), cp.profile_id)
  )
$$;

-- Postgres grants EXECUTE to PUBLIC by default on a new function — revoke
-- that first so this isn't callable by `anon`, then grant only to
-- `authenticated` (it also has to run as authenticated from inside the
-- `messages_insert` RLS policy itself, see 0161 — unlike `chat_is_blocked`,
-- this one is conversation-scoped rather than arbitrary-profile-pair-scoped,
-- so a grant here doesn't reopen the probing concern that keeps
-- `chat_is_blocked` locked down).
revoke all on function public.chat_conversation_send_blocked(uuid) from public, anon;
grant execute on function public.chat_conversation_send_blocked(uuid) to authenticated;

do $$
begin
  if not exists (select 1 from pg_proc where proname = 'chat_conversation_send_blocked') then
    raise exception '0160: chat_conversation_send_blocked was not created';
  end if;
  if not exists (
    select 1 from information_schema.role_routine_grants
     where routine_name = 'chat_conversation_send_blocked' and grantee = 'authenticated'
  ) then
    raise exception '0160: chat_conversation_send_blocked must be granted to authenticated';
  end if;
end $$;

notify pgrst, 'reload schema';
