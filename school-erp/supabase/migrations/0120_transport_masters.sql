-- =============================================================================
-- 0120 — TRANSPORT: vehicles, routes, stops, and who rides.
--
-- TR-1 of Phase 8. Nothing existed before this: no table, no page key, no
-- route. The only mentions of transport in the codebase were two comments in
-- the fee module using it as the example of a fee that is recurring AND
-- optional — which turns out to be the most important sentence anyone had
-- written about it, for the reason below.
--
-- ── The one design decision worth arguing about ───────────────────────────
-- A bus fare depends on how far the child travels, and this product already has
-- a complete billing machine: fee types, structures, instalments, concessions,
-- challans, receipts, refunds. The tempting shortcut is to put a `fare` column
-- on the stop and raise charges from the transport module. That builds a second
-- billing path — with its own concessions, its own instalments and its own
-- rounding — that will disagree with the first one within a term.
--
-- So a stop does not carry money. It names a `fee_type`: the school creates
-- "Transport Zone A", "Zone B", "Zone C" as fee heads, prices them in the
-- ordinary fee structure, and each stop says which zone it is in. Transport
-- decides WHO pays WHICH slab; fees decides what a slab costs and how it is
-- collected. Neither reimplements the other.
--
-- ── Why the assignment is the opt-in ──────────────────────────────────────
-- `FeeNature` has said `optional` since 0044 and nothing in the product could
-- say which children opted in — there is no per-student opt-in table anywhere.
-- A transport assignment is exactly that statement: this child rides, from this
-- stop, in this direction, between these dates. It is the missing half of
-- "optional", and it is why the assignment carries dates rather than being a
-- flag.
--
-- ── Why a driver is not a table of names ──────────────────────────────────
-- A driver is an employee: they have a phone number, an address, a salary and
-- an exit date, and all of that already lives in `staff`. A second list of
-- people would go stale the day somebody leaves. What is NOT in `staff` is the
-- licence and its expiry, so that is what this adds, hanging off the staff row.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The vehicle                                                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_vehicles (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,

  registration_no  text not null check (length(btrim(registration_no)) > 0),
  name             text,
  make_model       text,
  capacity         int check (capacity is null or capacity > 0),

  /**
   * The three certificates that make a bus legal to carry children in India,
   * and the three a school is asked for after an accident. Dates rather than
   * booleans: "valid" is a question about today, and a boolean answers it
   * wrongly from the moment it is set.
   */
  fitness_expiry   date,
  insurance_expiry date,
  permit_expiry    date,
  pollution_expiry date,

  is_active        boolean not null default true,
  notes            text,

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  unique (school_id, registration_no)
);

create index if not exists idx_transport_vehicles_school
  on public.transport_vehicles (school_id, is_active);

drop trigger if exists trg_transport_vehicles_touch on public.transport_vehicles;
create trigger trg_transport_vehicles_touch before update on public.transport_vehicles
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. The driver — a member of staff who may drive                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_drivers (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  -- Not a copy of a person. The name, the phone and the exit date stay in
  -- `staff`, so a driver who leaves stops being a driver without a second edit.
  staff_id       uuid not null references public.staff(id) on delete cascade,

  licence_no     text not null check (length(btrim(licence_no)) > 0),
  licence_expiry date,
  /** Conductor, attendant, helper — the second adult the law asks for. */
  is_attendant   boolean not null default false,

  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (school_id, staff_id)
);

create index if not exists idx_transport_drivers_school
  on public.transport_drivers (school_id, is_active);

drop trigger if exists trg_transport_drivers_touch on public.transport_drivers;
create trigger trg_transport_drivers_touch before update on public.transport_drivers
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. The route                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_routes (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,

  code         text,
  name         text not null check (length(btrim(name)) > 0),

  vehicle_id   uuid references public.transport_vehicles(id) on delete set null,
  driver_id    uuid references public.transport_drivers(id) on delete set null,
  attendant_id uuid references public.transport_drivers(id) on delete set null,

  /**
   * Most schools run the same route both ways and some run only one. Stored so
   * a morning-only route does not silently offer a drop stop nobody serves.
   */
  direction    text not null default 'both'
                 check (direction in ('pickup', 'drop', 'both')),

  is_active    boolean not null default true,
  notes        text,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (school_id, name)
);

