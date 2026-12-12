-- =============================================================================
-- 0659 — a form's file question may take any kind of file
--
-- 0308 opened `parent-form-uploads` to PDFs, photographs, Word and Excel. A
-- school building a form could not ask for anything else: a PowerPoint for a
-- project, a CSV, a text file, an OpenDocument sheet from a family on a laptop.
-- The bucket refused them after the parent had already picked the file.
--
-- The type list is lifted (`allowed_mime_types = null` means "any"). Which
-- types a QUESTION takes is now the school's choice, made in the builder and
-- stored in `parent_form_questions.settings.accept`; the upload action and the
-- app both enforce it. An empty `accept` — every question written before this —
-- takes any file.
--
-- ── What does NOT change ───────────────────────────────────────────────────
-- The 10 MB ceiling, the bucket staying PRIVATE, and every storage policy 0308
-- and 0395 wrote. A file is only served through a short-lived signed URL to
-- staff of that school or that child's family, from the storage host rather
-- than the app's own origin, so an uploaded HTML or SVG cannot run script
-- against an ERP session.
-- =============================================================================

update storage.buckets
   set allowed_mime_types = null
 where id = 'parent-form-uploads';


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
begin
  if not exists (
    select 1 from storage.buckets
     where id = 'parent-form-uploads'
       and not public
       and allowed_mime_types is null
       and file_size_limit = 10485760
  ) then
    raise exception '0659: parent-form-uploads is not private, any-type and 10 MB';
  end if;
end $$;
