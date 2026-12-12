-- A parent reaches SchoolRadar's own support team on WhatsApp (2026-12-09).
--
-- The WhatsApp menu (0665) gains "Talk to SchoolRadar support". Choosing it
-- opens a ticket on the platform support desk (0622) — the desk EduOrbiq's
-- team works from the CRM — with the parent's details in an internal note.
-- Everything the parent writes after that is added to the ticket; every reply
-- the team writes (not an internal note) is sent back to the chat.
--
--   platform_support_tickets.source           'console' or 'whatsapp'
--   platform_support_tickets.whatsapp_number  the chat replies go to
--   platform_support_tickets.requester_phone  shown with the requester
--   platform_support_messages.whatsapp_status 'sent' | 'failed' | 'skipped'
--   platform_support_messages.whatsapp_error  why it was not sent
--   platform_support_messages.crm_notified_at when the CRM told the team
--   whatsapp_desk.stage                       gains 'support', and 'find_student' /
--                                             'verify_guardian': a number the school
--                                             does not have finds the child by
--                                             admission number or name, then proves
--                                             it with the number the school has.

begin;

alter table public.platform_support_tickets
  add column if not exists source text not null default 'console',
  add column if not exists whatsapp_number text,
  add column if not exists requester_phone text;

alter table public.platform_support_tickets drop constraint if exists platform_support_tickets_source_check;
alter table public.platform_support_tickets add constraint platform_support_tickets_source_check
  check (source in ('console', 'whatsapp'));

create index if not exists idx_platform_tickets_whatsapp
  on public.platform_support_tickets (whatsapp_number, created_at desc)
  where whatsapp_number is not null;

alter table public.platform_support_messages
  add column if not exists whatsapp_status text,
  add column if not exists whatsapp_error text,
  add column if not exists crm_notified_at timestamptz;

alter table public.platform_support_messages drop constraint if exists platform_support_messages_whatsapp_status_check;
alter table public.platform_support_messages add constraint platform_support_messages_whatsapp_status_check
  check (whatsapp_status is null or whatsapp_status in ('sent', 'failed', 'skipped'));

-- What the CRM has not yet told the team about.
create index if not exists idx_platform_support_messages_unnotified
  on public.platform_support_messages (created_at)
  where crm_notified_at is null and from_school;

alter table public.whatsapp_desk drop constraint if exists whatsapp_desk_stage_check;
alter table public.whatsapp_desk add constraint whatsapp_desk_stage_check
  check (stage in (
    'menu', 'pick_student', 'pick_queue', 'pick_category',
    'ask_subject', 'ask_description', 'ask_ticket_no', 'find_student', 'verify_guardian',
    'support', 'chatting', 'closed'
  ));

-- The questions the idle sweep closes, now including finding a child.
drop index if exists public.idx_whatsapp_desk_open;
create index if not exists idx_whatsapp_desk_open
  on public.whatsapp_desk (updated_at)
  where stage in ('menu', 'pick_student', 'pick_queue', 'pick_category', 'ask_subject',
                  'ask_description', 'ask_ticket_no', 'find_student', 'verify_guardian');

commit;
