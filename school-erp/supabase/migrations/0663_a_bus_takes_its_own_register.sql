-- =============================================================================
-- 0663 — A bus takes its own register.
--
-- `transport_trips` and `transport_attendance` (0182) were written for RFID
-- scanners and never had a screen. Nobody on the bus could use them:
--
--   * Both tables sit behind the `transport` page grant. A driver or attendant
--     holds no such grant — they are support staff — so the person actually
--     standing at the bus door could not write the row.
--   * A trip hung off `transport_services`, which most schools never set up.
--     The route was the thing the office knew; the service was not.
--   * A mark was "board" or "deboard". A register needs "absent": a child who
--     was waited for and did not come is a different fact from one nobody
--     checked, and the parent is owed the first one.
--
-- What this adds:
--
--   1. A trip is (route, day, pick-up | drop). `service_id` stays, filled when
--      the route has one, so the readers that join through it keep working.
--      The trip also carries started / completed times. That is the hook the
--      GPS phase hangs off: "the bus has started" and "the bus is near your
--      stop" are both questions about a trip that knows it is running.
--   2. `absent` as a mark, and `web` / `upload` as the way a mark was made.
--   3. `transport_settings.manager_staff_id` — the transport manager a parent
--      is told to ring.
--   4. Definer functions that decide who may see and mark which bus:
--        transport `view`  → every bus, read only
--        transport `edit`  → every bus, any past day
--        driver / attendant on the run → their own bus, today only
--      and a parent read with the driver, attendant and manager numbers, the
--      stop, its time, and today's mark.
--
-- Idempotent.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The trip                                                                */
/* -------------------------------------------------------------------------- */

alter table public.transport_trips
  add column if not exists route_id     uuid references public.transport_routes(id) on delete cascade,
  add column if not exists kind         text,
  add column if not exists attendant_id uuid references public.transport_drivers(id) on delete set null,
  add column if not exists started_by   uuid references public.profiles(id) on delete set null,
  add column if not exists completed_by uuid references public.profiles(id) on delete set null;

alter table public.transport_trips alter column service_id drop not null;

alter table public.transport_trips drop constraint if exists transport_trips_kind_check;
alter table public.transport_trips
  add constraint transport_trips_kind_check check (kind is null or kind in ('pickup', 'drop'));

-- Older trips were made per service. Give each the route and the run it was,
-- keeping only the first per (route, day, run) so the unique index below can
-- be built over history that was never deduplicated.
with derived as (
  select t.id,
         s.route_id,
         case s.shift when 'morning' then 'pickup' else 'drop' end as kind,
         row_number() over (
           partition by s.route_id, t.trip_date,
                        case s.shift when 'morning' then 'pickup' else 'drop' end
           order by t.created_at) as n
    from public.transport_trips t
    join public.transport_services s on s.id = t.service_id
   where t.route_id is null
)
update public.transport_trips t
   set route_id = d.route_id, kind = d.kind
  from derived d
 where d.id = t.id and d.n = 1
   and not exists (
     select 1 from public.transport_trips x
      where x.route_id = d.route_id and x.trip_date = t.trip_date and x.kind = d.kind);

create unique index if not exists uq_transport_trips_run
  on public.transport_trips (route_id, trip_date, kind)
  where route_id is not null;

create index if not exists idx_transport_trips_route_date
  on public.transport_trips (school_id, trip_date, route_id);

comment on column public.transport_trips.kind is
  'pickup | drop. With route_id and trip_date, the run this trip is. 0663.';

/* -------------------------------------------------------------------------- */
/* 2. The mark                                                                */
/* -------------------------------------------------------------------------- */

alter table public.transport_attendance
  drop constraint if exists transport_attendance_event_type_check;
alter table public.transport_attendance
  add constraint transport_attendance_event_type_check
  check (event_type in ('board', 'deboard', 'absent'));

