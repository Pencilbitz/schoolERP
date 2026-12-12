-- =============================================================================
-- 0182 — TRANSPORT EXTENSIONS: services, compliance, trips, attendance, and fee slabs.
--
-- TR-2 of Phase 8. Extends the foundation set in 0120 to support operational
-- services, bus compliance tracking, daily trips, boarding attendance, and
-- pro-rata transport billing configurations.
-- =============================================================================

/* -------------------------------------------------------------------------- */
-- 1. Services: Routes subdivided by shifts and applicable days
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_services (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  route_id         uuid not null references public.transport_routes(id) on delete cascade,

  code             text,
  name             text not null check (length(btrim(name)) > 0),
  shift            text not null check (shift in ('morning', 'afternoon', 'evening')),
  applicable_days  text[] not null default array['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']::text[],
  
  is_active        boolean not null default true,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (school_id, name),
  constraint uq_transport_services_code unique (school_id, code)
);

create index if not exists idx_transport_services_route
  on public.transport_services (route_id);

drop trigger if exists trg_transport_services_touch on public.transport_services;
create trigger trg_transport_services_touch before update on public.transport_services
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 2. Service Stops: The sequence and timing of stops for a specific service
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_service_stops (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  service_id   uuid not null references public.transport_services(id) on delete cascade,
  stop_id      uuid not null references public.transport_stops(id) on delete cascade,

  sequence_no  int not null check (sequence_no > 0),
  pickup_time  time,
  drop_time    time,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (service_id, stop_id),
  unique (service_id, sequence_no)
);

drop trigger if exists trg_transport_service_stops_touch on public.transport_service_stops;
create trigger trg_transport_service_stops_touch before update on public.transport_service_stops
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 3. Service Assignments: Buses, drivers, and attendants assigned with history
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_service_assignments (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  service_id          uuid not null references public.transport_services(id) on delete cascade,

  vehicle_id          uuid references public.transport_vehicles(id) on delete set null,
  driver_id           uuid references public.transport_drivers(id) on delete set null,
  attendant_id        uuid references public.transport_drivers(id) on delete set null,

  effective_from      date not null default current_date,
  effective_to        date,

  is_substitution     boolean not null default false,
  substitution_reason text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint transport_service_assignments_dates
    check (effective_to is null or effective_to >= effective_from)
);

create index if not exists idx_transport_service_assignments_lookup
  on public.transport_service_assignments (service_id, effective_from desc);

drop trigger if exists trg_transport_service_assignments_touch on public.transport_service_assignments;
create trigger trg_transport_service_assignments_touch before update on public.transport_service_assignments
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 4. Compliance Documents: Bus or driver certificates and license metadata
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_compliance_documents (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,

  owner_type      text not null check (owner_type in ('vehicle', 'driver')),
  owner_id        uuid not null, -- references vehicle id or driver id

  document_type   text not null check (document_type in (
    'rc', 'insurance', 'fitness', 'pollution', 'route_permit', 'road_tax',
    'driving_license', 'police_verification', 'medical_fitness'
  )),
  document_number text not null check (length(btrim(document_number)) > 0),
  issue_date      date not null,
  expiry_date     date not null,

  status          text not null default 'valid' check (status in ('valid', 'expiring_soon', 'expired')),

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  unique (school_id, owner_type, owner_id, document_type),
  constraint transport_compliance_dates check (expiry_date >= issue_date)
);

drop trigger if exists trg_transport_compliance_docs_touch on public.transport_compliance_documents;
create trigger trg_transport_compliance_docs_touch before update on public.transport_compliance_documents
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 5. Compliance Document Versions: File storage urls and renewal history
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_compliance_document_versions (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  document_id     uuid not null references public.transport_compliance_documents(id) on delete cascade,

  document_number text not null check (length(btrim(document_number)) > 0),
  issue_date      date not null,
  expiry_date     date not null,
  file_url        text not null check (length(btrim(file_url)) > 0),

  uploaded_by     uuid references public.profiles(id) on delete set null,
  notes           text,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint transport_version_dates check (expiry_date >= issue_date)
);

