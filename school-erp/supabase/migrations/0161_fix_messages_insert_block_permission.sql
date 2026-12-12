-- =============================================================================
-- 0161 — fix: `messages_insert` (0157) has been rejecting every DM send.
--
-- 0157 revoked EXECUTE on `chat_is_blocked` from authenticated/anon/public
-- ("definer-only caller", to stop probing arbitrary profile pairs for a
-- block relationship) and then called it directly inside the
-- `messages_insert` policy's WITH CHECK. That doesn't work: a `security
-- definer` function only elevates privileges *inside its own body* — a
-- caller still needs EXECUTE just to invoke it at all, and an RLS policy's
-- WITH CHECK expression runs as the querying role (`authenticated`), not as
-- a definer context. So every insert into `messages` for a `kind = 'dm'`
-- conversation has been hitting "permission denied for function
-- chat_is_blocked" (42501) since 0157 — with or without an actual block in
-- place. Group sends were unaffected (that branch is skipped for
-- kind <> 'dm').
--
-- `find_or_create_conversation` (also 0157) never hit this: it's itself
-- `security definer`, so its own internal call to `chat_is_blocked` runs as
-- the function owner, which does have rights on everything. That's why
-- blocking a *new* DM worked while sending in an *existing* one didn't.
--
-- 0160 already built the right shape for this — a conversation-scoped,
-- security-definer, authenticated-grantable wrapper
-- (`chat_conversation_send_blocked`) that only ever answers "is *this*
-- conversation blocked", never "does A block B" for arbitrary profiles — so
-- swap the policy to call that instead of `chat_is_blocked` directly. The
-- probing concern 0157 was guarding against still holds; this file just
-- moves the check to a callable it already has.
-- =============================================================================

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
    and not public.chat_conversation_send_blocked(messages.conversation_id)
  );

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_insert'
       and with_check ilike '%chat_conversation_send_blocked%'
  ) then
    raise exception '0161: messages_insert was not repointed at chat_conversation_send_blocked';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_insert'
       and with_check ilike '%chat_is_blocked%'
  ) then
    raise exception '0161: messages_insert still calls chat_is_blocked directly';
  end if;
end $$;

notify pgrst, 'reload schema';
