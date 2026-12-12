-- =============================================================================
-- 0387 — the chat bucket's storage policies, which the move to Mumbai left
-- behind.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- On 2026-09-08 the project moved region by dump and restore. `storage.buckets`
-- is a table and its rows came across; the POLICIES did not, because they live
-- on `storage.objects` in the `storage` schema, which a
-- `--schema=public --schema=iam` dump never touched. 0374 restored
-- `student-docs` and said, in its own header, that the rest still needed the
-- same treatment one file at a time. This is chat's.
--
-- Until now, **every attachment sent in chat has been refused** — a photo, a
-- PDF, a voice note — with
--
--     new row violates row-level security policy
--
-- from the Storage API, on a table nobody named. It hid for a week because
-- reading still worked perfectly: old attachments list, signed URLs resolve,
-- and only WRITING fails. It surfaced now because the composer stopped
-- throwing that away into a toast: an optimistic bubble that fails stays on
-- screen saying "Not sent", with the reason under it.
--
-- ── Verbatim, not re-derived ───────────────────────────────────────────────
-- Both blocks are copies of the latest migration that owns them — `select`
-- from 0156 (which widened it for monitors), `insert` from 0124 (which fixed
-- the `objects.name` shadowing). Re-deriving them from memory is how a
-- restored policy ends up subtly different from the one the rest of the
-- product was written against.
--
-- Note `objects.name`, never a bare `name`: `conversations` has had its own
-- `name` column since 0116, and inside this EXISTS an unqualified `name`
-- silently binds to the conversation's title instead of the object's path.
-- That bug has been fixed once already (0124) and this is exactly the kind of
-- copy that would reintroduce it.
-- =============================================================================

drop policy if exists chat_attachments_select on storage.objects;
create policy chat_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(objects.name))[2]
        and c.school_id::text = (storage.foldername(objects.name))[1]
        and (public.is_conversation_participant(c.id) or public.is_conversation_monitor(c.id))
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

-- Deliberately no UPDATE and no DELETE policy, exactly as 0113 left it. An
-- attachment is part of a message, and a message is withdrawn through
-- `delete_message_for_everyone` — which nulls the body and leaves the object
-- unreferenced — not by reaching into the bucket. A monitor gets the read and
-- nothing else, the same everywhere else in 0156.


-- -----------------------------------------------------------------------------
-- Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'chat_attachments_insert'
  ) then
    raise exception '0387: chat_attachments_insert was not created — uploads are still refused';
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'chat_attachments_select'
  ) then
    raise exception '0387: chat_attachments_select was not created';
  end if;

  -- 0124's bug, guarded for the third time: an unqualified `name` inside the
  -- EXISTS binds to conversations.name and the path check silently passes for
  -- every object.
  if exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname in ('chat_attachments_select', 'chat_attachments_insert')
       and coalesce(qual, '') || coalesce(with_check, '') ilike '%foldername(c.name)%'
  ) then
    raise exception '0387: a chat storage policy is shadowed by conversations.name again';
  end if;

  -- A monitor reads; a monitor never writes. Same invariant 0156 and 0383 both
  -- assert for `messages`.
  if exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects'
       and policyname = 'chat_attachments_insert'
       and with_check ilike '%is_conversation_monitor%'
  ) then
    raise exception '0387: chat_attachments_insert must never admit a monitor';
  end if;
end $$;

notify pgrst, 'reload schema';
