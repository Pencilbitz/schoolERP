-- =============================================================================
-- 0395 — The storage policies the project move left behind
--
-- ── What happened ──────────────────────────────────────────────────────────
-- The database moved to ap-south-1 on 2026-09-08 by dump and restore. The dump
-- was taken with `--schema=public --schema=iam`, so it never included
-- `storage.objects` — and the RLS POLICIES on that table live there. All 17
-- rows of `storage.buckets` restored; every policy on them did not.
--
-- RLS on `storage.objects` is on by default, so the live database was left with
-- policies for exactly one bucket (`exam-result-cards`, created by 0339 after
-- the move). Every other bucket had none, which means **every client-side
-- upload in the product was refused** — with the raw Postgres sentence "new row
-- violates row-level security policy" shown to whoever pressed the button.
--
-- It hid for three days because READING still worked: buckets list, public URLs
-- resolve, and only writing fails. And it is invisible to any check made with a
-- service-role client, because service role bypasses RLS entirely.
--
-- 0374 restored `student-docs`, 0387 restored `chat-attachments`, and 0394
-- rebuilt the five document buckets school-scoped. This finishes the job.
--
-- Confirmed empty before this ran, by attempting a real upload as a signed-in
-- school administrator against all 17 buckets:
--
--   ok       student-docs, staff-docs, admission-docs,
--            discipline-attachments, visitor-photos, exam-result-cards
--   REFUSED  communication-attachments, face-captures, library-covers,
--            library-digital, parent-form-uploads, transport-docs,
--            bulk-uploads, logos, inventory-images, supplier-attachments
--
-- ── What this restores ─────────────────────────────────────────────────────
-- The seven blocks below are lifted VERBATIM from the migrations that wrote
-- them, so the semantics are the ones the product was built against and not a
-- fresh guess. Where a bucket was redefined more than once — `bulk-uploads` is
-- written four times across 0256, 0257, 0288 and 0290 — the final shape is the
-- one taken.
--
-- `logos` is the exception and is NOT restored verbatim; see its own section.
-- =============================================================================


-- ── communication-attachments (3) ───────────────────────────

drop policy if exists communication_attachments_select on storage.objects;
create policy communication_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'communication-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );
drop policy if exists communication_attachments_insert on storage.objects;
create policy communication_attachments_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'communication-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );
drop policy if exists communication_attachments_delete on storage.objects;
create policy communication_attachments_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'communication-attachments'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );

-- ── face-captures (3) ───────────────────────────────────────

drop policy if exists face_captures_read on storage.objects;
create policy face_captures_read on storage.objects for select to authenticated
  using (bucket_id = 'face-captures' and (select public.can_do('attendance', 'view')));
drop policy if exists face_captures_write on storage.objects;
create policy face_captures_write on storage.objects for insert to authenticated
  with check (bucket_id = 'face-captures' and (select public.can_do('attendance', 'edit')));
drop policy if exists face_captures_delete on storage.objects;
create policy face_captures_delete on storage.objects for delete to authenticated
  using (bucket_id = 'face-captures' and (select public.can_do('attendance', 'edit')));

-- ── library-covers (4) ──────────────────────────────────────

drop policy if exists library_covers_select on storage.objects;
create policy library_covers_select on storage.objects for select to authenticated
  using (
    bucket_id = 'library-covers'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );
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

-- ── library-digital (4) ─────────────────────────────────────

drop policy if exists library_digital_select on storage.objects;
create policy library_digital_select on storage.objects for select to authenticated
  using (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
  );
drop policy if exists library_digital_insert on storage.objects;
create policy library_digital_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );
drop policy if exists library_digital_update on storage.objects;
create policy library_digital_update on storage.objects for update to authenticated
  using (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );
drop policy if exists library_digital_delete on storage.objects;
create policy library_digital_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'library-digital'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('library', true))
  );

-- ── parent-form-uploads (4) ─────────────────────────────────

drop policy if exists parent_form_uploads_select on storage.objects;
create policy parent_form_uploads_select on storage.objects for select to authenticated
  using (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('communication', false))
      or (
        (select public.can_access('parent_forms', false))
        and (storage.foldername(objects.name))[3]::uuid
              = any ((select iam.guardian_student_ids())::uuid[])
      )
    )
  );
drop policy if exists parent_form_uploads_insert on storage.objects;
create policy parent_form_uploads_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('communication', true))
      or (
        (select public.can_access('parent_forms', true))
        and (storage.foldername(objects.name))[3]::uuid
              = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.parent_form_is_open(
               (storage.foldername(objects.name))[2]::uuid))
      )
    )
  );
drop policy if exists parent_form_uploads_update on storage.objects;
create policy parent_form_uploads_update on storage.objects for update to authenticated
  using (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('communication', true))
  );
