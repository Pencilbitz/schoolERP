-- =============================================================================
-- 0183 — TRANSPORT FUEL LOGS
--
-- Adds support for vehicle fueling audit logs, odometer readings, and refilling cost tracking.
-- =============================================================================

create table if not exists public.transport_fuel_logs (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  vehicle_id          uuid references public.transport_vehicles(id) on delete set null,
  
  fuel_quantity       numeric not null check (fuel_quantity > 0),
  fuel_cost           numeric not null check (fuel_cost >= 0),
  fueling_date        date not null default current_date,
  refill_station      text not null check (length(btrim(refill_station)) > 0),
  odometer_reading    numeric,
  bill_no             text,
  not_documented      boolean not null default false,
  receipt_url         text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create index if not exists idx_transport_fuel_logs_lookup
  on public.transport_fuel_logs (vehicle_id, fueling_date desc);

-- RLS
alter table public.transport_fuel_logs enable row level security;

create policy "Access transport fuel logs" on public.transport_fuel_logs
  for all using (school_id = (select school_id from profiles where id = auth.uid()));

drop trigger if exists trg_transport_fuel_logs_touch on public.transport_fuel_logs;
create trigger trg_transport_fuel_logs_touch before update on public.transport_fuel_logs
  for each row execute function public.touch_updated_at();
