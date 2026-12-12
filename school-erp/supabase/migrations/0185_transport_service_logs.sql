-- =============================================================================
-- 0185 — TRANSPORT SERVICE LOGS
--
-- Adds support for vehicle service & maintenance audit logs, repair cost tracking,
-- service station records, and invoice/receipt document attachments.
-- =============================================================================

create table if not exists public.transport_service_logs (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  vehicle_id          uuid references public.transport_vehicles(id) on delete set null,

  log_no              text,
  service_date        date not null default current_date,
  odometer_reading    numeric,
  service_type        text not null check (length(btrim(service_type)) > 0),
  cost                numeric not null check (cost >= 0),
  service_station     text not null check (length(btrim(service_station)) > 0),
  description         text,
  document_url        text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_transport_service_logs_lookup
  on public.transport_service_logs (vehicle_id, service_date desc);

-- RLS
alter table public.transport_service_logs enable row level security;

create policy "Access transport service logs" on public.transport_service_logs
  for all using (school_id = (select school_id from profiles where id = auth.uid()));

drop trigger if exists trg_transport_service_logs_touch on public.transport_service_logs;
create trigger trg_transport_service_logs_touch before update on public.transport_service_logs
  for each row execute function public.touch_updated_at();
