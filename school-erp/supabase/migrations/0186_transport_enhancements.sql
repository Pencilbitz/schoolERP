-- =============================================================================
-- 0186 — TRANSPORT ENHANCEMENTS (NON-GPS)
--
-- Adds support for stop distance, buffer time, stop coordinates, total route distance,
-- driver emergency contact override, and one-time registration fee on transport slabs.
-- =============================================================================

-- 1. Stop enhancements
alter table public.transport_stops
  add column if not exists distance_km numeric(8,2) check (distance_km is null or distance_km >= 0),
  add column if not exists buffer_minutes int check (buffer_minutes is null or buffer_minutes >= 0),
  add column if not exists latitude numeric(10,7),
  add column if not exists longitude numeric(10,7);

-- 2. Route enhancements
alter table public.transport_routes
  add column if not exists total_distance_km numeric(8,2) check (total_distance_km is null or total_distance_km >= 0);

-- 3. Driver enhancements
alter table public.transport_drivers
  add column if not exists emergency_contact text;

-- 4. Fee slab enhancements
alter table public.transport_fee_slabs
  add column if not exists registration_fee numeric(12,2) not null default 0.00 check (registration_fee >= 0);
