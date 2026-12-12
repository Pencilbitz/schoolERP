-- =============================================================================
-- 0664 — A bus can be swapped for a day.
--
-- A bus goes in for service, a driver is on leave, the attendant is covering
-- another route: the run still goes out, with a different bus or crew, for a
-- day or a week. Until now the only way to say so was to change the route's
-- standing crew and remember to change it back — which also rewrote who the
-- parents were told to ring, for every day, not just the swapped ones.
--
-- `transport_run_overrides` is one row per route, day and run (pick-up/drop).
-- Any of vehicle / driver / attendant may be swapped; a null keeps the usual
-- one. `transport_run_crew` now answers with the swap applied, so everything
-- built on it in 0663 follows without change:
--   * the substitute driver sees and marks that bus on those days, and the
--     usual driver does not;
--   * the trip row records the crew that actually ran;
--   * parents see the substitute's number.
-- `transport_my_runs` and `my_child_transport_today` also return the usual
-- crew and what changed, so every screen can say "alternate bus today".
--
-- Idempotent.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The swap                                                                */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_run_overrides (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  route_id     uuid not null references public.transport_routes(id) on delete cascade,
  kind         text not null check (kind in ('pickup', 'drop')),
  run_date     date not null,

  vehicle_id   uuid references public.transport_vehicles(id) on delete set null,
  driver_id    uuid references public.transport_drivers(id) on delete set null,
  attendant_id uuid references public.transport_drivers(id) on delete set null,
  reason       text,

  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (route_id, run_date, kind),
  constraint transport_run_overrides_something
    check (vehicle_id is not null or driver_id is not null or attendant_id is not null)
);

create index if not exists idx_transport_run_overrides_day
  on public.transport_run_overrides (school_id, run_date);

comment on table public.transport_run_overrides is
  'A different bus / driver / attendant on one run on one day. Null = the usual one. 0664.';

drop trigger if exists trg_transport_run_overrides_touch on public.transport_run_overrides;
create trigger trg_transport_run_overrides_touch before update on public.transport_run_overrides
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('transport_run_overrides', 'transport');

/* -------------------------------------------------------------------------- */
/* 2. The usual crew, and the crew with the swap applied                      */
/* -------------------------------------------------------------------------- */

-- 0663's rule, unchanged: the trip's standing (or substitute) assignment,
-- else the route row.
create or replace function public.transport_run_regular_crew(p_route uuid, p_kind text, p_date date)
returns table (service_id uuid, vehicle_id uuid, driver_id uuid, attendant_id uuid)
language sql stable security definer set search_path = '' as $$
  with svc as (
    select s.id
      from public.transport_services s
     where s.route_id = p_route
       and s.is_active
       and s.shift = case p_kind when 'pickup' then 'morning' else 'afternoon' end
     order by s.created_at
     limit 1
  ), asg as (
    select a.vehicle_id, a.driver_id, a.attendant_id
      from public.transport_service_assignments a
     where a.service_id = (select id from svc)
       and a.effective_from <= p_date
       and (a.effective_to is null or a.effective_to >= p_date)
       and (a.vehicle_id is not null or a.driver_id is not null or a.attendant_id is not null)
     order by a.is_substitution desc, a.effective_from desc
     limit 1
  )
  select (select id from svc),
         case when a.found then a.vehicle_id   else r.vehicle_id   end,
         case when a.found then a.driver_id    else r.driver_id    end,
         case when a.found then a.attendant_id else r.attendant_id end
    from public.transport_routes r
    left join (select asg.*, true as found from asg) a on true
   where r.id = p_route
     and r.school_id = (select public.current_school_id())
$$;

