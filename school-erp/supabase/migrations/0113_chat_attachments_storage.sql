-- =============================================================================
-- 0113 — Chat attachments: a private storage bucket, RLS'd by conversation
-- membership rather than by the tenant-wide pattern the rest of the app uses
-- today (`staff-docs`/`admission-docs` are public buckets — a known gap noted
-- in the file-management design doc, not a pattern to repeat for something as
-- sensitive as a private message). Signed URLs are generated server-side
-- only (see `queries.ts`'s `createSignedUrl(s)`); `getPublicUrl` is never used
-- for this bucket.
--
-- Path convention: '{school_id}/{conversation_id}/{uuid}.{ext}'. Both segments
-- are re-derived from `conversations` in the policy below rather than trusted
-- from the path alone — the path only has to be unique and predictable enough
-- for the client to construct it before the message row exists.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-attachments',
  'chat-attachments',
  false,
  10485760, -- 10 MB, mirrors MAX_ATTACHMENT_BYTES in src/features/chat/schema.ts
  array[
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'application/pdf', 'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain'
  ]
)
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists chat_attachments_select on storage.objects;
create policy chat_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(name))[2]
        and c.school_id::text = (storage.foldername(name))[1]
        and auth.uid() in (c.participant_a, c.participant_b)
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
        and auth.uid() in (c.participant_a, c.participant_b)
    )
  );

notify pgrst, 'reload schema';
