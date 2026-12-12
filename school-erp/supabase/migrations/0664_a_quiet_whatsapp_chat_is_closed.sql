-- =============================================================================
-- 0664 — A QUIET WHATSAPP CHAT IS CLOSED.
--
-- A parent asked "which school?" (0661) who stops answering is now told, after
-- 15 minutes, that the chat is closed (`closeIdleWhatsappChats`, run by the
-- every-minute dispatch sweep). Their next message starts afresh. That needs
-- one more stage.
--
-- The guard index serves the sweep's read: unfinished exchanges, oldest first.
-- =============================================================================

begin;

alter table public.whatsapp_routing drop constraint if exists whatsapp_routing_stage_check;
alter table public.whatsapp_routing add constraint whatsapp_routing_stage_check
  check (stage in ('ask_school', 'ask_number', 'choose_school', 'assigned', 'gave_up', 'closed'));

create index if not exists idx_whatsapp_routing_open
  on public.whatsapp_routing (updated_at)
  where stage in ('ask_school', 'ask_number', 'choose_school');

commit;
