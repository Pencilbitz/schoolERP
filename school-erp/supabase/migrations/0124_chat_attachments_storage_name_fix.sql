-- =============================================================================
-- 0124 — Fix a silent column-shadowing bug in the chat-attachments storage
-- policies that has blocked every chat attachment upload since 0116.
--
-- 0116 added `conversations.name` (the group title). `chat_attachments_insert`
-- and `chat_attachments_select` (rewritten by both 0116 §5 and 0117) each
-- compare `(storage.foldername(name))[1]`/`[2]` against `conversations.id`/
-- `school_id` inside `exists (select 1 from public.conversations c where ...)`.
-- That `name` is unqualified, and once `conversations` (aliased `c`) gained
-- its own `name` column, Postgres's scoping rules bound it to `c.name` — the
-- conversation's *title* (null for a dm, a short string for a group) —
-- instead of the intended outer `storage.objects.name` (the object's path).
-- `pg_policies` on the live database confirms the compiled expression reads
-- `storage.foldername(c.name)`, not `storage.foldername(name)`.
--
-- The fix: qualify the reference as `objects.name`. `objects` (the last
-- component of `storage.objects`) is always the implicit correlation name
-- for the row a policy is evaluating, and explicit qualification is immune to
-- being shadowed by any column an inner query's own tables happen to add
-- later — the exact failure mode this migration exists to close off for good.
-- =============================================================================

drop policy if exists chat_attachments_select on storage.objects;
create policy chat_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(objects.name))[2]
        and c.school_id::text = (storage.foldername(objects.name))[1]
        and public.is_conversation_participant(c.id)
    )
  );

drop policy if exists chat_attachments_insert on storage.objects;
create policy chat_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(objects.name))[2]
        and c.school_id::text = (storage.foldername(objects.name))[1]
        and public.is_conversation_participant(c.id)
    )
  );

-- -----------------------------------------------------------------------------
-- Self-verification — the compiled expression must reference objects.name,
-- not conversations.name, or this migration did not fix anything.
-- -----------------------------------------------------------------------------
do $$
declare
  v_insert_check text;
  v_select_using text;
begin
  select pg_get_expr(polwithcheck, polrelid) into v_insert_check
    from pg_policy where polname = 'chat_attachments_insert' and polrelid = 'storage.objects'::regclass;
  select pg_get_expr(polqual, polrelid) into v_select_using
    from pg_policy where polname = 'chat_attachments_select' and polrelid = 'storage.objects'::regclass;

  if v_insert_check is null or v_insert_check like '%foldername(c.name)%' then
    raise exception '0124: chat_attachments_insert still shadowed by conversations.name';
  end if;
  if v_select_using is null or v_select_using like '%foldername(c.name)%' then
    raise exception '0124: chat_attachments_select still shadowed by conversations.name';
  end if;
  if v_insert_check not like '%foldername(objects.name)%' then
    raise exception '0124: chat_attachments_insert does not reference objects.name';
  end if;
end $$;

notify pgrst, 'reload schema';
