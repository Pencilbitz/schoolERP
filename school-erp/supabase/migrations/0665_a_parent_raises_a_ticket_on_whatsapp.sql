-- A parent raises a helpdesk ticket on WhatsApp (2026-12-09).
--
-- Once a parent's WhatsApp chat is matched to a school (0661), a school that
-- has switched this on offers a menu: raise a ticket, or message the office.
-- Raising one asks the ticket's fields one message at a time, files it in the
-- school's helpdesk exactly as the parent portal would, and answers with the
-- ticket number and a link. Later replies and status changes on that ticket
-- are sent back to the same WhatsApp chat.
--
--   school_settings.whatsapp_ticket_menu  the school's switch; off by default.
--   tickets.whatsapp_number               the chat a ticket was raised from, and
--                                         where its updates go. Null for every
--                                         ticket not raised on WhatsApp.
--   whatsapp_routing.verified_number      the registered number a parent typed
--                                         to prove their school, when it is not
--                                         the number they are writing from.
--   whatsapp_desk                         where each chat is in the menu. Server
--                                         only; super admins may read it.

begin;

alter table public.school_settings
  add column if not exists whatsapp_ticket_menu boolean not null default false;

comment on column public.school_settings.whatsapp_ticket_menu is
  'Offer parents on WhatsApp a menu to raise a helpdesk ticket (0665).';

alter table public.tickets
  add column if not exists whatsapp_number text;

comment on column public.tickets.whatsapp_number is
  'The WhatsApp number this ticket was raised from; its updates are sent there (0665).';

create index if not exists idx_tickets_whatsapp_number
  on public.tickets (school_id, whatsapp_number)
  where whatsapp_number is not null;

alter table public.whatsapp_routing
  add column if not exists verified_number text;

create table if not exists public.whatsapp_desk (
  from_number  text primary key,
  school_id    uuid not null references public.schools(id) on delete cascade,
  stage        text not null
    check (stage in (
      'menu', 'pick_student', 'pick_queue', 'pick_category',
      'ask_subject', 'ask_description', 'ask_ticket_no', 'chatting', 'closed'
    )),
  -- The ticket being built: student_id, guardian_id, queue_id, category_id, subject.
  draft        jsonb not null default '{}'::jsonb,
  -- The numbered list the parent was last shown: [{id, name}].
  options      jsonb not null default '[]'::jsonb,
  attempts     integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists idx_whatsapp_desk_open
  on public.whatsapp_desk (updated_at)
  where stage in ('menu', 'pick_student', 'pick_queue', 'pick_category', 'ask_subject', 'ask_description', 'ask_ticket_no');

alter table public.whatsapp_desk enable row level security;

drop policy if exists whatsapp_desk_platform_read on public.whatsapp_desk;
create policy whatsapp_desk_platform_read on public.whatsapp_desk
  for select to authenticated
  using ((select public.is_super_admin()));

revoke all on table public.whatsapp_desk from anon, authenticated;
grant select on table public.whatsapp_desk to authenticated;
grant all on table public.whatsapp_desk to postgres, service_role;

commit;