drop trigger if exists trg_transport_compliance_versions_touch on public.transport_compliance_document_versions;
create trigger trg_transport_compliance_versions_touch before update on public.transport_compliance_document_versions
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 6. Fee Slabs: Maps zones or routes to billing configurations
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_fee_slabs (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  fee_type_id      uuid references public.fee_types(id) on delete cascade,

  route_id         uuid references public.transport_routes(id) on delete cascade,
  amount           numeric(12, 2) not null check (amount >= 0),
  academic_year_id uuid references public.academic_sessions(id) on delete cascade,
  effective_from   date not null default current_date,
  installment_type text not null check (installment_type in ('monthly', 'term', 'annual')),

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (school_id, fee_type_id, route_id, academic_year_id)
);

drop trigger if exists trg_transport_fee_slabs_touch on public.transport_fee_slabs;
create trigger trg_transport_fee_slabs_touch before update on public.transport_fee_slabs
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 7. Trips: Execution of services on dates
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_trips (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  service_id uuid not null references public.transport_services(id) on delete cascade,

  vehicle_id uuid references public.transport_vehicles(id) on delete set null,
  driver_id  uuid references public.transport_drivers(id) on delete set null,

  trip_date  date not null default current_date,
  start_time timestamptz,
  end_time   timestamptz,

  status     text not null default 'scheduled' check (status in ('scheduled', 'started', 'completed', 'cancelled')),

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_transport_trips_schedule
  on public.transport_trips (school_id, trip_date, status);

drop trigger if exists trg_transport_trips_touch on public.transport_trips;
create trigger trg_transport_trips_touch before update on public.transport_trips
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 8. Attendance: Scan-in and scan-out records for students on trips
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_attendance (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  trip_id     uuid not null references public.transport_trips(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  stop_id     uuid not null references public.transport_stops(id) on delete cascade,

  event_type  text not null check (event_type in ('board', 'deboard')),
  scan_method text not null check (scan_method in ('rfid', 'biometric', 'app')),
  scanned_at  timestamptz not null default now(),

  created_at  timestamptz not null default now(),

  unique (trip_id, student_id, event_type)
);

/* -------------------------------------------------------------------------- */
-- 9. Missed Pickup Alerts: Grace period checks leading to notifications
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_missed_pickup_alerts (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  trip_id       uuid not null references public.transport_trips(id) on delete cascade,
  student_id    uuid not null references public.students(id) on delete cascade,
  stop_id       uuid not null references public.transport_stops(id) on delete cascade,

  alert_sent_at timestamptz not null default now(),
  status        text not null default 'pending' check (status in ('pending', 'resolved')),
  resolved_at   timestamptz,
  resolved_by   uuid references public.profiles(id) on delete set null,
  notes         text,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (trip_id, student_id)
);

drop trigger if exists trg_transport_missed_alerts_touch on public.transport_missed_pickup_alerts;
create trigger trg_transport_missed_alerts_touch before update on public.transport_missed_pickup_alerts
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
-- 10. Enable Row Level Security (RLS) on all tables
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('transport_services', 'transport');
select public.apply_tenant_rls('transport_service_stops', 'transport');
select public.apply_tenant_rls('transport_service_assignments', 'transport');
select public.apply_tenant_rls('transport_compliance_documents', 'transport');
select public.apply_tenant_rls('transport_compliance_document_versions', 'transport');
select public.apply_tenant_rls('transport_fee_slabs', 'transport');
select public.apply_tenant_rls('transport_trips', 'transport');
select public.apply_tenant_rls('transport_attendance', 'transport');
select public.apply_tenant_rls('transport_missed_pickup_alerts', 'transport');

notify pgrst, 'reload schema';
