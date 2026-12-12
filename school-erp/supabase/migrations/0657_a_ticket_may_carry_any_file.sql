-- =============================================================================
-- 0657 — a ticket may carry any kind of file
--
-- 0548 opened `helpdesk-attachments` to twelve mime types and 10 MB. In use that
-- list kept refusing what people actually had in hand: a voice note explaining
-- the complaint, a short video of the leaking roof, a zipped set of receipts, a
-- PowerPoint the PTA sent. Each refusal became a phone call to the office, which
-- is the thing the help desk exists to replace.
--
-- So the type list is lifted (`allowed_mime_types = null` means "any") and the
-- ceiling goes to 25 MB, which takes a minute of phone video and still keeps a
-- desk's storage bill bounded.
--
-- ── What does NOT change ───────────────────────────────────────────────────
-- The bucket stays PRIVATE, and every policy 0548 wrote stays exactly as it is:
-- the school is re-derived from the session, the ticket from the path, and the
-- `internal/` folder is still agents-only. A file is only ever served through a
-- short-lived signed URL to someone who can see the ticket, and from the
-- storage host rather than the app's own origin, so an uploaded HTML or SVG
-- page cannot run script against an ERP session.
-- =============================================================================

update storage.buckets
   set allowed_mime_types = null,
       file_size_limit    = 26214400 -- 25 MB
 where id = 'helpdesk-attachments';


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
begin
  if not exists (
    select 1 from storage.buckets
     where id = 'helpdesk-attachments'
       and not public
       and allowed_mime_types is null
       and file_size_limit = 26214400
  ) then
    raise exception '0657: helpdesk-attachments is missing, public, or not widened';
  end if;
end $$;
