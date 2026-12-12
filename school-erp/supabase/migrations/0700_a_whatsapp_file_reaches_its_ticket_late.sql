-- A parent's WhatsApp file that could not be downloaded when they raised a
-- ticket used to be left off the ticket for good. Now the message remembers
-- which ticket it belongs to, and is attached the moment the file arrives
-- (after a Meta media token is saved, or on "Try again").

alter table public.whatsapp_inbound
  add column if not exists ticket_id uuid references public.tickets(id) on delete set null,
  add column if not exists ticket_attached_at timestamptz;

create index if not exists idx_whatsapp_inbound_ticket_pending
  on public.whatsapp_inbound (ticket_id)
  where ticket_id is not null and ticket_attached_at is null;

comment on column public.whatsapp_inbound.ticket_id is
  'The helpdesk ticket this file was sent for (0700). Attached when the file is in our storage.';
comment on column public.whatsapp_inbound.ticket_attached_at is
  'When the file was copied onto the ticket (0700). Null while it waits for the download.';
