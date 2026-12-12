-- =============================================================================
-- 0117 — Fix "infinite recursion detected in policy for relation
-- conversation_participants", found live while verifying 0116.
--
-- `conversation_participants_select`'s USING clause queried
-- conversation_participants from within conversation_participants' own
-- policy. Postgres's RLS planner refuses that outright — it is not a
-- performance concern, it is a hard error on every read. Every OTHER policy
-- that checked membership via a raw EXISTS against conversation_participants
-- (conversations/messages/conversation_state/message_attachments/
-- storage.objects, all added in 0116) inherited the same failure the moment
-- their subquery had to apply that broken policy to itself.
--
-- The fix is the pattern already used throughout this codebase for exactly
-- this shape of problem — current_school_id(), can_do(), iam.current_staff_id()
-- are all SECURITY DEFINER functions that answer a membership/permission
-- question by reading the table directly, bypassing RLS, rather than a raw
-- subquery that would re-trigger it. is_conversation_participant()/
-- is_conversation_admin() below are the same idea applied to
-- conversation_participants specifically.
-- =============================================================================

create or replace function public.is_conversation_participant(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_participants
    where conversation_id = p_conversation_id and profile_id = auth.uid()
  )
$$;

create or replace function public.is_conversation_admin(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_participants
    where conversation_id = p_conversation_id and profile_id = auth.uid() and role = 'admin'
  )
$$;

grant execute on function public.is_conversation_participant(uuid) to authenticated;
grant execute on function public.is_conversation_admin(uuid) to authenticated;

drop policy if exists conversation_participants_select on public.conversation_participants;
create policy conversation_participants_select on public.conversation_participants for select to authenticated
  using (public.is_conversation_participant(conversation_id));

drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and public.is_conversation_participant(id)
  );

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and public.is_conversation_participant(conversation_id)
  );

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
  );

drop policy if exists conversation_state_insert on public.conversation_state;
create policy conversation_state_insert on public.conversation_state for insert to authenticated
  with check (
    profile_id = auth.uid()
    and public.is_conversation_participant(conversation_id)
  );

drop policy if exists message_attachments_select on public.message_attachments;
create policy message_attachments_select on public.message_attachments for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      where m.id = message_attachments.message_id
        and public.is_conversation_participant(m.conversation_id)
    )
  );

drop policy if exists message_attachments_insert on public.message_attachments;
create policy message_attachments_insert on public.message_attachments for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      where m.id = message_attachments.message_id
        and m.sender_id = auth.uid()
        and public.is_conversation_participant(m.conversation_id)
    )
  );

drop policy if exists chat_attachments_select on storage.objects;
create policy chat_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[2]
        and c.school_id::text = (storage.foldername(name))[1]
        and public.is_conversation_participant(c.id)
    )
  );

drop policy if exists chat_attachments_insert on storage.objects;
create policy chat_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[2]
        and c.school_id::text = (storage.foldername(name))[1]
        and public.is_conversation_participant(c.id)
    )
  );

notify pgrst, 'reload schema';