alter table public.transport_attendance
  drop constraint if exists transport_attendance_scan_method_check;
alter table public.transport_attendance
  add constraint transport_attendance_scan_method_check
  check (scan_method in ('rfid', 'biometric', 'app', 'web', 'upload'));

alter table public.transport_attendance
  add column if not exists marked_by uuid references public.profiles(id) on delete set null;

create index if not exists idx_transport_attendance_trip
  on public.transport_attendance (trip_id, student_id);

/* -------------------------------------------------------------------------- */
/* 3. Who a parent rings                                                      */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_settings (
  school_id        uuid primary key references public.schools(id) on delete cascade,
  manager_staff_id uuid references public.staff(id) on delete set null,
  updated_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

comment on table public.transport_settings is
  'One row per school. manager_staff_id is the transport manager parents see. 0663.';

drop trigger if exists trg_transport_settings_touch on public.transport_settings;
create trigger trg_transport_settings_touch before update on public.transport_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('transport_settings', 'transport');

/* -------------------------------------------------------------------------- */
/* 4. Who is on a run                                                         */
/* -------------------------------------------------------------------------- */

-- The caller's own driver / attendant rows in this school.
create or replace function public.transport_my_crew_ids()
returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(d.id), '{}'::uuid[])
    from public.transport_drivers d
    join public.staff s on s.id = d.staff_id
   where s.profile_id = (select auth.uid())
     and d.school_id = (select public.current_school_id())
     and d.is_active
$$;

-- The bus, driver and attendant a run goes out with on a day. The trip's
-- standing (or substitute) assignment wins; the route row is the fallback for
-- a route whose trips were never set up — the same rule as route-crew.ts.
create or replace function public.transport_run_crew(p_route uuid, p_kind text, p_date date)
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

create or replace function public.transport_can_mark(p_route uuid, p_kind text, p_date date)
returns boolean
language sql stable security definer set search_path = '' as $$
  select (select public.can_access('transport', true))
      or exists (
        select 1 from public.transport_run_crew(p_route, p_kind, p_date) c
         where c.driver_id = any (public.transport_my_crew_ids())
            or c.attendant_id = any (public.transport_my_crew_ids()))
$$;

/* -------------------------------------------------------------------------- */
/* 5. The day's runs                                                          */
/* -------------------------------------------------------------------------- */

create or replace function public.transport_my_runs(p_date date, p_session uuid default null)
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
  can_mark        boolean
)
language sql stable security definer set search_path = '' as $$
  with me as (
    select public.transport_my_crew_ids()              as ids,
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
    select ru.id, ru.name, ru.code, ru.kind, c.vehicle_id, c.driver_id, c.attendant_id
      from runs ru
     cross join lateral public.transport_run_crew(ru.id, ru.kind, p_date) c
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
               and p_date = me.today), false)
    from crewed cr
    cross join me
    left join public.transport_vehicles v  on v.id = cr.vehicle_id
    left join public.transport_drivers dd  on dd.id = cr.driver_id
    left join public.staff ds              on ds.id = dd.staff_id
    left join public.transport_drivers ad  on ad.id = cr.attendant_id
    left join public.staff ats             on ats.id = ad.staff_id
    left join public.transport_trips t
           on t.route_id = cr.id and t.trip_date = p_date and t.kind = cr.kind
   where me.can_view
      or cr.driver_id = any (me.ids)
      or cr.attendant_id = any (me.ids)
   order by cr.name, cr.kind desc
$$;

comment on function public.transport_my_runs(date, uuid) is
  'Every run on a day for a transport viewer; only their own for a driver or '
  'attendant. can_mark: transport edit, or crew on today''s run. 0663.';

/* -------------------------------------------------------------------------- */
/* 6. Who is on the bus                                                       */
/* -------------------------------------------------------------------------- */