drop policy if exists parent_form_uploads_delete on storage.objects;
create policy parent_form_uploads_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'parent-form-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('communication', true))
      or (
        (select public.can_access('parent_forms', true))
        and (storage.foldername(objects.name))[3]::uuid
              = any ((select iam.guardian_student_ids())::uuid[])
        and (select public.parent_form_is_open(
               (storage.foldername(objects.name))[2]::uuid))
      )
    )
  );

-- ── transport-docs (4) ──────────────────────────────────────

drop policy if exists transport_docs_select on storage.objects;
create policy transport_docs_select on storage.objects for select to authenticated
  using (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', false))
  );
drop policy if exists transport_docs_insert on storage.objects;
create policy transport_docs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', true))
  );
drop policy if exists transport_docs_update on storage.objects;
create policy transport_docs_update on storage.objects for update to authenticated
  using (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', true))
  );
drop policy if exists transport_docs_delete on storage.objects;
create policy transport_docs_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'transport-docs'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('transport', true))
  );

-- ── bulk-uploads (2) ────────────────────────────────────────

drop policy if exists bulk_uploads_select on storage.objects;
create policy bulk_uploads_select on storage.objects for select to authenticated
  using (
    bucket_id = 'bulk-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('students', false))
      or (select public.can_access('staff', false))
      or (select public.can_access('health', false))
      or (select public.can_access('fees', false))
      or (select public.can_access('transport', false))
    )
  );
drop policy if exists bulk_uploads_insert on storage.objects;
create policy bulk_uploads_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'bulk-uploads'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (
      (select public.can_access('students', true))
      or (select public.can_access('staff', true))
      or (select public.can_access('health', true))
      or (select public.can_access('fees', true))
      or (select public.can_access('transport', true))
    )
  );

-- ── logos ───────────────────────────────────────────────────────────────────
--
-- Deliberately NOT restored as written. 0001 created these four policies as
-- `bucket_id = 'logos'` and nothing else — the same un-scoped shape 0394 had to
-- replace on the document buckets, where it meant any school could write any
-- other school's files. Restoring it verbatim would reintroduce that hole three
-- migrations after closing it.
--
-- Reads stay open. The bucket is public on purpose and must be: a school's
-- crest is drawn on the login page before anybody has signed in, it is listed
-- in `next.config.ts` under `images.remotePatterns`, and it is fetched by the
-- PDF renderer, which sends no cookies. None of those callers has a session to
-- check.
--
-- Writes become school-scoped. Every writer already lays the bucket out as
-- `<school_id>/…` — `logo-card.tsx`, `school-profile-form.tsx` and the report
-- card designer all build `${schoolId}/logo-…` — so the check was available and
-- simply was never made.

drop policy if exists logos_read on storage.objects;
drop policy if exists logos_insert on storage.objects;
drop policy if exists logos_update on storage.objects;
drop policy if exists logos_delete on storage.objects;

create policy logos_read on storage.objects
  for select
  using (bucket_id = 'logos');

create policy logos_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'logos'
    and public.storage_object_school(name) = (select public.current_school_id())
  );

create policy logos_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'logos'
    and public.storage_object_school(name) = (select public.current_school_id())
  )
  with check (
    bucket_id = 'logos'
    and public.storage_object_school(name) = (select public.current_school_id())
  );

create policy logos_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'logos'
    and public.storage_object_school(name) = (select public.current_school_id())
  );

comment on policy logos_insert on storage.objects is
  'A school writes its own crest and nobody else''s. Reads stay open because the '
  'login page, next/image and the PDF renderer all fetch it without a session. '
  'See 0395.';


-- ── Not restored, on purpose ────────────────────────────────────────────────
--
-- `inventory-images` has no policy in any migration and its uploader writes to
-- the bucket ROOT with no school prefix (`lib/supabase/storage.ts`), so there is
-- nothing for a tenancy check to read. Giving it a scoped policy means changing
-- the writer first. The bucket is empty, so nothing is lost by leaving it.
--
-- `supplier-attachments` is an orphan: public, empty, and referenced by no code
-- at all. It should be dropped rather than policed, which is a decision about
-- whether the feature is coming back and not one for a migration to make.
--
-- Both are recorded here so the next person does not have to rediscover them.


-- ── Self-check ──────────────────────────────────────────────────────────────

do $$
declare
  v_missing text;
begin
  select string_agg(b.id, ', ' order by b.id) into v_missing
    from storage.buckets b
   where b.id not in ('inventory-images', 'supplier-attachments')
     and not exists (
       select 1 from pg_policies p
        where p.schemaname = 'storage' and p.tablename = 'objects'
          and p.cmd = 'INSERT'
          and coalesce(p.with_check, '') like '%' || b.id || '%'
     );

  if v_missing is not null then
    raise exception '0395 FAILED: no INSERT policy for bucket(s): %', v_missing;
  end if;

  raise notice '0395: every bucket that carries uploads can be written to again';
end $$;

notify pgrst, 'reload schema';