create unique index if not exists uq_transport_routes_code
  on public.transport_routes (school_id, code) where code is not null;

create index if not exists idx_transport_routes_school
  on public.transport_routes (school_id, is_active);

drop trigger if exists trg_transport_routes_touch on public.transport_routes;
create trigger trg_transport_routes_touch before update on public.transport_routes
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. The stop — and the fare slab it belongs to                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_stops (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  route_id     uuid not null references public.transport_routes(id) on delete cascade,

  name         text not null check (length(btrim(name)) > 0),
  landmark     text,
  /** Where it comes in the run, and therefore the order the list is read in. */
  sequence_no  int not null check (sequence_no > 0),

  pickup_time  time,
  drop_time    time,

  /**
   * The fare SLAB, not the fare.
   *
   * See the header: money lives in the fee module. The school prices "Transport
   * Zone B" once, in the ordinary fee structure, with its own instalments and
   * concessions — and every stop in zone B points at it. Nullable, because a
   * school may add its stops before it has decided its zones, and a stop with
   * no slab is a stop nobody is billed for rather than a stop that cannot exist.
   */
  fee_type_id  uuid references public.fee_types(id) on delete set null,

  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- Two stops cannot share a place in the run, or the list has no order.
  unique (route_id, sequence_no)
);

create index if not exists idx_transport_stops_route
  on public.transport_stops (route_id, sequence_no);

drop trigger if exists trg_transport_stops_touch on public.transport_stops;
create trigger trg_transport_stops_touch before update on public.transport_stops
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 5. Who rides                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_assignments (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,
  stop_id     uuid not null references public.transport_stops(id) on delete cascade,

  -- Denormalised for scoping, the same shape `exam_marks` uses.
  class_id    uuid references public.classes(id) on delete set null,
  section_id  uuid references public.sections(id) on delete set null,

  direction   text not null default 'both'
                check (direction in ('pickup', 'drop', 'both')),

  /**
   * A child joins the bus in July and leaves it in December, and the school
   * bills for those months and not the rest. Dates, not a flag — a flag cannot
   * answer "was this child on the bus in September" three months later, which
   * is the question a fee dispute turns on.
   */
  starts_on   date not null default current_date,
  ends_on     date,

  notes       text,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint transport_assignments_dates_ordered
    check (ends_on is null or ends_on >= starts_on)
);

/**
 * One live assignment per child per direction.
 *
 * A child cannot be picked up from two stops on the same morning. Ended
 * assignments are history and may overlap freely with each other — it is only
 * the open ones that must not collide.
 */
create unique index if not exists uq_transport_assignments_live
  on public.transport_assignments (student_id, direction) where ends_on is null;

create index if not exists idx_transport_assignments_stop
  on public.transport_assignments (stop_id) where ends_on is null;
create index if not exists idx_transport_assignments_scope
  on public.transport_assignments (class_id, section_id);

create or replace function public.sync_transport_assignment_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select s.class_id, s.section_id into new.class_id, new.section_id
    from public.students s where s.id = new.student_id;
  return new;
end $$;

drop trigger if exists trg_transport_assignments_scope on public.transport_assignments;
create trigger trg_transport_assignments_scope
  before insert or update of student_id on public.transport_assignments
  for each row execute function public.sync_transport_assignment_scope();

drop trigger if exists trg_transport_assignments_touch on public.transport_assignments;
create trigger trg_transport_assignments_touch before update on public.transport_assignments
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 6. What a route is carrying                                                */
/* -------------------------------------------------------------------------- */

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
   where s.route_id = r.id and a.ends_on is null)::int as riders,
  /**
   * Riders against capacity, which is the number a transport in-charge is
   * actually looking for. Null rather than zero when a vehicle has no capacity
   * recorded: "unknown" and "none free" are different answers.
   */
  case when v.capacity is null or v.capacity = 0 then null
       else v.capacity - (select count(*) from public.transport_assignments a
                            join public.transport_stops s on s.id = a.stop_id
                           where s.route_id = r.id and a.ends_on is null)::int
  end                 as seats_free
  from public.transport_routes r
  left join public.transport_vehicles v on v.id = r.vehicle_id
  left join public.transport_drivers td on td.id = r.driver_id
  left join public.staff d on d.id = td.staff_id;