-- Both answers side by side, and the swap that separates them.
create or replace function public.transport_run_crew_detail(p_route uuid, p_kind text, p_date date)
returns table (
  service_id       uuid,
  vehicle_id       uuid,
  driver_id        uuid,
  attendant_id     uuid,
  usual_vehicle_id   uuid,
  usual_driver_id    uuid,
  usual_attendant_id uuid,
  override_id      uuid,
  override_reason  text
)
language sql stable security definer set search_path = '' as $$
  select g.service_id,
         coalesce(o.vehicle_id,   g.vehicle_id),
         coalesce(o.driver_id,    g.driver_id),
         coalesce(o.attendant_id, g.attendant_id),
         g.vehicle_id,
         g.driver_id,
         g.attendant_id,
         o.id,
         o.reason
    from public.transport_run_regular_crew(p_route, p_kind, p_date) g
    left join public.transport_run_overrides o
           on o.route_id = p_route and o.run_date = p_date and o.kind = p_kind
$$;

-- Same signature as 0663, so every caller now gets the swapped crew.
create or replace function public.transport_run_crew(p_route uuid, p_kind text, p_date date)
returns table (service_id uuid, vehicle_id uuid, driver_id uuid, attendant_id uuid)
language sql stable security definer set search_path = '' as $$
  select d.service_id, d.vehicle_id, d.driver_id, d.attendant_id
    from public.transport_run_crew_detail(p_route, p_kind, p_date) d
$$;

/* -------------------------------------------------------------------------- */
/* 3. The day's runs, now saying what changed                                 */
/* -------------------------------------------------------------------------- */

drop function if exists public.transport_my_runs(date, uuid);

create function public.transport_my_runs(p_date date, p_session uuid default null)
returns table (
  route_id        uuid,
  route_name      text,
  route_code      text,
  kind            text,
  vehicle_no      text,
  driver_name     text,
  driver_phone    text,
  attendant_name  text,
  attendant_phone text,
  riders          int,
  present         int,
  absent          int,
  trip_id         uuid,
  trip_status     text,
  started_at      timestamptz,
  completed_at    timestamptz,
  my_role         text,
  can_mark        boolean,
  -- 0664
  vehicle_id          uuid,
  driver_id           uuid,
  attendant_id        uuid,
  vehicle_changed     boolean,
  driver_changed      boolean,
  attendant_changed   boolean,
  usual_vehicle_no    text,
  usual_driver_name   text,
  usual_attendant_name text,
  override_id         uuid,
  override_reason     text
)
language sql stable security definer set search_path = '' as $$
  with me as (
    select public.transport_my_crew_ids()                 as ids,
           (select public.can_access('transport', false)) as can_view,
           (select public.can_access('transport', true))  as can_edit,
           (now() at time zone 'Asia/Kolkata')::date      as today
  ), runs as (
    select r.id, r.name, r.code, k.kind
      from public.transport_routes r
     cross join lateral unnest(case r.direction
                                 when 'pickup' then array['pickup']
                                 when 'drop'   then array['drop']
                                 else array['pickup', 'drop'] end) as k(kind)
     where r.school_id = (select public.current_school_id())
       and r.is_active
       and ((p_session is null and r.academic_session_id is null)
            or r.academic_session_id = p_session)
  ), crewed as (
    select ru.id, ru.name, ru.code, ru.kind, c.*
      from runs ru
     cross join lateral public.transport_run_crew_detail(ru.id, ru.kind, p_date) c
  )
  select cr.id,
         cr.name,
         cr.code,
         cr.kind,
         v.registration_no,
         nullif(btrim(coalesce(ds.first_name, '') || ' ' || coalesce(ds.last_name, '')), ''),
         ds.phone,
         nullif(btrim(coalesce(ats.first_name, '') || ' ' || coalesce(ats.last_name, '')), ''),
         ats.phone,
         (select count(*)::int
            from public.transport_assignments a
            join public.transport_stops st on st.id = a.stop_id
            join public.students s on s.id = a.student_id
           where st.route_id = cr.id
             and s.status = 'active'
             and a.direction in (cr.kind, 'both')
             and a.starts_on <= p_date
             and (a.ends_on is null or a.ends_on >= p_date)),
         (select count(*)::int from public.transport_attendance ta
           where ta.trip_id = t.id and ta.event_type = 'board'),
         (select count(*)::int from public.transport_attendance ta
           where ta.trip_id = t.id and ta.event_type = 'absent'),
         t.id,
         coalesce(t.status, 'not_started'),
         t.start_time,
         t.end_time,
         case when cr.driver_id = any (me.ids)    then 'driver'
              when cr.attendant_id = any (me.ids) then 'attendant'
              when me.can_edit                    then 'manager'
              else 'viewer' end,
         coalesce(me.can_edit
           or ((cr.driver_id = any (me.ids) or cr.attendant_id = any (me.ids))
               and p_date = me.today), false),
         cr.vehicle_id,
         cr.driver_id,
         cr.attendant_id,
         cr.vehicle_id   is distinct from cr.usual_vehicle_id,
         cr.driver_id    is distinct from cr.usual_driver_id,
         cr.attendant_id is distinct from cr.usual_attendant_id,
         uv.registration_no,
         nullif(btrim(coalesce(uds.first_name, '') || ' ' || coalesce(uds.last_name, '')), ''),
         nullif(btrim(coalesce(uas.first_name, '') || ' ' || coalesce(uas.last_name, '')), ''),
         cr.override_id,
         cr.override_reason
    from crewed cr
    cross join me
    left join public.transport_vehicles v  on v.id = cr.vehicle_id
    left join public.transport_drivers dd  on dd.id = cr.driver_id
    left join public.staff ds              on ds.id = dd.staff_id
    left join public.transport_drivers ad  on ad.id = cr.attendant_id
    left join public.staff ats             on ats.id = ad.staff_id
    left join public.transport_vehicles uv on uv.id = cr.usual_vehicle_id
    left join public.transport_drivers udd on udd.id = cr.usual_driver_id
    left join public.staff uds             on uds.id = udd.staff_id
    left join public.transport_drivers uad on uad.id = cr.usual_attendant_id
    left join public.staff uas             on uas.id = uad.staff_id
    left join public.transport_trips t
           on t.route_id = cr.id and t.trip_date = p_date and t.kind = cr.kind
   where me.can_view
      or cr.driver_id = any (me.ids)
      or cr.attendant_id = any (me.ids)
   order by cr.name, cr.kind desc
