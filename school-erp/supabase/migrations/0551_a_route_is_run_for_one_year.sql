-- =============================================================================
-- 0551 — a route is run for one year
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `transport_routes` and `transport_services` were filed under the school and
-- nothing else. A school that created next year found the same routes, the
-- same stops and the same fares waiting in it, and any edit made while
-- preparing next year rewrote the year it was still teaching. There was no
-- way to say "next year the Palladam route ends at the new campus" without
-- ending it today.
--
-- `transport_fee_slabs` is the odd one: 0182 gave it `academic_year_id` and
-- nothing has ever written to it. Every slab in every school carries a null,
-- the save path omits the column, and the reader in `student-fee-data.ts`
-- fetches by `fee_type_id` with `maybeSingle()` — which is not merely
-- unscoped, it is a query that ERRORS the moment a school has two years of
-- fares against one head. The column is backfilled and put to work here.
--
-- ── What does NOT get a year, and why ───────────────────────────────────────
-- Stops, service stops and assignments hang off a route, so the route's year
-- reaches them; a second copy of the answer on each row is a second thing to
-- keep true. Vehicles, drivers, their compliance papers and the fuel and
-- workshop logs stay school-level: a bus is a physical asset with a
-- registration number, and a refill that happened is a fact about the bus, not
-- about the calendar it happened in.
--
-- ── Why the column is nullable ──────────────────────────────────────────────
-- Not every school has an academic session — OAK has none today and still has
-- fee heads — so a not-null column could not be backfilled without inventing a
-- year for them. Null means "not filed under a year yet", exactly as it does
-- for the fee setup 0405 moved, and the application narrows with the same
-- rule: a year selected means that year's rows, no year at all means the rows
-- waiting to be filed under one. See `inFeeYear` / `inTransportYear`.
--
-- ── Why `nulls not distinct` on the uniques ─────────────────────────────────
-- A plain unique index treats every NULL as its own value, so widening
-- `unique (school_id, name)` to include a nullable session would have QUIETLY
-- REMOVED the protection for exactly the schools that have no year: two routes
-- both called "Palladam", both with a null session, would no longer collide.
-- `nulls not distinct` keeps one route per name per school in that case and
-- one per name per YEAR in every other.
--
-- ── Why the composite foreign key ───────────────────────────────────────────
-- A service names a route. With both carrying a year, they can disagree — a
-- 2027-28 service pointed at a 2026-27 route — and nothing in the application
-- would notice, because every screen reads one of the two and trusts the join.
-- `(route_id, academic_session_id)` referencing `(id, academic_session_id)`
-- makes the disagreement unrepresentable rather than merely unlikely.
-- =============================================================================

begin;

-- -----------------------------------------------------------------------------
-- 1. The route belongs to a year.
-- -----------------------------------------------------------------------------

alter table public.transport_routes
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade;

/*
 * The active session, and the newest one only as a fallback.
 *
 * A school with no active year still has routes that must land somewhere, and
 * the newest session by start date is the year those routes were last run in.
 * A school with no session at all keeps its null and is reached by the null
 * branch of the narrowing.
 */
update public.transport_routes r
   set academic_session_id = coalesce(
         (select s.id from public.academic_sessions s
           where s.school_id = r.school_id and s.is_active
           order by s.start_date desc nulls last limit 1),
         (select s.id from public.academic_sessions s
           where s.school_id = r.school_id
           order by s.start_date desc nulls last limit 1)
       )
 where r.academic_session_id is null;

create index if not exists idx_transport_routes_session
  on public.transport_routes (school_id, academic_session_id);

-- The old school-wide uniques, widened to the year.
alter table public.transport_routes
  drop constraint if exists transport_routes_school_id_name_key;

create unique index if not exists uq_transport_routes_year_name
  on public.transport_routes (school_id, academic_session_id, name) nulls not distinct;

drop index if exists public.uq_transport_routes_code;
create unique index if not exists uq_transport_routes_year_code
  on public.transport_routes (school_id, academic_session_id, code) nulls not distinct
  where code is not null;

-- What the service's composite foreign key points at.
create unique index if not exists uq_transport_routes_id_session
  on public.transport_routes (id, academic_session_id) nulls not distinct;

-- -----------------------------------------------------------------------------
-- 2. The service runs in the route's year.
-- -----------------------------------------------------------------------------

alter table public.transport_services
  add column if not exists academic_session_id uuid
    references public.academic_sessions(id) on delete cascade;

update public.transport_services s
   set academic_session_id = r.academic_session_id
  from public.transport_routes r
 where r.id = s.route_id
   and s.academic_session_id is distinct from r.academic_session_id;

create index if not exists idx_transport_services_session
  on public.transport_services (school_id, academic_session_id);

alter table public.transport_services
  drop constraint if exists transport_services_school_id_name_key,
  drop constraint if exists uq_transport_services_code;

create unique index if not exists uq_transport_services_year_name
  on public.transport_services (school_id, academic_session_id, name) nulls not distinct;

create unique index if not exists uq_transport_services_year_code
  on public.transport_services (school_id, academic_session_id, code) nulls not distinct
  where code is not null;

alter table public.transport_services
  drop constraint if exists fk_transport_services_route_year;

alter table public.transport_services
  add constraint fk_transport_services_route_year
  foreign key (route_id, academic_session_id)
  references public.transport_routes (id, academic_session_id)
  on delete cascade;