create or replace function public.transport_run_roster(p_route uuid, p_kind text, p_date date)
returns table (
  student_id     uuid,
  student_name   text,
  admission_no   text,
  class_label    text,
  guardian_phone text,
  stop_id        uuid,
  stop_name      text,
  stop_seq       int,
  stop_time      time,
  status         text,
  marked_at      timestamptz,
  marked_method  text
)
language sql stable security definer set search_path = '' as $$
  select s.id,
         btrim(coalesce(s.first_name, '') || ' ' || coalesce(s.last_name, '')),
         s.admission_no,
         nullif(btrim(coalesce(c.name, '') || ' ' || coalesce(se.name, '')), ''),
         s.guardian_phone,
         st.id,
         st.name,
         st.sequence_no,
         coalesce(case p_kind when 'pickup' then sst.pickup_time else sst.drop_time end,
                  case p_kind when 'pickup' then st.pickup_time  else st.drop_time  end),
         case m.event_type when 'board' then 'present' when 'absent' then 'absent' end,
         m.scanned_at,
         m.scan_method
    from public.transport_assignments a
    join public.transport_stops st on st.id = a.stop_id
    join public.students s         on s.id = a.student_id
    left join public.classes c     on c.id = s.class_id
    left join public.sections se   on se.id = s.section_id
    left join lateral (
      select ss.pickup_time, ss.drop_time
        from public.transport_service_stops ss
        join public.transport_services sv on sv.id = ss.service_id
       where ss.stop_id = st.id
         and sv.route_id = p_route
         and sv.is_active
         and sv.shift = case p_kind when 'pickup' then 'morning' else 'afternoon' end
       limit 1
    ) sst on true
    left join lateral (
      select ta.event_type, ta.scanned_at, ta.scan_method
        from public.transport_attendance ta
        join public.transport_trips t on t.id = ta.trip_id
       where t.route_id = p_route and t.trip_date = p_date and t.kind = p_kind
         and ta.student_id = s.id
         and ta.event_type in ('board', 'absent')
       order by ta.scanned_at desc
       limit 1
    ) m on true
   where st.route_id = p_route
     and st.school_id = (select public.current_school_id())
     and s.status = 'active'
     and a.direction in (p_kind, 'both')
     and a.starts_on <= p_date
     and (a.ends_on is null or a.ends_on >= p_date)
     and ((select public.can_access('transport', false))
          or public.transport_can_mark(p_route, p_kind, p_date))
   order by st.sequence_no, s.first_name, s.last_name
$$;

/* -------------------------------------------------------------------------- */
/* 7. Writing the register                                                    */
/* -------------------------------------------------------------------------- */

-- The trip row for a run, made on first touch with the day's crew. Internal.
create or replace function public.transport_ensure_trip(p_route uuid, p_kind text, p_date date)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_trip uuid;
  v_crew record;
begin
  select t.id into v_trip from public.transport_trips t
   where t.route_id = p_route and t.trip_date = p_date and t.kind = p_kind;
  if v_trip is not null then return v_trip; end if;

  select * into v_crew from public.transport_run_crew(p_route, p_kind, p_date);

  insert into public.transport_trips
    (school_id, service_id, route_id, kind, vehicle_id, driver_id, attendant_id, trip_date, status)
  select r.school_id, v_crew.service_id, p_route, p_kind, v_crew.vehicle_id,
         v_crew.driver_id, v_crew.attendant_id, p_date, 'scheduled'
    from public.transport_routes r where r.id = p_route
  on conflict (route_id, trip_date, kind) where route_id is not null do nothing
  returning id into v_trip;

  if v_trip is null then
    select t.id into v_trip from public.transport_trips t
     where t.route_id = p_route and t.trip_date = p_date and t.kind = p_kind;
  end if;
  return v_trip;
end $$;