$$;

comment on function public.transport_my_runs(date, uuid) is
  'Every run on a day for a transport viewer; only their own for a driver or '
  'attendant (after any swap). can_mark: transport edit, or crew on today''s '
  'run. *_changed / usual_*: what a day''s swap replaced. 0663, 0664.';

/* -------------------------------------------------------------------------- */
/* 4. Making and removing a swap                                              */
/* -------------------------------------------------------------------------- */

-- p_kind: pickup | drop | both. p_to: repeat through this day (null = p_from
-- only), at most 62 days. Null vehicle / driver / attendant keep the usual
-- one. Returns how many run-days were written.
create or replace function public.transport_set_run_override(
  p_route     uuid,
  p_kind      text,
  p_from      date,
  p_to        date,
  p_vehicle   uuid,
  p_driver    uuid,
  p_attendant uuid,
  p_reason    text default null
)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := (select public.current_school_id());
  v_to     date := coalesce(p_to, p_from);
  v_kinds  text[];
  v_day    date;
  v_kind   text;
  v_count  int := 0;
  v_crew   record;
begin
  if not (select public.can_access('transport', true)) then
    raise exception 'Only the transport office can change a bus or its crew.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.transport_routes r
                  where r.id = p_route and r.school_id = v_school) then
    raise exception 'That route is not in this school.' using errcode = '42501';
  end if;
  if p_from is null or v_to < p_from then
    raise exception 'The last day cannot be before the first.' using errcode = '22023';
  end if;
  if v_to - p_from > 61 then
    raise exception 'A swap can cover at most 62 days. Change the route''s usual crew instead.'
      using errcode = '22023';
  end if;
  if p_vehicle is null and p_driver is null and p_attendant is null then
    raise exception 'Choose the bus, the driver or the attendant to swap in.' using errcode = '22023';
  end if;
  if p_vehicle is not null and not exists (
       select 1 from public.transport_vehicles v
        where v.id = p_vehicle and v.school_id = v_school and v.is_active) then
    raise exception 'That bus is not an active bus of this school.' using errcode = '22023';
  end if;
  if exists (
       select 1 from unnest(array[p_driver, p_attendant]) x(id)
        where x.id is not null
          and not exists (select 1 from public.transport_drivers d
                           where d.id = x.id and d.school_id = v_school and d.is_active)) then
    raise exception 'That driver or attendant is not active in this school.' using errcode = '22023';
  end if;
  if p_driver is not null and p_driver = p_attendant then
    raise exception 'The driver and the attendant must be two different people.' using errcode = '22023';
  end if;

  v_kinds := case p_kind when 'pickup' then array['pickup']
                         when 'drop'   then array['drop']
                         when 'both'   then array['pickup', 'drop']
             end;
  if v_kinds is null then
    raise exception 'Swap the pick-up, the drop or both.' using errcode = '22023';
  end if;

  for v_day in select d::date from generate_series(p_from, v_to, interval '1 day') d loop
    foreach v_kind in array v_kinds loop
      insert into public.transport_run_overrides
        (school_id, route_id, kind, run_date, vehicle_id, driver_id, attendant_id, reason, created_by)
      values (v_school, p_route, v_kind, v_day, p_vehicle, p_driver, p_attendant,
              nullif(btrim(coalesce(p_reason, '')), ''), auth.uid())
      on conflict (route_id, run_date, kind) do update
         set vehicle_id = excluded.vehicle_id,
             driver_id = excluded.driver_id,
             attendant_id = excluded.attendant_id,
             reason = excluded.reason,
             created_by = excluded.created_by;

      -- A trip already opened for that run records the crew that runs it.
      select * into v_crew from public.transport_run_crew(p_route, v_kind, v_day);
      update public.transport_trips t
         set vehicle_id = v_crew.vehicle_id,
             driver_id = v_crew.driver_id,
             attendant_id = v_crew.attendant_id
       where t.route_id = p_route and t.trip_date = v_day and t.kind = v_kind;

      v_count := v_count + 1;
    end loop;
  end loop;

  return v_count;
