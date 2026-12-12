-- =============================================================================
-- 0632 — a bus route gets a group of its own, made when somebody asks for it
--
-- ── What it is ─────────────────────────────────────────────────────────────
-- 0631 gave each class and section a chat group made on request: its parents
-- and its teachers, kept in step with the school record. This is the same for
-- a bus route — the group a school uses to say "the Palladam bus is running
-- twenty minutes late" to exactly the families waiting at its stops.
--
-- Members, worked out from the transport record and kept in step with it:
--
--   * admin  — the route's crew: its driver and attendant on the route row
--              (`transport_routes.driver_id / attendant_id`) and on each of
--              its running trips (`transport_service_assignments` with no end
--              date, the row the yard reads as today's crew). Admin because the
--              group is `send_policy = 'admins_only'`: the crew posts, the
--              families read. A crew member is only ever in it through a staff
--              login (`transport_drivers.staff_id → staff.profile_id`); a
--              driver with no app login is simply not a member.
--   * member — the parent logins of every active student riding the route: a
--              `transport_assignments` row on one of its stops that has not
--              ended (`ends_on` null or today or later). And the staff who ride
--              it (`transport_staff_assignments`, 0294), on the same terms —
--              a teacher who boards at a stop needs "the bus is late" as much
--              as a parent does.
--
-- A shut login (`profiles.is_active = false`), a parent record switched off, a
-- student marked inactive and a staff member who has left are not members. A
-- child moved to another stop on another route moves group with the stop.
--
-- ── Made when asked ───────────────────────────────────────────────────────
-- Exactly as 0631: `sync_route_chat_group` reconciles a group that exists and
-- returns at once for a route that has none. Groups are made by
-- `create_transport_chat_groups`, from the Transport groups dialog in /chat.
--
-- Administrators may always create them. Staff may when the school turns on
-- `chat_settings.staff_transport_group_creation`, and then only with edit
-- access to Transport (`can_access('transport', true)`) — the people who run
-- the routes. A teacher has no route the way they have a class, so the
-- teaching rule 0631 uses has no transport twin; the permission is that rule.
--
-- ── When a ride ends on a date ─────────────────────────────────────────────
-- A transfer closes the old ride on the changeover day (0294's note on
-- `ends_on`), which is usually in the future when it is written. No row
-- changes on the day it passes, so no trigger can see it. A nightly pg_cron
-- job resyncs every transport group shortly after midnight IST for that.
--
-- ── The year ───────────────────────────────────────────────────────────────
-- A route belongs to a year (0551). A transport group of a route that is not
-- in the active year, or that has been switched off, is archived — 0544's rule
-- for class groups — and comes back if the route does. The sync applies it per
-- route; a year being activated reapplies it across the school.
-- =============================================================================

begin;

/* -------------------------------------------------------------------------- */
/* 1. A conversation can be a route's                                         */
/* -------------------------------------------------------------------------- */

alter table public.conversations
  add column if not exists sync_route_id uuid references public.transport_routes(id) on delete cascade;

comment on column public.conversations.sync_route_id is
  'The bus route a group_kind = ''transport'' group is kept in step with. 0632.';

create index if not exists idx_conversations_sync_route
  on public.conversations (sync_route_id) where sync_route_id is not null;

-- One group per route. The create function also takes a row lock on the
-- route; this is the guarantee if anything ever inserts around it.
create unique index if not exists uq_conversations_transport_route
  on public.conversations (sync_route_id) where group_kind = 'transport';

-- 0116 declared the kind check inline, so its name is Postgres's. Find it by
-- what it says rather than by a name that is only probably right.
do $$
declare
  v_name text;
begin
  for v_name in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.conversations'::regclass
       and con.contype = 'c'
       and pg_get_constraintdef(con.oid) like '%group_kind%'
       and pg_get_constraintdef(con.oid) not like '%is_broadcast%'
  loop
    execute format('alter table public.conversations drop constraint %I', v_name);
  end loop;
end $$;

alter table public.conversations
  add constraint conversations_group_kind_check
  check (group_kind in ('custom', 'class', 'department', 'transport'));


/* -------------------------------------------------------------------------- */
/* 2. The setting                                                             */
/* -------------------------------------------------------------------------- */

alter table public.chat_settings
  add column if not exists staff_transport_group_creation boolean not null default false;

comment on column public.chat_settings.staff_transport_group_creation is
  'Staff with edit access to Transport may create transport groups (parents of '
  'a route''s riders + its crew, kept in step with the bus roll). '
  'Administrators always may. 0632.';

-- 0631's body plus the one column, restated whole because it names every one.
create or replace function public.save_chat_settings(p_settings jsonb)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
  v_role   text;
begin
  -- 0343: the role of THIS session, not of the account.
  v_role := public.active_role();
  if v_role is null or v_role not in ('admin', 'super_admin') then
    raise exception 'Only an administrator can change chat settings';
  end if;

  insert into public.chat_settings as c (
    school_id, staff_group_creation, staff_direct_messages, teacher_parent_group_creation,
    class_teacher_initiates, subject_teacher_initiates, parent_initiates_class_teacher,
    parent_initiates_subject_teacher, additional_class_teacher, additional_subject_teacher,
    staff_class_group_creation, staff_transport_group_creation,
    updated_at, updated_by
  )
  values (
    v_school,
    coalesce((p_settings->>'staff_group_creation')::boolean, false),
    coalesce((p_settings->>'staff_direct_messages')::boolean, false),
    coalesce((p_settings->>'teacher_parent_group_creation')::boolean, false),
    coalesce((p_settings->>'class_teacher_initiates')::boolean, false),
    coalesce((p_settings->>'subject_teacher_initiates')::boolean, false),
    coalesce((p_settings->>'parent_initiates_class_teacher')::boolean, false),
    coalesce((p_settings->>'parent_initiates_subject_teacher')::boolean, false),
    coalesce((p_settings->>'additional_class_teacher')::boolean, false),
    coalesce((p_settings->>'additional_subject_teacher')::boolean, false),
    coalesce((p_settings->>'staff_class_group_creation')::boolean, false),
    coalesce((p_settings->>'staff_transport_group_creation')::boolean, false),
    now(), auth.uid()
  )
  on conflict (school_id) do update set
    staff_group_creation             = excluded.staff_group_creation,
    staff_direct_messages            = excluded.staff_direct_messages,
    teacher_parent_group_creation    = excluded.teacher_parent_group_creation,
    class_teacher_initiates          = excluded.class_teacher_initiates,
    subject_teacher_initiates        = excluded.subject_teacher_initiates,
    parent_initiates_class_teacher   = excluded.parent_initiates_class_teacher,
    parent_initiates_subject_teacher = excluded.parent_initiates_subject_teacher,
    additional_class_teacher         = excluded.additional_class_teacher,
    additional_subject_teacher       = excluded.additional_subject_teacher,
    staff_class_group_creation       = excluded.staff_class_group_creation,
    staff_transport_group_creation   = excluded.staff_transport_group_creation,
    updated_at                       = now(),
    updated_by                       = auth.uid()
  where c.school_id = v_school;
end
$function$;

create or replace function public.get_chat_settings(p_school_id uuid default null)
returns public.chat_settings
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := coalesce(p_school_id, public.current_school_id());
  v_row    public.chat_settings;
begin
  perform public.assert_tenant(v_school);

  select * into v_row from public.chat_settings where school_id = v_school;
  if found then
    return v_row;
  end if;

  v_row.school_id                        := v_school;
  v_row.staff_group_creation             := false;
  v_row.staff_direct_messages            := false;
  v_row.teacher_parent_group_creation    := false;
  v_row.class_teacher_initiates          := false;
  v_row.subject_teacher_initiates        := false;
  v_row.parent_initiates_class_teacher   := false;
  v_row.parent_initiates_subject_teacher := false;
  v_row.additional_class_teacher         := false;
  v_row.additional_subject_teacher       := false;
  v_row.staff_class_group_creation       := false;
  v_row.staff_transport_group_creation   := false;
  v_row.updated_at                       := now();
  v_row.updated_by                       := null;

  return v_row;
end
$function$;

-- CREATE OR REPLACE keeps the ACL, but say it again: 0540's whole point.
revoke all on function public.get_chat_settings(uuid) from public, anon, authenticated;


/* -------------------------------------------------------------------------- */
/* 3. Who belongs in a route's group — the rule, in one place                 */
/* -------------------------------------------------------------------------- */

create or replace function public.transport_chat_group_targets(p_route_id uuid)
returns table (profile_id uuid, role text, kind text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with crew_ids as (
    select r.driver_id as driver_id from public.transport_routes r where r.id = p_route_id
    union
    select r.attendant_id from public.transport_routes r where r.id = p_route_id
    union
    -- Each running trip's standing crew: the assignment with no end date.
    select sa.driver_id
      from public.transport_service_assignments sa
      join public.transport_services sv on sv.id = sa.service_id
     where sv.route_id = p_route_id and sv.is_active and sa.effective_to is null
    union
    select sa.attendant_id
      from public.transport_service_assignments sa
      join public.transport_services sv on sv.id = sa.service_id
     where sv.route_id = p_route_id and sv.is_active and sa.effective_to is null
  ),
  crew as (
    select st.profile_id, 'admin'::text as role, 'crew'::text as kind
      from crew_ids c
      join public.transport_drivers d  on d.id  = c.driver_id
      join public.staff             st on st.id = d.staff_id
      join public.profiles          p  on p.id  = st.profile_id
     where d.is_active
       and coalesce(st.status, 'active') = 'active'
       and p.is_active
  ),
  parents as (
    select g.profile_id, 'member'::text as role, 'parent'::text as kind
      from public.transport_assignments ta
      join public.transport_stops       ts on ts.id = ta.stop_id
      join public.students              s  on s.id  = ta.student_id
      join public.guardian_students     gs on gs.student_id = s.id
      join public.guardians             g  on g.id  = gs.guardian_id
      join public.profiles              p  on p.id  = g.profile_id
     where ts.route_id = p_route_id
       and (ta.ends_on is null or ta.ends_on >= current_date)
       and s.status = 'active'
       and g.is_active
       and p.is_active
  ),
  staff_riders as (
    select st.profile_id, 'member'::text as role, 'staff'::text as kind
      from public.transport_staff_assignments tsa
      join public.transport_stops ts on ts.id = tsa.stop_id
      join public.staff           st on st.id = tsa.staff_id
      join public.profiles        p  on p.id  = st.profile_id
     where ts.route_id = p_route_id
       and (tsa.ends_on is null or tsa.ends_on >= current_date)
       and coalesce(st.status, 'active') = 'active'
       and p.is_active
  )
  -- One row per person; crew first, because that is the role that may post.
  select distinct on (x.profile_id) x.profile_id, x.role, x.kind
    from (
      select * from crew
      union all select * from parents
      union all select * from staff_riders
    ) x
   order by x.profile_id, (x.role = 'admin') desc, (x.kind = 'parent') desc
$function$;

comment on function public.transport_chat_group_targets(uuid) is
  'Who belongs in a bus route''s chat group: its driver and attendant (admin), '
  'the parent logins of its active riders and the staff who ride it (member). '
  'Trigger-only. 0632.';


/* -------------------------------------------------------------------------- */
/* 4. The sync — reconciles a group that exists, never makes one              */
/* -------------------------------------------------------------------------- */

create or replace function public.sync_route_chat_group(p_route_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_route   record;
  v_name    text;
  v_conv_id uuid;
  v_active  uuid;
  v_archive boolean;
begin
  -- Checked first: every ride edit lands here, and most routes have no group.
  select c.id into v_conv_id
    from public.conversations c
   where c.sync_route_id = p_route_id
     and c.group_kind = 'transport';

  if v_conv_id is null then
    return;
  end if;

  select r.school_id, r.name, r.code, r.is_active, r.academic_session_id
    into v_route
    from public.transport_routes r
   where r.id = p_route_id;

  if not found then
    return;
  end if;

  v_name := coalesce(nullif(btrim(v_route.code), '') || ' - ', '') || v_route.name;

  -- 0544's rule, per route: archived when the route is switched off or is not
  -- in the year the school is standing in. With no active year, only the
  -- switch decides.
  select a.id into v_active
    from public.academic_sessions a
   where a.school_id = v_route.school_id and a.is_active
   limit 1;
  v_archive := not v_route.is_active
            or (v_active is not null and v_route.academic_session_id is distinct from v_active);

  update public.conversations
     set name        = v_name,
         archived_at = case when v_archive then coalesce(archived_at, now()) end
   where id = v_conv_id
     and (name is distinct from v_name or (archived_at is not null) <> v_archive);

  -- Out: synced members the rule no longer names. The creator's own row is not
  -- synced and is never touched.
  with removed as (
    delete from public.conversation_participants cp
     where cp.conversation_id = v_conv_id
       and cp.is_synced
       and cp.profile_id not in (
         select t.profile_id from public.transport_chat_group_targets(p_route_id) t
       )
    returning cp.profile_id
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_route.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_out', profile_id, v_name,
         jsonb_build_object('group_kind', 'transport', 'route_id', p_route_id)
    from removed;

  -- In: everyone the rule names; an existing synced row changes only when its
  -- role does.
  with upserted as (
    insert into public.conversation_participants as cp (conversation_id, profile_id, role, is_synced)
    select v_conv_id, t.profile_id, t.role, true
      from public.transport_chat_group_targets(p_route_id) t
    on conflict (conversation_id, profile_id) do update
       set role = excluded.role
     where cp.is_synced
       and cp.role is distinct from excluded.role
    returning cp.profile_id, (xmax = 0) as inserted
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_route.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_in', profile_id, v_name,
         jsonb_build_object('group_kind', 'transport', 'route_id', p_route_id)
    from upserted
   where inserted;
end
$function$;

/* Fan-out helpers: every route a change to one person can touch. */

create or replace function public.sync_transport_chat_groups_for_student(p_student_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select distinct ts.route_id
      from public.transport_assignments ta
      join public.transport_stops ts on ts.id = ta.stop_id
      join public.conversations c on c.sync_route_id = ts.route_id and c.group_kind = 'transport'
     where ta.student_id = p_student_id
  loop
    perform public.sync_route_chat_group(v_id);
  end loop;
end
$function$;

create or replace function public.sync_transport_chat_groups_for_guardian(p_guardian_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select distinct ts.route_id
      from public.guardian_students gs
      join public.transport_assignments ta on ta.student_id = gs.student_id
      join public.transport_stops ts on ts.id = ta.stop_id
      join public.conversations c on c.sync_route_id = ts.route_id and c.group_kind = 'transport'
     where gs.guardian_id = p_guardian_id
  loop
    perform public.sync_route_chat_group(v_id);
  end loop;
end
$function$;

create or replace function public.sync_transport_chat_groups_for_driver(p_driver_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select r.id
      from public.transport_routes r
      join public.conversations c on c.sync_route_id = r.id and c.group_kind = 'transport'
     where r.driver_id = p_driver_id
        or r.attendant_id = p_driver_id
        or exists (
             select 1
               from public.transport_service_assignments sa
               join public.transport_services sv on sv.id = sa.service_id
              where sv.route_id = r.id
                and (sa.driver_id = p_driver_id or sa.attendant_id = p_driver_id)
           )
  loop
    perform public.sync_route_chat_group(v_id);
  end loop;
end
$function$;

create or replace function public.sync_transport_chat_groups_for_staff(p_staff_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  -- As crew.
  for v_id in select d.id from public.transport_drivers d where d.staff_id = p_staff_id loop
    perform public.sync_transport_chat_groups_for_driver(v_id);
  end loop;

  -- As a rider.
  for v_id in
    select distinct ts.route_id
      from public.transport_staff_assignments tsa
      join public.transport_stops ts on ts.id = tsa.stop_id
      join public.conversations c on c.sync_route_id = ts.route_id and c.group_kind = 'transport'
     where tsa.staff_id = p_staff_id
  loop
    perform public.sync_route_chat_group(v_id);
  end loop;
end
$function$;

/*
 * Every transport group in the estate, for pg_cron. Cross-school by design and
 * so revoked from every signed-in role below; the job runs as its owner.
 */
create or replace function public.resync_transport_chat_groups()
returns int
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
  v_n  int := 0;
begin
  for v_id in
    select c.sync_route_id from public.conversations c
     where c.group_kind = 'transport' and c.sync_route_id is not null
  loop
    perform public.sync_route_chat_group(v_id);
    v_n := v_n + 1;
  end loop;
  return v_n;
end
$function$;


/* -------------------------------------------------------------------------- */
/* 5. Triggers — every edit that can change the answer                        */
/* -------------------------------------------------------------------------- */

-- A ride (student or staff): the route of the stop it was on, and of the stop
-- it is on now. Both tables carry `stop_id`, so one function serves both.
create or replace function public.trg_sync_transport_chat_groups_on_ride()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old uuid;
  v_new uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select ts.route_id into v_old from public.transport_stops ts where ts.id = old.stop_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select ts.route_id into v_new from public.transport_stops ts where ts.id = new.stop_id;
  end if;

  if v_old is not null and v_old is distinct from v_new then
    perform public.sync_route_chat_group(v_old);
  end if;
  if v_new is not null then
    perform public.sync_route_chat_group(v_new);
  end if;
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_rides on public.transport_assignments;
create trigger trg_sync_transport_chat_groups_rides
  after insert or delete or update of stop_id, student_id, ends_on on public.transport_assignments
  for each row execute function public.trg_sync_transport_chat_groups_on_ride();

drop trigger if exists trg_sync_transport_chat_groups_staff_rides on public.transport_staff_assignments;
create trigger trg_sync_transport_chat_groups_staff_rides
  after insert or delete or update of stop_id, staff_id, ends_on on public.transport_staff_assignments
  for each row execute function public.trg_sync_transport_chat_groups_on_ride();

-- A stop moved to another route, or deleted (its rides cascade first, and
-- their own trigger can no longer find the stop — this one can).
create or replace function public.trg_sync_transport_chat_groups_on_stop()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.sync_route_chat_group(old.route_id);
    return null;
  end if;
  if old.route_id is distinct from new.route_id then
    perform public.sync_route_chat_group(old.route_id);
    perform public.sync_route_chat_group(new.route_id);
  end if;
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_stops on public.transport_stops;
create trigger trg_sync_transport_chat_groups_stops
  after delete or update of route_id on public.transport_stops
  for each row execute function public.trg_sync_transport_chat_groups_on_stop();

-- The route itself: renamed, recrewed on the route row, switched off, refiled.
create or replace function public.trg_sync_transport_chat_groups_on_route()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_route_chat_group(new.id);
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_routes on public.transport_routes;
create trigger trg_sync_transport_chat_groups_routes
  after update of name, code, driver_id, attendant_id, is_active, academic_session_id on public.transport_routes
  for each row execute function public.trg_sync_transport_chat_groups_on_route();

-- A trip: moved to another route, switched off, or deleted (its crew rows
-- cascade first and can no longer find it).
create or replace function public.trg_sync_transport_chat_groups_on_service()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'DELETE' then
    perform public.sync_route_chat_group(old.route_id);
    return null;
  end if;
  if old.route_id is distinct from new.route_id then
    perform public.sync_route_chat_group(old.route_id);
  end if;
  perform public.sync_route_chat_group(new.route_id);
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_services on public.transport_services;
create trigger trg_sync_transport_chat_groups_services
  after delete or update of route_id, is_active on public.transport_services
  for each row execute function public.trg_sync_transport_chat_groups_on_service();

-- A trip's crew: assigned, changed, ended.
create or replace function public.trg_sync_transport_chat_groups_on_trip_crew()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_old uuid;
  v_new uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select sv.route_id into v_old from public.transport_services sv where sv.id = old.service_id;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select sv.route_id into v_new from public.transport_services sv where sv.id = new.service_id;
  end if;

  if v_old is not null and v_old is distinct from v_new then
    perform public.sync_route_chat_group(v_old);
  end if;
  if v_new is not null then
    perform public.sync_route_chat_group(v_new);
  end if;
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_trip_crew on public.transport_service_assignments;
create trigger trg_sync_transport_chat_groups_trip_crew
  after insert or delete or update of service_id, driver_id, attendant_id, effective_to
  on public.transport_service_assignments
  for each row execute function public.trg_sync_transport_chat_groups_on_trip_crew();

-- A driver record: pointed at another staff member, or switched off.
create or replace function public.trg_sync_transport_chat_groups_on_driver()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_transport_chat_groups_for_driver(new.id);
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_drivers on public.transport_drivers;
create trigger trg_sync_transport_chat_groups_drivers
  after update of staff_id, is_active on public.transport_drivers
  for each row
  when (old.staff_id is distinct from new.staff_id or old.is_active is distinct from new.is_active)
  execute function public.trg_sync_transport_chat_groups_on_driver();

-- A student marked active or inactive.
create or replace function public.trg_sync_transport_chat_groups_on_student()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_transport_chat_groups_for_student(new.id);
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_students on public.students;
create trigger trg_sync_transport_chat_groups_students
  after update of status on public.students
  for each row when (old.status is distinct from new.status)
  execute function public.trg_sync_transport_chat_groups_on_student();

-- The parent ↔ child link.
create or replace function public.trg_sync_transport_chat_groups_on_link()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.sync_transport_chat_groups_for_student(old.student_id);
  end if;
  if tg_op = 'INSERT' then
    perform public.sync_transport_chat_groups_for_student(new.student_id);
  end if;
  if tg_op = 'UPDATE' then
    if new.student_id is distinct from old.student_id then
      perform public.sync_transport_chat_groups_for_student(new.student_id);
    end if;
  end if;
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_links on public.guardian_students;
create trigger trg_sync_transport_chat_groups_links
  after insert or delete or update of student_id, guardian_id on public.guardian_students
  for each row execute function public.trg_sync_transport_chat_groups_on_link();

-- The parent: a login made (profile_id), or the parent record switched off.
create or replace function public.trg_sync_transport_chat_groups_on_guardian()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_transport_chat_groups_for_guardian(new.id);
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_guardians on public.guardians;
create trigger trg_sync_transport_chat_groups_guardians
  after update of profile_id, is_active on public.guardians
  for each row
  when (old.profile_id is distinct from new.profile_id or old.is_active is distinct from new.is_active)
  execute function public.trg_sync_transport_chat_groups_on_guardian();

-- A login shut or reopened. Fires only when `is_active` actually changes.
create or replace function public.trg_sync_transport_chat_groups_on_profile()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in select g.id from public.guardians g where g.profile_id = new.id loop
    perform public.sync_transport_chat_groups_for_guardian(v_id);
  end loop;
  for v_id in select st.id from public.staff st where st.profile_id = new.id loop
    perform public.sync_transport_chat_groups_for_staff(v_id);
  end loop;
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_profiles on public.profiles;
create trigger trg_sync_transport_chat_groups_profiles
  after update of is_active on public.profiles
  for each row when (old.is_active is distinct from new.is_active)
  execute function public.trg_sync_transport_chat_groups_on_profile();

-- A staff member leaving, or their login changing. (A deleted staff row
-- cascades to their driver record and rides, whose own triggers resync.)
create or replace function public.trg_sync_transport_chat_groups_on_staff()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_transport_chat_groups_for_staff(new.id);
  return null;
end
$function$;

drop trigger if exists trg_sync_transport_chat_groups_staff on public.staff;
create trigger trg_sync_transport_chat_groups_staff
  after update of status, profile_id on public.staff
  for each row
  when (old.status is distinct from new.status or old.profile_id is distinct from new.profile_id)
  execute function public.trg_sync_transport_chat_groups_on_staff();

-- A year activated: every transport group of the school is reconsidered for
-- the archive. AFTER, for the reason 0544 gives.
create or replace function public.trg_reconcile_transport_chat_groups_fn()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select c.sync_route_id from public.conversations c
     where c.school_id = new.school_id
       and c.group_kind = 'transport'
       and c.sync_route_id is not null
  loop
    perform public.sync_route_chat_group(v_id);
  end loop;
  return null;
end
$function$;

drop trigger if exists trg_reconcile_transport_chat_groups on public.academic_sessions;
create trigger trg_reconcile_transport_chat_groups
  after insert or update of is_active on public.academic_sessions
  for each row when (new.is_active)
  execute function public.trg_reconcile_transport_chat_groups_fn();


/* -------------------------------------------------------------------------- */
/* 6. Who may create                                                          */
/* -------------------------------------------------------------------------- */

/**
 * 'admin', 'staff', or why not: 'off' (the school has not allowed staff),
 * 'no_access' (allowed, but this person cannot edit Transport), or null (no
 * session). Reads the session, never an argument.
 */
create or replace function public.transport_chat_group_creator()
returns text
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null or auth.uid() is null then
    return null;
  end if;

  if public.is_school_admin() then
    return 'admin';
  end if;

  if not exists (
    select 1 from public.chat_settings c
     where c.school_id = v_school and c.staff_transport_group_creation
  ) then
    return 'off';
  end if;

  if not public.can_access('transport', true) then
    return 'no_access';
  end if;

  return 'staff';
end
$function$;

create or replace function public.assert_transport_chat_group_creator()
returns void
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_kind text := public.transport_chat_group_creator();
begin
  if v_kind = 'no_access' then
    raise exception 'Creating transport groups needs edit access to Transport, which your role does not have.'
      using errcode = '42501';
  end if;
  if v_kind is null or v_kind not in ('admin', 'staff') then
    raise exception 'Your school''s chat settings do not allow you to create transport groups. An administrator can turn this on under Chat settings.'
      using errcode = '42501';
  end if;
end
$function$;


/* -------------------------------------------------------------------------- */
/* 7. The dialog's list: every running route of the year, and its group       */
/* -------------------------------------------------------------------------- */

create or replace function public.chat_transport_group_overview()
returns table (
  route_id           uuid,
  route_name         text,
  route_code         text,
  vehicle_label      text,
  driver_name        text,
  conversation_id    uuid,
  member_count       int,
  student_count      int,
  parent_count       int,
  crew_count         int,
  staff_rider_count  int
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
  v_active uuid;
begin
  perform public.assert_transport_chat_group_creator();

  select a.id into v_active
    from public.academic_sessions a
   where a.school_id = v_school and a.is_active
   limit 1;

  return query
  select r.id,
         r.name,
         r.code,
         v.registration_no,
         dst.full_name,
         conv.id,
         coalesce(mem.n, 0)::int,
         coalesce(stu.n, 0)::int,
         coalesce(tgt.parents, 0)::int,
         coalesce(tgt.crew, 0)::int,
         coalesce(tgt.staff, 0)::int
    from public.transport_routes r
    left join public.transport_vehicles v   on v.id   = r.vehicle_id
    left join public.transport_drivers  d   on d.id   = r.driver_id
    left join public.staff              dst on dst.id = d.staff_id
    left join public.conversations conv
           on conv.sync_route_id = r.id and conv.group_kind = 'transport'
    left join lateral (
           select count(*) as n
             from public.conversation_participants cp
            where cp.conversation_id = conv.id
         ) mem on true
    left join lateral (
           select count(distinct ta.student_id) as n
             from public.transport_assignments ta
             join public.transport_stops ts on ts.id = ta.stop_id
             join public.students s on s.id = ta.student_id
            where ts.route_id = r.id
              and (ta.ends_on is null or ta.ends_on >= current_date)
              and s.status = 'active'
         ) stu on true
    left join lateral (
           select count(*) filter (where t.kind = 'parent') as parents,
                  count(*) filter (where t.kind = 'crew')   as crew,
                  count(*) filter (where t.kind = 'staff')  as staff
             from public.transport_chat_group_targets(r.id) t
         ) tgt on true
   where r.school_id = v_school
     and r.is_active
     -- 0551's rule (`inTransportYear`): the active year's routes, or, with no
     -- year at all, the routes not yet filed under one.
     and (case when v_active is null then r.academic_session_id is null
               else r.academic_session_id = v_active end)
   order by r.name;
end
$function$;

comment on function public.chat_transport_group_overview() is
  'Running routes of the active year, each with its transport chat group if it '
  'has one and how many riders, parents, crew and staff riders it would hold. '
  'Administrators; staff with edit access to Transport when chat_settings '
  'allows. 0632.';


/* -------------------------------------------------------------------------- */
/* 8. Create — pick the routes, press Create                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.create_transport_chat_groups(p_route_ids uuid[])
returns table (route_id uuid, conversation_id uuid, created boolean)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_route  record;
  v_conv   uuid;
begin
  perform public.assert_transport_chat_group_creator();

  for v_route in
    select r.id, r.name, r.code
      from public.transport_routes r
     where r.id = any(coalesce(p_route_ids, '{}'::uuid[]))
       -- Another school's route is not refused, it is not found.
       and r.school_id = v_school
     order by r.name
     -- Two people pressing Create on one route at once: the second waits, then
     -- finds the first one's group.
       for update of r
  loop
    select c.id into v_conv
      from public.conversations c
     where c.sync_route_id = v_route.id and c.group_kind = 'transport';

    if v_conv is not null then
      route_id := v_route.id;
      conversation_id := v_conv;
      created := false;
      return next;
      continue;
    end if;

    insert into public.conversations
      (school_id, kind, name, group_kind, sync_route_id, send_policy, created_by)
    values
      (v_school, 'group', coalesce(nullif(btrim(v_route.code), '') || ' - ', '') || v_route.name,
       'transport', v_route.id, 'admins_only', v_uid)
    returning id into v_conv;

    -- Whoever made it is in it and may post — the transport office is rarely
    -- the crew. Not synced, so the roll never takes them out.
    insert into public.conversation_participants (conversation_id, profile_id, role, is_synced)
    values (v_conv, v_uid, 'admin', false)
    on conflict do nothing;

    -- Fills it, and archives it at once if the route is off or of another year.
    perform public.sync_route_chat_group(v_route.id);

    route_id := v_route.id;
    conversation_id := v_conv;
    created := true;
    return next;
  end loop;
end
$function$;

comment on function public.create_transport_chat_groups(uuid[]) is
  'Creates the transport chat group of each named route that has none, fills '
  'it (parents of active riders, staff riders, the crew) and returns one row '
  'per route. 0632.';


/* -------------------------------------------------------------------------- */
/* 9. Doors                                                                   */
/* -------------------------------------------------------------------------- */

revoke all on function public.transport_chat_group_targets(uuid)          from public, anon, authenticated;
revoke all on function public.sync_route_chat_group(uuid)                 from public, anon, authenticated;
revoke all on function public.sync_transport_chat_groups_for_student(uuid)  from public, anon, authenticated;
revoke all on function public.sync_transport_chat_groups_for_guardian(uuid) from public, anon, authenticated;
revoke all on function public.sync_transport_chat_groups_for_driver(uuid)   from public, anon, authenticated;
revoke all on function public.sync_transport_chat_groups_for_staff(uuid)    from public, anon, authenticated;
revoke all on function public.resync_transport_chat_groups()               from public, anon, authenticated;
revoke all on function public.transport_chat_group_creator()               from public, anon, authenticated;
revoke all on function public.assert_transport_chat_group_creator()        from public, anon, authenticated;

revoke all on function public.chat_transport_group_overview()              from public, anon;
revoke all on function public.create_transport_chat_groups(uuid[])         from public, anon;

grant execute on function public.chat_transport_group_overview()           to authenticated;
grant execute on function public.create_transport_chat_groups(uuid[])      to authenticated;


/* -------------------------------------------------------------------------- */
/* 10. The night a ride's end date passes                                     */
/*                                                                            */
/* 00:20 UTC is 05:50 IST: after the calendar day has turned in both, and     */
/* before the morning run.                                                    */
/* -------------------------------------------------------------------------- */

do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'chat-transport-groups-resync',
      '20 0 * * *',
      $job$select public.resync_transport_chat_groups()$job$);
  else
    raise notice '0632: pg_cron absent — a ride ended by date leaves its group at the next edit to the route';
  end if;
end $$;


/* -------------------------------------------------------------------------- */
/* 11. Self-verification                                                      */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.transport_chat_group_targets(uuid)',
    'public.sync_route_chat_group(uuid)',
    'public.sync_transport_chat_groups_for_student(uuid)',
    'public.sync_transport_chat_groups_for_guardian(uuid)',
    'public.sync_transport_chat_groups_for_driver(uuid)',
    'public.sync_transport_chat_groups_for_staff(uuid)',
    'public.resync_transport_chat_groups()',
    'public.transport_chat_group_creator()',
    'public.assert_transport_chat_group_creator()'
  ] loop
    if to_regprocedure(v_fn) is null then
      raise exception '0632: % is missing', v_fn;
    end if;
    if has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE')
       or has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE') then
      raise exception '0632: % must not be callable by anon or authenticated', v_fn;
    end if;
  end loop;

  foreach v_fn in array array[
    'public.chat_transport_group_overview()',
    'public.create_transport_chat_groups(uuid[])'
  ] loop
    if not has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE') then
      raise exception '0632: % is not callable by authenticated', v_fn;
    end if;
    if has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE') then
      raise exception '0632: % is callable by anon', v_fn;
    end if;
  end loop;

  if has_function_privilege('authenticated', to_regprocedure('public.get_chat_settings(uuid)'), 'EXECUTE') then
    raise exception '0632: get_chat_settings is callable by authenticated again (see 0540)';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'conversations_group_kind_check'
       and conrelid = 'public.conversations'::regclass
       and pg_get_constraintdef(oid) like '%transport%'
  ) then
    raise exception '0632: the group kind check does not allow transport';
  end if;
  if (select count(*) from pg_constraint
       where conrelid = 'public.conversations'::regclass and contype = 'c'
         and pg_get_constraintdef(oid) like '%group_kind%') <> 1 then
    raise exception '0632: more than one group kind check on conversations';
  end if;

  if (select count(*) from pg_trigger
       where not tgisinternal and tgname in (
         'trg_sync_transport_chat_groups_rides',
         'trg_sync_transport_chat_groups_staff_rides',
         'trg_sync_transport_chat_groups_stops',
         'trg_sync_transport_chat_groups_routes',
         'trg_sync_transport_chat_groups_services',
         'trg_sync_transport_chat_groups_trip_crew',
         'trg_sync_transport_chat_groups_drivers',
         'trg_sync_transport_chat_groups_students',
         'trg_sync_transport_chat_groups_links',
         'trg_sync_transport_chat_groups_guardians',
         'trg_sync_transport_chat_groups_profiles',
         'trg_sync_transport_chat_groups_staff',
         'trg_reconcile_transport_chat_groups'
       )) <> 13 then
    raise exception '0632: a transport sync trigger is missing';
  end if;

  if (select prosrc from pg_proc where oid = to_regprocedure('public.sync_route_chat_group(uuid)'))
       like '%insert into public.conversations%' then
    raise exception '0632: sync_route_chat_group must not create groups';
  end if;

  raise notice '0632: a bus route gets a group of its own, made when asked.';
end $$;

commit;

notify pgrst, 'reload schema';
