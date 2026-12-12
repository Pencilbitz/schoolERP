-- =============================================================================
-- 0386 — CHAT ATTACHMENTS: 10 MB → 50 MB.
--
-- 0113 set the ceiling at 10 MB when the bucket held a scanned form or a photo
-- of a sick note. What a school actually sends a parent is a five-page PDF from
-- a scanner at 300dpi, a video of a sports day, or a phone photograph straight
-- off a modern camera — all of which land between 10 and 40 MB and were
-- refused, with no way for the sender to do anything about it except find
-- another channel. So the ceiling moves to 50 MB, the same as
-- `exam-result-cards` and `library-digital` already use.
--
-- ── Both ends, or neither ──────────────────────────────────────────────────
-- The bucket's `file_size_limit` is the real gate: the upload goes straight
-- from the browser to Storage, so a client-side check that disagrees with it
-- produces the worst failure of the two — a file the composer accepted,
-- uploaded for thirty seconds, and then had refused by a 413 with no sentence
-- attached. `MAX_ATTACHMENT_BYTES` in `features/chat/schema.ts` is the same
-- number and is what the composer refuses on, before the wait.
--
-- ── Why this is not simply "as big as you like" ────────────────────────────
-- Above about 50 MB a browser upload wants to be resumable (TUS) rather than a
-- single PUT, because a dropped connection at 90% starts again from zero — and
-- nothing here is resumable. 50 MB is roughly the largest single request worth
-- asking somebody on a school's connection to sit through.
--
-- The composer also now offers to SHRINK an image before it is sent (a 12 MB
-- phone photograph re-encodes to a few hundred KB with no visible difference at
-- the size a message renders it), so raising the ceiling is not the same as
-- expecting every attachment to use it.
-- =============================================================================

update storage.buckets
   set file_size_limit = 52428800 -- 50 MB, mirrors MAX_ATTACHMENT_BYTES in src/features/chat/schema.ts
 where id = 'chat-attachments';


-- -----------------------------------------------------------------------------
-- Self-verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_limit bigint;
begin
  select file_size_limit into v_limit from storage.buckets where id = 'chat-attachments';

  if v_limit is null then
    raise exception '0386: the chat-attachments bucket is missing, or has no size limit at all';
  end if;

  if v_limit <> 52428800 then
    raise exception '0386: chat-attachments is capped at % bytes, not 50 MB', v_limit;
  end if;

  -- The compressed output is re-encoded as JPEG (lib/images/compress always
  -- is), so that type has to be allow-listed or the Compress button produces a
  -- file the bucket refuses.
  if not exists (
    select 1 from storage.buckets
     where id = 'chat-attachments' and 'image/jpeg' = any(allowed_mime_types)
  ) then
    raise exception '0386: chat-attachments does not allow image/jpeg — compressed images would be refused';
  end if;
end $$;