end $$;

create or replace function public.transport_clear_run_override(
  p_route uuid,
  p_kind  text,
  p_from  date,
  p_to    date default null
)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
  v_row   record;
  v_crew  record;
begin
  if not (select public.can_access('transport', true)) then
    raise exception 'Only the transport office can change a bus or its crew.' using errcode = '42501';
  end if;

  with gone as (
    delete from public.transport_run_overrides o
     where o.route_id = p_route
       and o.school_id = (select public.current_school_id())
       and o.run_date between p_from and coalesce(p_to, p_from)
       and (p_kind = 'both' or o.kind = p_kind)
    returning o.route_id, o.kind, o.run_date
  )
  select count(*)::int into v_count from gone;

  -- Put any trip already opened on those days back on the usual crew.
  for v_row in
    select t.id, t.kind, t.trip_date from public.transport_trips t
     where t.route_id = p_route
       and t.trip_date between p_from and coalesce(p_to, p_from)
       and (p_kind = 'both' or t.kind = p_kind)
  loop
    select * into v_crew from public.transport_run_crew(p_route, v_row.kind, v_row.trip_date);
    update public.transport_trips t
       set vehicle_id = v_crew.vehicle_id,
           driver_id = v_crew.driver_id,
           attendant_id = v_crew.attendant_id
     where t.id = v_row.id;
  end loop;

  return v_count;
end $$;

/* -------------------------------------------------------------------------- */
/* 4b. A permanent change, from a day onward                                  */
/* -------------------------------------------------------------------------- */

