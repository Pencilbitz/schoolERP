-- =============================================================================
-- 0220 — LIBRARY MANAGEMENT: cover & attachment storage (brief §5.13).
--
-- L2 (0207) left `cover_image_url` as a plain text field — "a school pastes a
-- link rather than uploading a file" — and explicitly deferred real file
-- storage. 0219 added `library_books.attachments jsonb`; this adds the bucket
-- those paths point into.
--
-- Same playbook as 0150 (communication attachments) and 0218 (digital
-- library): a PRIVATE bucket, objects keyed `{school_id}/{uuid}.{ext}`, the
-- school segment re-derived from the session in the policy rather than trusted
-- from the path, and the ROW stores the path (a signed URL is minted per
-- view). Every reference is written `objects.name` (0124's shadowing lesson).
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'library-covers',
  'library-covers',
  false,
  10485760, -- 10 MB — a cover scan or an invoice PDF, not a video
  array[
    'image/png', 'image/jpeg', 'image/webp',
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Read: anyone in the school (staff screens, and Book 360°). A signed URL is
-- minted server-side after the row's own RLS has been checked.
drop policy if exists library_covers_select on storage.objects;
create policy library_covers_select on storage.objects for select to authenticated
  using (
    bucket_id = 'library-covers'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );

-- Write: staff with the `library` edit grant.
drop policy if exists library_covers_insert on storage.objects;
create policy library_covers_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'library-covers'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );

drop policy if exists library_covers_update on storage.objects;
create policy library_covers_update on storage.objects for update to authenticated
  using (
    bucket_id = 'library-covers'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );

drop policy if exists library_covers_delete on storage.objects;
create policy library_covers_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'library-covers'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );

do $$
declare v_public boolean;
begin
  select public into v_public from storage.buckets where id = 'library-covers';
  if v_public is null then
    raise exception '0220: library-covers bucket was not created';
  end if;
  if v_public then
    raise exception '0220: library-covers bucket is PUBLIC';
  end if;
  if not exists (
    select 1 from pg_policies where tablename = 'objects' and policyname = 'library_covers_select'
  ) then
    raise exception '0220: library_covers_select policy missing';
  end if;
  raise notice '0220: verified — private library-covers bucket + school-scoped policies';
end $$;

notify pgrst, 'reload schema';
