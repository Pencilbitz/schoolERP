-- =============================================================================
-- 0661 — A PARENT IS ASKED WHICH SCHOOL.
--
-- Every school on the shared WhatsApp account shares one number, so a message
-- from a parent the platform has never written to belongs to no school yet.
-- `/api/messaging/springedge-whatsapp` now works it out (`whatsapp-routing.ts`):
--
--   • silently, when the number is a guardian's at exactly one school, or a
--     school wrote to it recently;
--   • by asking, otherwise: which of the schools it is registered at, or the
--     school's name and then the mobile number registered with that school,
--     which is the verification. Nothing is assigned on a name alone.
--
-- Until then the parent's messages are kept with NO school. Tenant RLS (0660)
-- matches `school_id` to the reader's school, so an unassigned message is
-- visible to no school at all; on assignment it is filed under that one.
--
-- `whatsapp_routing` remembers where each number is in that exchange, and the
-- school it settled on. Service role only: it is the platform's bookkeeping,
-- and it would tell any reader which schools a number belongs to.
-- =============================================================================

begin;

alter table public.whatsapp_inbound alter column school_id drop not null;

comment on column public.whatsapp_inbound.school_id is
  'Null until the parent''s school is known (0661). No school can read a null row.';

create index if not exists idx_whatsapp_inbound_unassigned
  on public.whatsapp_inbound (from_number, received_at desc)
  where school_id is null;

create table if not exists public.whatsapp_routing (
  -- The parent's WhatsApp number, digits with country code.
  from_number          text primary key,
  -- ask_school → ask_number → assigned, or choose_school when the number is
  -- registered at several schools; gave_up after three failed attempts.
  stage                text not null
    check (stage in ('ask_school', 'ask_number', 'choose_school', 'assigned', 'gave_up')),
  -- The schools still in question, in the order they were offered.
  candidate_school_ids uuid[] not null default '{}',
  school_id            uuid references public.schools(id) on delete set null,
  attempts             integer not null default 0,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);

alter table public.whatsapp_routing enable row level security;

drop policy if exists whatsapp_routing_platform_read on public.whatsapp_routing;
create policy whatsapp_routing_platform_read on public.whatsapp_routing
  for select to authenticated
  using ((select public.is_super_admin()));

revoke all on table public.whatsapp_routing from anon, authenticated;
grant select on table public.whatsapp_routing to authenticated;
grant all on table public.whatsapp_routing to postgres, service_role;

commit;
