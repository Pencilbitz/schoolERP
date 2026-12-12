-- Files on WhatsApp, both ways (2026-12-09).
--
-- A parent's photo, document, voice note or video is kept in our own storage
-- (WhatsApp keeps it for a few days only), shown in the school's WhatsApp
-- conversations, and attached to the helpdesk ticket it belongs to. A school
-- sends a file back from the same screen, and a file added to a WhatsApp
-- ticket reaches the parent too.
--
--   whatsapp-media (bucket, private)
--     <school>/in/<inbound id>-<name>   what a parent sent, copied by the webhook
--     held/in/<inbound id>-<name>       the same, before the parent's school is known
--     <school>/out/<random>-<name>      what the school sends; the parent's
--                                       WhatsApp fetches it through a signed link
--   whatsapp_inbound.media       WhatsApp's own description of the file
--   whatsapp_inbound.media_path  our copy, or null
--   whatsapp_inbound.media_error why there is no copy

begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('whatsapp-media', 'whatsapp-media', false, 104857600)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

alter table public.whatsapp_inbound
  add column if not exists media jsonb,
  add column if not exists media_path text,
  add column if not exists media_error text;

-- Reading is by signed links the server makes after checking the row is the
-- school's (RLS on whatsapp_inbound), so there is no select policy. Uploading
-- a file to send is the browser's, into the school's own out/ folder, by
-- somebody who may send messages.
drop policy if exists whatsapp_media_send on storage.objects;
create policy whatsapp_media_send on storage.objects for insert to authenticated
  with check (
    bucket_id = 'whatsapp-media'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (storage.foldername(objects.name))[2] = 'out'
    and (select public.can_access('communication', true))
  );

commit;
