-- 0709 — The WhatsApp menu is on by default (2026-12-10).
--
-- 0665 added the parent's WhatsApp menu (raise a request, check one, message
-- the office, SchoolRadar app help, a different school) switched OFF, so a
-- parent writing in got only "your message has been sent to the office" and
-- never saw the options. It is now on for every school, and for every school
-- added later. A school that does not want it switches it off on
-- Communication → WhatsApp; the code reads a school with no settings row as on.

begin;

alter table public.school_settings
  alter column whatsapp_ticket_menu set default true;

update public.school_settings
   set whatsapp_ticket_menu = true
 where whatsapp_ticket_menu = false;

commit;