-- Guards every write: the route is this school's, the run is real, and the
-- caller may mark it on that day.
create or replace function public.transport_assert_can_mark(p_route uuid, p_kind text, p_date date)
returns void
language plpgsql stable security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if p_kind is null or p_kind not in ('pickup', 'drop') then
    raise exception 'A run is a pick-up or a drop.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.transport_routes r
                  where r.id = p_route and r.school_id = (select public.current_school_id())) then
    raise exception 'That route is not in this school.' using errcode = '42501';
  end if;
  if p_date is null or p_date > v_today then
    raise exception 'A bus register cannot be marked for a day that has not come yet.'
      using errcode = '22023';
  end if;
  if (select public.can_access('transport', true)) then return; end if;
  if not public.transport_can_mark(p_route, p_kind, p_date) then
    raise exception 'You are not the driver or attendant on this bus.' using errcode = '42501';
  end if;
  if p_date <> v_today then
    raise exception 'Drivers and attendants mark today''s trip only. Ask the transport office to correct an earlier day.'
      using errcode = '42501';
  end if;
end $$;

-- p_marks: [{"student_id": uuid, "status": "present" | "absent" | null}]
-- null / "" clears a mark. Rows for children not on this run that day are
-- skipped and counted, never written.
create or replace function public.transport_mark_run(
  p_route  uuid,
  p_kind   text,
  p_date   date,
  p_marks  jsonb,
  p_method text default 'app'
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_school  uuid := (select public.current_school_id());
  v_method  text := case when p_method in ('app', 'web', 'upload') then p_method else 'app' end;
  v_trip    uuid;
  v_mark    jsonb;
  v_student uuid;
  v_status  text;
  v_stop    uuid;
  v_saved   int := 0;
  v_skipped int := 0;
begin
  perform public.transport_assert_can_mark(p_route, p_kind, p_date);
  v_trip := public.transport_ensure_trip(p_route, p_kind, p_date);

  for v_mark in select value from jsonb_array_elements(coalesce(p_marks, '[]'::jsonb)) loop
    v_student := null;
    v_stop := null;
    begin
      v_student := nullif(v_mark ->> 'student_id', '')::uuid;
    exception when invalid_text_representation then
      v_skipped := v_skipped + 1;
      continue;
    end;
    v_status := lower(btrim(coalesce(v_mark ->> 'status', '')));

    select a.stop_id into v_stop
      from public.transport_assignments a
      join public.transport_stops st on st.id = a.stop_id
     where a.student_id = v_student
       and st.route_id = p_route
       and a.direction in (p_kind, 'both')
       and a.starts_on <= p_date
       and (a.ends_on is null or a.ends_on >= p_date)
     limit 1;

    if v_stop is null then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    if v_status in ('present', 'p', 'board') then
      delete from public.transport_attendance
       where trip_id = v_trip and student_id = v_student and event_type = 'absent';
      insert into public.transport_attendance
        (school_id, trip_id, student_id, stop_id, event_type, scan_method, marked_by)
      values (v_school, v_trip, v_student, v_stop, 'board', v_method, auth.uid())
      on conflict (trip_id, student_id, event_type) do nothing;
    elsif v_status in ('absent', 'a') then
      delete from public.transport_attendance
       where trip_id = v_trip and student_id = v_student and event_type in ('board', 'deboard');
      insert into public.transport_attendance
        (school_id, trip_id, student_id, stop_id, event_type, scan_method, marked_by)
      values (v_school, v_trip, v_student, v_stop, 'absent', v_method, auth.uid())
      on conflict (trip_id, student_id, event_type) do nothing;
    elsif v_status in ('', 'clear', 'none') then
      delete from public.transport_attendance
       where trip_id = v_trip and student_id = v_student
         and event_type in ('board', 'deboard', 'absent');
    else
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_saved := v_saved + 1;
  end loop;

  return jsonb_build_object('trip_id', v_trip, 'saved', v_saved, 'skipped', v_skipped);
end $$;

-- Started / completed. Today only, for everyone: it records a moment, and a
-- moment cannot be entered after the fact. The GPS phase will read these.
create or replace function public.transport_set_trip_status(p_route uuid, p_kind text, p_status text)
returns table (trip_id uuid, status text, started_at timestamptz, completed_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_trip  uuid;
begin
  if p_status not in ('started', 'completed') then
    raise exception 'A trip is started or completed.' using errcode = '22023';
  end if;
  perform public.transport_assert_can_mark(p_route, p_kind, v_today);
  v_trip := public.transport_ensure_trip(p_route, p_kind, v_today);

  if p_status = 'started' then
    update public.transport_trips t
       set status = 'started',
           start_time = coalesce(t.start_time, now()),
           started_by = coalesce(t.started_by, auth.uid()),
           end_time = null,
           completed_by = null
     where t.id = v_trip;
  else
    update public.transport_trips t
       set status = 'completed',
           start_time = coalesce(t.start_time, now()),
           started_by = coalesce(t.started_by, auth.uid()),
           end_time = now(),
           completed_by = auth.uid()
     where t.id = v_trip;
  end if;

  return query
    select t.id, t.status, t.start_time, t.end_time
      from public.transport_trips t where t.id = v_trip;
end $$;

/* -------------------------------------------------------------------------- */
/* 8. What a parent sees                                                      */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_transport_today(p_student_id uuid)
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
  marked_at       timestamptz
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
         m.scanned_at
    from rides rd
    cross join ctx
    join public.transport_routes r on r.id = rd.route_id
    cross join lateral public.transport_run_crew(rd.route_id, rd.kind, ctx.today) c
    left join public.transport_vehicles v on v.id = c.vehicle_id
    left join public.transport_drivers dd on dd.id = c.driver_id
    left join public.staff ds             on ds.id = dd.staff_id
    left join public.transport_drivers ad on ad.id = c.attendant_id
    left join public.staff ats            on ats.id = ad.staff_id
    left join public.transport_settings ts on ts.school_id = ctx.school
    left join public.staff ms             on ms.id = ts.manager_staff_id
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
  'attendant and transport-manager numbers, and whether the child was marked. '
  'Definer for the reason my_child_transport is. 0663.';

/* -------------------------------------------------------------------------- */
/* 9. Grants                                                                  */
/* -------------------------------------------------------------------------- */

revoke execute on function public.transport_ensure_trip(uuid, text, date)          from public, anon, authenticated;
revoke execute on function public.transport_run_crew(uuid, text, date)             from public, anon;
revoke execute on function public.transport_my_crew_ids()                          from public, anon;
revoke execute on function public.transport_can_mark(uuid, text, date)             from public, anon;
revoke execute on function public.transport_assert_can_mark(uuid, text, date)      from public, anon;
revoke execute on function public.transport_my_runs(date, uuid)                    from public, anon;
revoke execute on function public.transport_run_roster(uuid, text, date)           from public, anon;
revoke execute on function public.transport_mark_run(uuid, text, date, jsonb, text) from public, anon;
revoke execute on function public.transport_set_trip_status(uuid, text, text)      from public, anon;
revoke execute on function public.my_child_transport_today(uuid)                   from public, anon;

grant execute on function public.transport_run_crew(uuid, text, date)             to authenticated;
grant execute on function public.transport_my_crew_ids()                          to authenticated;
grant execute on function public.transport_can_mark(uuid, text, date)             to authenticated;
grant execute on function public.transport_assert_can_mark(uuid, text, date)      to authenticated;
grant execute on function public.transport_my_runs(date, uuid)                    to authenticated;
grant execute on function public.transport_run_roster(uuid, text, date)           to authenticated;
grant execute on function public.transport_mark_run(uuid, text, date, jsonb, text) to authenticated;
grant execute on function public.transport_set_trip_status(uuid, text, text)      to authenticated;
grant execute on function public.my_child_transport_today(uuid)                   to authenticated;

notify pgrst, 'reload schema';