-- The route's USUAL crew changes from p_from. Written as dated trip crew
-- (`transport_service_assignments`) so earlier days keep the crew that ran
-- them; the route row — which parents' route card, the load view and the
-- yard list read — follows once the day has come. Null keeps the current one.
-- A single run (pickup | drop) needs that run's trip set up; `both` also
-- works on a route with no trips, through the route row.
create or replace function public.transport_set_usual_crew(
  p_route     uuid,
  p_kind      text,
  p_from      date,
  p_vehicle   uuid,
  p_driver    uuid,
  p_attendant uuid
)
returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_school  uuid := (select public.current_school_id());
  v_today   date := (now() at time zone 'Asia/Kolkata')::date;
  v_from    date := coalesce(p_from, (now() at time zone 'Asia/Kolkata')::date);
  v_kinds   text[];
  v_kind    text;
  v_service uuid;
  v_cur     record;
  v_count   int := 0;
  v_route   record;
begin
  if not (select public.can_access('transport', true)) then
    raise exception 'Only the transport office can change a bus or its crew.' using errcode = '42501';
  end if;
  select r.* into v_route from public.transport_routes r
   where r.id = p_route and r.school_id = v_school;
  if not found then
    raise exception 'That route is not in this school.' using errcode = '42501';
  end if;
  if p_vehicle is null and p_driver is null and p_attendant is null then
    raise exception 'Choose the bus, the driver or the attendant to change.' using errcode = '22023';
  end if;
  if v_from < v_today then
    raise exception 'A permanent change starts today or later. Use a dated swap for days already past.'
      using errcode = '22023';
  end if;
  if p_vehicle is not null and not exists (
       select 1 from public.transport_vehicles v
        where v.id = p_vehicle and v.school_id = v_school and v.is_active) then
    raise exception 'That bus is not an active bus of this school.' using errcode = '22023';
  end if;
  if exists (
       select 1 from unnest(array[p_driver, p_attendant]) x(id)
        where x.id is not null
          and not exists (select 1 from public.transport_drivers d
                           where d.id = x.id and d.school_id = v_school and d.is_active)) then
    raise exception 'That driver or attendant is not active in this school.' using errcode = '22023';
  end if;

  v_kinds := case p_kind when 'pickup' then array['pickup']
                         when 'drop'   then array['drop']
                         when 'both'   then array['pickup', 'drop']
             end;
  if v_kinds is null then
    raise exception 'Change the pick-up, the drop or both.' using errcode = '22023';
  end if;

  foreach v_kind in array v_kinds loop
    select s.id into v_service
      from public.transport_services s
     where s.route_id = p_route and s.is_active
       and s.shift = case v_kind when 'pickup' then 'morning' else 'afternoon' end
     order by s.created_at limit 1;

    if v_service is null then
      if p_kind <> 'both' then
        raise exception 'This route has no separate % trip set up. Change both runs, or set up its trips under Routes & Stops.',
          case v_kind when 'pickup' then 'pick-up' else 'drop' end
          using errcode = '22023';
      end if;
      continue;
    end if;

    select * into v_cur from public.transport_run_regular_crew(p_route, v_kind, v_from);

    -- The standing crew ends the day before; anything already planned from
    -- that day on is replaced.
    update public.transport_service_assignments a
       set effective_to = v_from - 1
     where a.service_id = v_service and not a.is_substitution
       and a.effective_from < v_from
       and (a.effective_to is null or a.effective_to >= v_from);
    delete from public.transport_service_assignments a
     where a.service_id = v_service and not a.is_substitution
       and a.effective_from >= v_from;

    insert into public.transport_service_assignments
      (school_id, service_id, vehicle_id, driver_id, attendant_id, effective_from, is_substitution)
    values (v_school, v_service,
            coalesce(p_vehicle, v_cur.vehicle_id),
            coalesce(p_driver, v_cur.driver_id),
            coalesce(p_attendant, v_cur.attendant_id),
            v_from, false);
    v_count := v_count + 1;
  end loop;

  -- The route row is undated: it moves when the change has started.
  if v_from <= v_today and (p_kind = 'both' or v_count = 0) then
    update public.transport_routes r
       set vehicle_id   = coalesce(p_vehicle, r.vehicle_id),
           driver_id    = coalesce(p_driver, r.driver_id),
           attendant_id = coalesce(p_attendant, r.attendant_id)
     where r.id = p_route;
    v_count := greatest(v_count, 1);
  elsif v_count = 0 then
    raise exception 'This route has no trips set up, so a change can only start today. Set up its trips under Routes & Stops to plan one ahead.'
      using errcode = '22023';
  end if;

  -- Trips already opened on or after the day pick up the new crew.
  update public.transport_trips t
     set vehicle_id   = (select c.vehicle_id   from public.transport_run_crew(t.route_id, t.kind, t.trip_date) c),
         driver_id    = (select c.driver_id    from public.transport_run_crew(t.route_id, t.kind, t.trip_date) c),
         attendant_id = (select c.attendant_id from public.transport_run_crew(t.route_id, t.kind, t.trip_date) c)
   where t.route_id = p_route and t.trip_date >= v_from and t.kind = any (v_kinds);

  return v_count;