-- -----------------------------------------------------------------------------
-- 3. The fare slab starts using the column it was given in 0182.
-- -----------------------------------------------------------------------------

update public.transport_fee_slabs f
   set academic_year_id = coalesce(
         (select s.id from public.academic_sessions s
           where s.school_id = f.school_id and s.is_active
           order by s.start_date desc nulls last limit 1),
         (select s.id from public.academic_sessions s
           where s.school_id = f.school_id
           order by s.start_date desc nulls last limit 1)
       )
 where f.academic_year_id is null;

create index if not exists idx_transport_fee_slabs_year
  on public.transport_fee_slabs (school_id, academic_year_id);

-- -----------------------------------------------------------------------------
-- 4. The route-load view carries the year, and counts riders inside it.
-- -----------------------------------------------------------------------------

/*
 * Two changes, and the second is the one that matters.
 *
 * `academic_session_id` is exposed so the Transport Yard can narrow to the year
 * the shell is on — the screen reads this view rather than the table.
 *
 * `riders` now joins the roll. It counted every open assignment on the route's
 * stops, and an assignment points at a `students` row that belongs to ONE year:
 * on a school with two years the bus read as carrying children who had been
 * promoted out of it, and `seats_free` was short by the same number. Before
 * 0551 there was nowhere to state the year a route is run for, so every reader
 * had to restate the count for itself; now the route knows, and the view can
 * answer correctly for anything that reads it — including the API, which has no
 * screen to restate anything.
 *
 * `is not distinct from` rather than `=`: a school with no academic session has
 * a null year on both the route and the roll, and `null = null` is not true —
 * plain equality would report every one of its buses as empty.
 *
 * `academic_session_id` is APPENDED rather than placed beside `school_id` where
 * it belongs: `create or replace view` may add columns at the end and may not
 * insert them, and refuses with 42P16 — "cannot change name of view column" —
 * if you try. Dropping and recreating would take the view's grants and any
 * dependent object with it, which is a real cost for a tidy column order.
 */
create or replace view public.vw_transport_route_load
with (security_invoker = true) as
select
  r.school_id,
  r.id                as route_id,
  r.code,
  r.name              as route_name,
  r.direction,
  r.is_active,
  v.id                as vehicle_id,
  v.registration_no,
  v.capacity,
  btrim(coalesce(d.first_name, '') || ' ' || coalesce(d.last_name, '')) as driver_name,
  d.phone             as driver_phone,
  (select count(*) from public.transport_stops s
    where s.route_id = r.id and s.is_active)::int as stops,
  (select count(*) from public.transport_assignments a
    join public.transport_stops s on s.id = a.stop_id
    join public.students st on st.id = a.student_id
   where s.route_id = r.id and a.ends_on is null
     and st.academic_session_id is not distinct from r.academic_session_id
  )::int as riders,
  case when v.capacity is null or v.capacity = 0 then null
       else v.capacity - (select count(*) from public.transport_assignments a
                            join public.transport_stops s on s.id = a.stop_id
                            join public.students st on st.id = a.student_id
                           where s.route_id = r.id and a.ends_on is null
                             and st.academic_session_id is not distinct from r.academic_session_id
                         )::int
  end                 as seats_free,
  r.academic_session_id
  from public.transport_routes r
  left join public.transport_vehicles v on v.id = r.vehicle_id
  left join public.transport_drivers td on td.id = r.driver_id
  left join public.staff d on d.id = td.staff_id;

comment on view public.vw_transport_route_load is
  'What each route is carrying, against what its bus holds, IN THE ROUTE''S OWN '
  'ACADEMIC YEAR (0551). security_invoker, so a route in-charge sees their routes.';

comment on column public.transport_routes.academic_session_id is
  'The year this route is run for. Null only on a school that has no academic '
  'session at all. Stops, services and assignments inherit it through the route.';

comment on column public.transport_services.academic_session_id is
  'Kept equal to the route''s year by fk_transport_services_route_year.';

-- -----------------------------------------------------------------------------
-- 5. Say so, rather than being believed.
-- -----------------------------------------------------------------------------

do $$
declare
  v_routes_unfiled   int;
  v_services_unfiled int;
  v_slabs_unfiled    int;
  v_disagree         int;
begin
  -- A row is only allowed to be unfiled if its school has no session at all.
  select count(*) into v_routes_unfiled
    from public.transport_routes r
   where r.academic_session_id is null
     and exists (select 1 from public.academic_sessions s where s.school_id = r.school_id);

  select count(*) into v_services_unfiled
    from public.transport_services v
   where v.academic_session_id is null
     and exists (select 1 from public.academic_sessions s where s.school_id = v.school_id);

  select count(*) into v_slabs_unfiled
    from public.transport_fee_slabs f
   where f.academic_year_id is null
     and exists (select 1 from public.academic_sessions s where s.school_id = f.school_id);

  select count(*) into v_disagree
    from public.transport_services v
    join public.transport_routes r on r.id = v.route_id
   where v.academic_session_id is distinct from r.academic_session_id;

  if v_routes_unfiled > 0 or v_services_unfiled > 0 or v_slabs_unfiled > 0 then
    raise exception
      '0551: backfill missed rows — routes %, services %, slabs %',
      v_routes_unfiled, v_services_unfiled, v_slabs_unfiled;
  end if;

  if v_disagree > 0 then
    raise exception '0551: % service(s) disagree with their route''s year', v_disagree;
  end if;

  raise notice '0551 ok — routes, services and fare slabs are filed under a year';
end $$;

commit;
