-- =============================================================================
-- 0123 — VOICE NOTES: reuses the existing attachment pipeline (0113) end to
-- end — storage bucket, signed URLs, message_attachments, client-side direct
-- upload. The only gap is the bucket's MIME allow-list, which never had an
-- audio entry. `MediaRecorder`'s output MIME varies by browser
-- (audio/webm on Chromium, audio/mp4 on Safari), so all common encodings are
-- allow-listed rather than picking one.
-- =============================================================================

update storage.buckets
   set allowed_mime_types = (
     select array_agg(distinct mime)
       from unnest(
         allowed_mime_types || array['audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg']
       ) as mime
   )
 where id = 'chat-attachments';

notify pgrst, 'reload schema';
