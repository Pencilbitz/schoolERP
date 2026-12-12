-- =============================================================================
-- 0658 — A CREST IS KEPT BY ITS PATH, NOT ITS ADDRESS.
--
-- `schools.logo_url` and `schools.photo_url` held what `getPublicUrl()`
-- returned: `https://<project>.supabase.co/storage/v1/object/public/logos/<path>`.
-- The project host is baked into every row. When the database moved from the
-- Sydney project to Mumbai the files were copied across at the same paths, but
-- the rows kept naming Sydney — and once that project was deleted its hostname
-- stopped resolving. Demo's crest broke on every screen while the file sat
-- intact in the new project's bucket.
--
-- ── What changes ───────────────────────────────────────────────────────────
-- The two columns now hold the PATH inside the public `logos` bucket
-- (`<school_id>/logo-<ts>.png`). The application addresses it at read time
-- from its own `NEXT_PUBLIC_SUPABASE_URL` (`src/lib/storage/public.ts`), so the
-- next move of the data needs nothing done to these rows.
--
-- ── Order does not matter ──────────────────────────────────────────────────
-- The resolver accepts both shapes: a stored public-object URL for the `logos`
-- bucket, on any host, is reduced to its path and re-addressed. So the code can
-- ship before this runs, and this can run before the code ships ONLY if the
-- deployed code already carries that resolver — older code hands the column
-- straight to `<img>`, and a bare path there is a broken image. Deploy first.
--
-- A value with a `%` in it is left as a URL: decoding a percent-escape is the
-- one step this regexp cannot do safely, and the resolver handles the URL. A
-- value that is not a `logos` public-object URL at all (a pasted CDN link) is
-- not touched either. Re-running this is a no-op.
--
-- Rows changed when written against the live project: one (DEMO's logo).
-- =============================================================================

update public.schools
   set logo_url = regexp_replace(logo_url, '^https?://[^/]+/storage/v1/object/public/logos/', '')
 where logo_url ~ '^https?://[^/]+/storage/v1/object/public/logos/.'
   and logo_url !~ '%';

update public.schools
   set photo_url = regexp_replace(photo_url, '^https?://[^/]+/storage/v1/object/public/logos/', '')
 where photo_url ~ '^https?://[^/]+/storage/v1/object/public/logos/.'
   and photo_url !~ '%';

comment on column public.schools.logo_url is
  'Path inside the public `logos` bucket (`<school_id>/logo-<ts>.<ext>`), not an address. '
  'Addressed at read time by src/lib/storage/public.ts. Older rows may still hold a full '
  'public-object URL; the resolver accepts both. See 0658.';

comment on column public.schools.photo_url is
  'Path inside the public `logos` bucket, like logo_url. See 0658.';