end $$;

/* -------------------------------------------------------------------------- */
/* 5. What a parent sees, now with the swap                                   */
/* -------------------------------------------------------------------------- */

drop function if exists public.my_child_transport_today(uuid);

create function public.my_child_transport_today(p_student_id uuid)
returns table (
  kind            text,
  route_name      text,
  vehicle_no      text,
  stop_name       text,
  landmark        text,
  stop_time       time,
  driver_name     text,
  driver_phone    text,
  attendant_name  text,
  attendant_phone text,
  manager_name    text,
  manager_phone   text,
  trip_status     text,
  started_at      timestamptz,
  completed_at    timestamptz,
  mark            text,
  marked_at       timestamptz,
  -- 0664
  vehicle_changed   boolean,
  driver_changed    boolean,
  attendant_changed boolean,
  usual_vehicle_no  text,
  usual_driver_name text,
  change_reason     text
)
language sql stable security definer set search_path = '' as $$
  with ctx as (
    select (now() at time zone 'Asia/Kolkata')::date as today,
           (select public.current_school_id())        as school
  ), rides as (
    select a.stop_id, k.kind, st.route_id, st.name as stop_name, st.landmark,
           st.pickup_time, st.drop_time
      from public.transport_assignments a
      join public.transport_stops st  on st.id = a.stop_id
      join public.transport_routes r  on r.id = st.route_id
     cross join ctx
     cross join lateral unnest(case a.direction
                                 when 'pickup' then array['pickup']
                                 when 'drop'   then array['drop']
                                 else array['pickup', 'drop'] end) as k(kind)
     where a.student_id = p_student_id
       and a.school_id = ctx.school
       and a.starts_on <= ctx.today
       and (a.ends_on is null or a.ends_on >= ctx.today)
       and r.direction in (k.kind, 'both')
  )
  select rd.kind,
         r.name,
         v.registration_no,
         rd.stop_name,
         rd.landmark,
         coalesce(case rd.kind when 'pickup' then sst.pickup_time else sst.drop_time end,
                  case rd.kind when 'pickup' then rd.pickup_time  else rd.drop_time  end),
         nullif(btrim(coalesce(ds.first_name, '') || ' ' || coalesce(ds.last_name, '')), ''),
         ds.phone,
         nullif(btrim(coalesce(ats.first_name, '') || ' ' || coalesce(ats.last_name, '')), ''),
         ats.phone,
         nullif(btrim(coalesce(ms.first_name, '') || ' ' || coalesce(ms.last_name, '')), ''),
         ms.phone,
         coalesce(t.status, 'not_started'),
         t.start_time,
         t.end_time,
         case m.event_type when 'board' then 'present' when 'absent' then 'absent' end,
         m.scanned_at,
         c.vehicle_id   is distinct from c.usual_vehicle_id,
         c.driver_id    is distinct from c.usual_driver_id,
         c.attendant_id is distinct from c.usual_attendant_id,
         uv.registration_no,
         nullif(btrim(coalesce(uds.first_name, '') || ' ' || coalesce(uds.last_name, '')), ''),
         c.override_reason
    from rides rd
    cross join ctx
    join public.transport_routes r on r.id = rd.route_id
    cross join lateral public.transport_run_crew_detail(rd.route_id, rd.kind, ctx.today) c
    left join public.transport_vehicles v  on v.id = c.vehicle_id
    left join public.transport_drivers dd  on dd.id = c.driver_id
    left join public.staff ds              on ds.id = dd.staff_id
    left join public.transport_drivers ad  on ad.id = c.attendant_id
    left join public.staff ats             on ats.id = ad.staff_id
    left join public.transport_vehicles uv on uv.id = c.usual_vehicle_id
    left join public.transport_drivers udd on udd.id = c.usual_driver_id
    left join public.staff uds             on uds.id = udd.staff_id
    left join public.transport_settings ts on ts.school_id = ctx.school
    left join public.staff ms              on ms.id = ts.manager_staff_id
    left join lateral (
      select ss.pickup_time, ss.drop_time
        from public.transport_service_stops ss
       where ss.service_id = c.service_id and ss.stop_id = rd.stop_id
       limit 1
    ) sst on true
    left join public.transport_trips t
           on t.route_id = rd.route_id and t.trip_date = ctx.today and t.kind = rd.kind
    left join lateral (
      select ta.event_type, ta.scanned_at
        from public.transport_attendance ta
       where ta.trip_id = t.id and ta.student_id = p_student_id
         and ta.event_type in ('board', 'absent')
       order by ta.scanned_at desc
       limit 1
    ) m on true
   where p_student_id = any ((select iam.guardian_student_ids())::uuid[])
     and (select public.can_access('parent_transport', false))
   order by rd.kind desc
