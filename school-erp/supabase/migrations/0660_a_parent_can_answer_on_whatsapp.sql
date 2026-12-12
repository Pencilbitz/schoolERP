-- =============================================================================
-- 0660 — A PARENT CAN ANSWER ON WHATSAPP.
--
-- WhatsApp sent through Spring Edge (2026-12-09) comes back two ways on the
-- webhook `/api/messaging/springedge-whatsapp`: status updates for what the
-- school sent, and the messages parents send in reply. This keeps both.
--
--   • `message_log.read_at`: WhatsApp says when a message was READ as well as
--     delivered. `delivered_at` (0633) keeps meaning "arrived"; this is the
--     blue tick beside it. Null on every other channel.
--   • `whatsapp_inbound`: one row per message a parent sent the school, shown
--     beside what the school sent them on /communication/whatsapp.
--
-- Rows are written by the webhook with the service role only, as `message_log`
-- is (0051), and read under the same permission (`communication.notices`).
-- =============================================================================

begin;

alter table public.message_log add column if not exists read_at timestamptz;

comment on column public.message_log.read_at is
  'WhatsApp only: when the recipient opened it (Meta status "read"). 0660.';

create table if not exists public.whatsapp_inbound (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  -- WhatsApp's id for the message. Unique, so a webhook retried after a
  -- timeout stores it once.
  wa_message_id       text not null unique,
  -- The sender's WhatsApp number, digits only, with country code: 919876543210.
  from_number         text not null,
  -- The profile name the sender set in WhatsApp, if the webhook carried one.
  contact_name        text,
  -- text, image, document, button, interactive, …
  message_type        text not null,
  -- The text, a caption, or a button's title. Null for media with no caption.
  body                text,
  -- Spring Edge's media id, for an image or document sent in.
  media_id            text,
  -- The `wamid` of the school's message this answers, when the parent used Reply.
  in_reply_to         text,
  -- Which sending number it arrived on.
  phone_number_id     text,
  received_at         timestamptz not null,
  created_at          timestamptz not null default now()
);

create index if not exists idx_whatsapp_inbound_school_time
  on public.whatsapp_inbound (school_id, received_at desc);

create index if not exists idx_whatsapp_inbound_school_number
  on public.whatsapp_inbound (school_id, from_number, received_at desc);

-- The scope row goes in BEFORE `apply_tenant_rls`, which reads it (0073).
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('whatsapp_inbound', 'communication.notices',
   'WhatsApp messages parents sent the school. Written server-side by the service role.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('whatsapp_inbound', 'communication');

grant all on table public.whatsapp_inbound to postgres, anon, authenticated, service_role;

commit;
