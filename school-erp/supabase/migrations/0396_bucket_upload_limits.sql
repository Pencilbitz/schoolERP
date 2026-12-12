-- =============================================================================
-- 0396 — The upload limits the application only asked for politely
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- Nine buckets carried `allowed_mime_types = null` and `file_size_limit = null`
-- — any content type, any size:
--
--   student-docs   staff-docs   admission-docs   discipline-attachments
--   visitor-photos   logos   face-captures   inventory-images
--   supplier-attachments
--
-- The application does state its intent, but it states it in client-side
-- JavaScript:
--
--   photo-upload.tsx        MAX_PHOTO_BYTES     5 MB     accept="image/*"
--   documents-panel.tsx     MAX_UPLOAD_BYTES   10 MB     .pdf,.png,.jpg,.webp
--   staff-form.tsx          MAX_DOC_BYTES      10 MB
--   admission portal        MAX_UPLOAD_BYTES   10 MB
--   logo-card.tsx           MAX_BYTES           2 MB     png/jpeg/webp/svg
--   remark-image-board.tsx  MAX_SOURCE_BYTES   30 MB     (compressed before upload)
--
-- Every one of those is a check in the browser, and the browser is not where
-- the upload is authorised. A signed-in user holds the anon key and their own
-- JWT, so they can call the Storage API directly and none of the constants
-- above is consulted. The buckets created from 0150 onwards all set both
-- columns; the earlier ones never did.
--
-- ── What this is not ───────────────────────────────────────────────────────
-- Not a stored-XSS fix. That was tested directly: an HTML file uploaded as
-- `text/html` comes back served as `text/plain`, and an SVG comes back with
-- `Content-Disposition: attachment`. Supabase neutralises both regardless of
-- what the bucket permits, so a browser does not execute an uploaded file. The
-- exposure here is quota and cost — an unbounded upload into a bucket with no
-- ceiling — plus the ordinary hygiene of the database agreeing with the code.
--
-- ── How the numbers were chosen ────────────────────────────────────────────
-- Each ceiling is at or ABOVE the largest value the application itself permits
-- for that bucket, so nothing a screen accepts today can be refused by this.
-- `student-docs` takes 30 MB because the report card's picture commentary reads
-- a 30 MB source before compressing it, and the same bucket holds it.
-- =============================================================================

-- Images only. `image/svg+xml` is included for `logos` alone, because the crest
-- uploader accepts one and schools do supply vector logos; it is safe here
-- because storage serves SVG as an attachment rather than rendering it.
do $$
declare
  v_images  text[] := array['image/png','image/jpeg','image/jpg','image/webp','image/heic','image/gif'];
  v_docs    text[] := array['image/png','image/jpeg','image/jpg','image/webp','image/heic',
                            'application/pdf',
                            'application/msword',
                            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
                            'application/vnd.ms-excel',
                            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'];
  v_mb      bigint := 1024 * 1024;
begin
  -- Documents: photographs AND paperwork live together in these.
  update storage.buckets set allowed_mime_types = v_docs,  file_size_limit = 30 * v_mb where id = 'student-docs';
  update storage.buckets set allowed_mime_types = v_docs,  file_size_limit = 30 * v_mb where id = 'staff-docs';
  update storage.buckets set allowed_mime_types = v_docs,  file_size_limit = 10 * v_mb where id = 'admission-docs';
  update storage.buckets set allowed_mime_types = v_docs,  file_size_limit = 10 * v_mb where id = 'discipline-attachments';

  -- Photographs only.
  update storage.buckets set allowed_mime_types = v_images, file_size_limit = 10 * v_mb where id = 'visitor-photos';
  update storage.buckets set allowed_mime_types = v_images, file_size_limit = 10 * v_mb where id = 'face-captures';
  update storage.buckets set allowed_mime_types = v_images, file_size_limit = 10 * v_mb where id = 'inventory-images';

  -- The crest. Smallest ceiling of the lot, and the only one that takes SVG.
  update storage.buckets
     set allowed_mime_types = v_images || array['image/svg+xml'],
         file_size_limit    = 5 * v_mb
   where id = 'logos';

  -- `supplier-attachments` is deliberately untouched: public, empty, and
  -- referenced by no code at all. See 0395 — it wants dropping, not policing.
end $$;


-- ── Self-check ──────────────────────────────────────────────────────────────
-- Every bucket the product uploads to now states both limits. Prove it, and
-- prove no ceiling landed BELOW what a screen already accepts.

do $$
declare
  v_open text;
  v_small text;
begin
  select string_agg(id, ', ' order by id) into v_open
    from storage.buckets
   where id <> 'supplier-attachments'
     and (allowed_mime_types is null or file_size_limit is null);

  if v_open is not null then
    raise exception '0396 FAILED: bucket(s) still unbounded: %', v_open;
  end if;

  -- The tightest thing the application asks for anywhere is the 2 MB crest, and
  -- the most generous is the 30 MB commentary source. Nothing may sit under its
  -- own screen's allowance.
  select string_agg(id || ' (' || file_size_limit || ')', ', ' order by id) into v_small
    from storage.buckets
   where (id = 'logos'        and file_size_limit < 2  * 1024 * 1024)
      or (id = 'student-docs' and file_size_limit < 30 * 1024 * 1024)
      or (id = 'staff-docs'   and file_size_limit < 10 * 1024 * 1024)
      or (id in ('admission-docs','discipline-attachments')
          and file_size_limit < 10 * 1024 * 1024);

  if v_small is not null then
    raise exception '0396 FAILED: ceiling below what a screen already accepts: %', v_small;
  end if;

  raise notice '0396: every upload bucket states its own type and size limits';
end $$;

notify pgrst, 'reload schema';