comment on view public.vw_transport_route_load is
  'What each route is carrying, against what its bus holds. security_invoker, '
  'so the caller''s own permissions decide what comes back.';

revoke all on public.vw_transport_route_load from anon;
grant select on public.vw_transport_route_load to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Row-level security                                                      */
/*                                                                            */
/* The masters are school-wide setup and take the plain tenant-and-permission  */
/* shape. The assignment is a per-student row and is narrowed like every other */
/* one, so a teacher scoped to three sections sees who in those sections rides.*/
/* -------------------------------------------------------------------------- */

/**
 * ── Why the page key has to be registered before the policies use it ──────
 * `apply_tenant_rls('transport_vehicles', 'transport')` writes a policy that
 * asks `can_access('transport', …)`, and `can_access` resolves a page key
 * against `role_permissions`. A key nobody has ever heard of answers **false**
 * for every role — so without this block the module would be visible to school
 * administrators (who short-circuit) and to nobody else, and would not appear
 * in the role editor for anyone to grant. 0091 did the same thing for
 * inventory and gives the full reasoning; this is that, scoped to transport.
 */
insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('transport', 'Transport', 'Vehicles, routes, stops and who rides', 'page', 'transport',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   58, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      allowed_actions = excluded.allowed_actions,
      is_active       = true;

-- Whatever a role already holds on transport, expressed as IAM grants. Nothing
-- holds anything yet, so this is empty today and correct the moment somebody
-- ticks the box in the role editor.
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  rp.school_id, rp.role_id, 'transport', x.action, 'allow', 'school', 'legacy_expand',
  'Expanded from role_permissions when transport was added'
from public.role_permissions rp
cross join lateral (values
    ('view',    rp.can_view),
    ('create',  rp.can_edit),
    ('edit',    rp.can_edit),
    ('delete',  rp.can_edit),
    ('approve', rp.can_approve),
    ('reject',  rp.can_approve),
    ('export',  rp.can_export),
    ('print',   rp.can_print)
) as x(action, granted)
where rp.page_key = 'transport'
  and rp.can_view
  and x.granted
on conflict (role_id, resource_path, action) do nothing;

/**
 * And what the administrators' bypass is giving them.
 *
 * Without it an administrator holds nothing on transport the moment the
 * `profiles.role = 'admin'` short-circuit goes — the precise shape of the G5
 * failure 0091 exists to clear. `origin = 'system'` so the legacy sync, which
 * only deletes rows it owns, cannot revoke it when somebody edits a role.
 */
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, 'transport', a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.actions a
on conflict (role_id, resource_path, action) do nothing;

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('transport_assignments', 'students.list', null, null, 'class_id', 'section_id', null, null,
   'Who rides follows the child, like every other per-student row.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('transport_vehicles', 'transport');
select public.apply_tenant_rls('transport_drivers', 'transport');
select public.apply_tenant_rls('transport_routes', 'transport');
select public.apply_tenant_rls('transport_stops', 'transport');
select public.apply_tenant_rls('transport_assignments', 'transport');

/* -------------------------------------------------------------------------- */
/* 8. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_student uuid;
  v_class   uuid;
  v_staff   uuid;
  v_fee     uuid;
  v_vehicle uuid;
  v_driver  uuid;
  v_route   uuid;
  v_stopa   uuid;
  v_stopb   uuid;
  v_assign  uuid;
  v_blocked boolean := false;
  v_free    int;
begin
  if not exists (select 1 from iam.resources where path = 'transport' and is_active) then
    raise exception '0120: the transport page key was not registered, so nobody but an admin could ever see it';
  end if;

  select s.id into v_school from public.schools s limit 1;
  select st.id, st.class_id into v_student, v_class
    from public.students st
   where st.school_id = v_school and st.class_id is not null and st.status = 'active' limit 1;
  select f.id into v_staff from public.staff f where f.school_id = v_school limit 1;
  select t.id into v_fee from public.fee_types t where t.school_id = v_school limit 1;

  if v_student is null or v_staff is null then
    raise notice '0120: no student or staff to verify against; structure only';
    return;
  end if;

  insert into public.transport_vehicles (school_id, registration_no, capacity)
  values (v_school, '0120-VERIFY-1', 2) returning id into v_vehicle;

  insert into public.transport_drivers (school_id, staff_id, licence_no)
  values (v_school, v_staff, 'DL-0120') returning id into v_driver;

  insert into public.transport_routes (school_id, name, vehicle_id, driver_id)
  values (v_school, '0120 verification route', v_vehicle, v_driver) returning id into v_route;

  insert into public.transport_stops (school_id, route_id, name, sequence_no, fee_type_id)
  values (v_school, v_route, 'First stop', 1, v_fee) returning id into v_stopa;

  -- Two stops cannot share a place in the run.
  begin
    insert into public.transport_stops (school_id, route_id, name, sequence_no)
    values (v_school, v_route, 'Clash', 1);
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0120: two stops were allowed the same place in the run';
  end if;

  insert into public.transport_stops (school_id, route_id, name, sequence_no)
  values (v_school, v_route, 'Second stop', 2) returning id into v_stopb;

  ---------------------------------------------------------------------------
  -- Riding, and the scope columns filled from the child rather than the caller.
  ---------------------------------------------------------------------------
  insert into public.transport_assignments (school_id, student_id, stop_id, direction)
  values (v_school, v_student, v_stopa, 'both') returning id into v_assign;

  if not exists (
    select 1 from public.transport_assignments
     where id = v_assign and class_id = v_class
  ) then
    raise exception '0120: an assignment did not inherit the child''s class';
  end if;

  -- A child cannot be picked up from two stops on the same morning.
  v_blocked := false;
  begin
    insert into public.transport_assignments (school_id, student_id, stop_id, direction)
    values (v_school, v_student, v_stopb, 'both');
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0120: a child was assigned two live stops in the same direction';
  end if;

  -- ... but ending the first one frees them to move.
  update public.transport_assignments set ends_on = current_date where id = v_assign;
  insert into public.transport_assignments (school_id, student_id, stop_id, direction)
  values (v_school, v_student, v_stopb, 'both');

  if (select count(*) from public.transport_assignments where student_id = v_student) <> 2 then
    raise exception '0120: moving a child lost the record that they used to ride elsewhere';
  end if;

  ---------------------------------------------------------------------------
  -- The load view counts live riders against the bus.
  ---------------------------------------------------------------------------
  select seats_free into v_free from public.vw_transport_route_load where route_id = v_route;
  if v_free is distinct from 1 then
    raise exception '0120: a two-seat bus with one live rider reported % seats free', v_free;
  end if;

  -- A vehicle with no capacity recorded reports unknown, not full.
  update public.transport_vehicles set capacity = null where id = v_vehicle;
  select seats_free into v_free from public.vw_transport_route_load where route_id = v_route;
  if v_free is not null then
    raise exception '0120: an unknown capacity was reported as % free seats', v_free;
  end if;

  ---------------------------------------------------------------------------
  -- Undo. Deleting the route takes its stops and their assignments.
  ---------------------------------------------------------------------------
  delete from public.transport_routes where id = v_route;
  if exists (select 1 from public.transport_assignments where student_id = v_student
              and stop_id in (v_stopa, v_stopb)) then
    raise exception '0120: assignments outlived the route they rode';
  end if;

  delete from public.transport_drivers where id = v_driver;
  delete from public.transport_vehicles where id = v_vehicle;

  raise notice '0120: verified — page key registered, stop order, one live stop per direction, history kept, load counted';
end $$;

notify pgrst, 'reload schema';