$$;

comment on function public.my_child_transport_today(uuid) is
  'Today''s pick-up and drop for one child: stop, time, bus, the driver, '
  'attendant and transport-manager numbers, whether the child was marked, and '
  'whether today''s bus or crew is a swap. 0663, 0664.';

/* -------------------------------------------------------------------------- */
/* 6. Grants                                                                  */
/* -------------------------------------------------------------------------- */

revoke execute on function public.transport_run_regular_crew(uuid, text, date)  from public, anon;
revoke execute on function public.transport_run_crew_detail(uuid, text, date)   from public, anon;
revoke execute on function public.transport_my_runs(date, uuid)                 from public, anon;
revoke execute on function public.transport_set_run_override(uuid, text, date, date, uuid, uuid, uuid, text) from public, anon;
revoke execute on function public.transport_clear_run_override(uuid, text, date, date) from public, anon;
revoke execute on function public.transport_set_usual_crew(uuid, text, date, uuid, uuid, uuid) from public, anon;
revoke execute on function public.my_child_transport_today(uuid)                from public, anon;

grant execute on function public.transport_run_regular_crew(uuid, text, date)  to authenticated;
grant execute on function public.transport_run_crew_detail(uuid, text, date)   to authenticated;
grant execute on function public.transport_my_runs(date, uuid)                 to authenticated;
grant execute on function public.transport_set_run_override(uuid, text, date, date, uuid, uuid, uuid, text) to authenticated;
grant execute on function public.transport_clear_run_override(uuid, text, date, date) to authenticated;
grant execute on function public.transport_set_usual_crew(uuid, text, date, uuid, uuid, uuid) to authenticated;
grant execute on function public.my_child_transport_today(uuid)                to authenticated;

notify pgrst, 'reload schema';
