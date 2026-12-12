-- =============================================================================
-- 0184 — TRANSPORT VEHICLE EXTRAS
--
-- Extends the vehicle table with additional telemetry and configuration fields:
-- AC status, GPS parameters, category, and speed limit restrictions.
-- =============================================================================

alter table public.transport_vehicles
  add column if not exists model text,
  add column if not exists category text default 'owned' check (category in ('owned', 'rented')),
  add column if not exists is_ac boolean not null default false,
  add column if not exists gps_enabled boolean not null default false,
  add column if not exists gps_imei text,
  add column if not exists speed_limit int,
  add column if not exists image_url text;

notify pgrst, 'reload schema';
