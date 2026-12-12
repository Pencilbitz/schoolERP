-- =============================================================================
-- 0647 — a task can ask for an update every day, or every few days
--
-- ── What the school asked for ────────────────────────────────────────────────
-- Whoever hands out a piece of work wants to know what is going on with it
-- without chasing: "post an update every day", or every two days, and a word
-- when it has not come. So a task now carries how often the person doing it
-- should report (`report_every`, in days: 1, 2, 3, a week — anything 1 to 30,
-- or nothing), and everything else follows from the trail 0644 already keeps.
--
-- ── When the next update is due ─────────────────────────────────────────────
-- Counted from the LATEST of: the day the current holder was given the task,
-- the day the frequency was set, its start date, and the last update THEY
-- posted (a note, a status move or a progress figure — an update from anybody
-- else does not count, it is not their report). Add `report_every` days, then
-- step forward past weekly offs and school-wide holidays with the calendar
-- the leave module already reads (`leave_day_class`), so a daily update after
-- Saturday is due on Monday, not on Sunday.
--
--   due      the next update is due today
--   late     the day it was due has passed without one
--   ok       not yet
--
-- Nothing is stored for this but the frequency: posting an update moves the
-- date by itself, because the date is read from the trail.
--
-- ── The reminder ─────────────────────────────────────────────────────────────
-- `task_claim_report_reminders()` runs from pg_cron through the signed
-- `/api/tasks/report-reminders` route, every hour at :23. From 15:00 to 19:59
-- school time on a working day, each task whose update is due or late is
-- claimed ONCE for the day (`report_reminded_on`) and the route rings its
-- holder — the bell and the phone. The first time a deadline passes, whoever
-- assigned it hears too, once per missed date (`report_flagged_for`), never
-- when they assigned it to themselves. The route signs with the alerts
-- sweep's secret, which the vault and the deployment already hold.
--
-- ── Contract changes for the clients ────────────────────────────────────────
--   task_create(…, p_report_every integer default null)  — null or 0: none.
--   task_edit(…, p_report_every integer default null)    — null KEEPS what the
--        task has, so an app built before this migration, which does not send
--        it, cannot wipe it; 0 stops asking; 1–30 sets it.
--   task_card gains report_every, last_report_at, next_report_on and
--        report_state; task_list's p_due takes 'report' (due or late);
--        task_dashboard's counts gain mine.report_due, given.report_late and
--        all.report_late, and a `reports` list.
-- Old signatures are dropped so PostgREST never has two to choose from.
-- =============================================================================

begin;

set local lock_timeout = '5s';

/* ── 1. Columns ──────────────────────────────────────────────────────────── */

alter table public.staff_tasks
  add column if not exists report_every smallint
    constraint staff_tasks_report_every_range check (report_every between 1 and 30),
  add column if not exists report_since date,
  add column if not exists report_reminded_on date,
  add column if not exists report_flagged_for date;

comment on column public.staff_tasks.report_every is
  'Days between the updates the person doing it should post; null asks for none (0647).';
comment on column public.staff_tasks.report_since is
  'The school day report_every was last set: the first update is counted from here at the earliest.';
comment on column public.staff_tasks.report_reminded_on is
  'The school day the holder was last reminded. One reminder a day; written by the sweep only.';
comment on column public.staff_tasks.report_flagged_for is
  'The missed due date the assigner was last told about, so each missed date is told once.';

/* ── 2. Internal helpers (not callable by a client) ──────────────────────── */

-- A school's time zone, for callers with no session: the sweep runs as the
-- service role, where `current_school_id()` — and so `task_today()` — is null.
create or replace function public.task_school_zone(p_school uuid)
returns text
language sql
stable
security invoker
set search_path to ''
as $function$
  select coalesce(
    (select nullif(btrim(x.timezone), '') from public.school_settings x where x.school_id = p_school),
    'Asia/Kolkata')
$function$;

create or replace function public.task_school_day(p_school uuid, p_at timestamptz)
returns date
language sql
stable
security invoker
set search_path to ''
as $function$
  select (p_at at time zone public.task_school_zone(p_school))::date
$function$;

-- The first day on or after p_day that the school is open. A weekly off or a
-- school-wide closing event moves an update to the next working day.
create or replace function public.task_open_day(p_school uuid, p_day date)
returns date
language plpgsql
stable
security invoker
set search_path to ''
as $function$
declare
  v_day date := p_day;
begin
  if p_day is null then
    return null;
  end if;
  for i in 1..45 loop
    if public.leave_day_class(p_school, v_day) = 'working' then
      return v_day;
    end if;
    v_day := v_day + 1;
  end loop;
  -- A calendar with no working day in sight is a misconfigured one; the plain
  -- date is a better answer than none.
  return p_day;
end
$function$;

-- When the person doing it last reported on it: their own note, status move
-- or progress figure. Somebody else's note is not their report.
create or replace function public.task_last_report_at(p_task uuid)
returns timestamptz
language sql
stable
security invoker
set search_path to ''
as $function$
  select max(u.created_at)
    from public.staff_tasks t
    join public.staff s on s.id = t.assigned_to
    join public.staff_task_updates u on u.task_id = t.id and u.author = s.profile_id
   where t.id = p_task
     and u.kind in ('note', 'status', 'progress')
$function$;

-- The school day the next update is due, or null when none is asked for.
create or replace function public.task_next_report_on(p_task uuid)
returns date
language sql
stable
security invoker
set search_path to ''
as $function$
  select public.task_open_day(
           t.school_id,
           greatest(
             public.task_school_day(t.school_id, t.created_at),
             t.report_since,
             t.start_on,
             -- the day the current holder was handed it
             (select public.task_school_day(t.school_id, max(u.created_at))
                from public.staff_task_updates u
               where u.task_id = t.id
                 and u.kind in ('created', 'assigned')
                 and u.assignee_id = t.assigned_to),
             public.task_school_day(t.school_id, public.task_last_report_at(t.id))
           ) + t.report_every)
    from public.staff_tasks t
   where t.id = p_task
     and t.report_every is not null
     and t.assigned_to is not null
$function$;

revoke all on function public.task_school_zone(uuid)              from public, anon, authenticated;
revoke all on function public.task_school_day(uuid, timestamptz)  from public, anon, authenticated;
revoke all on function public.task_open_day(uuid, date)           from public, anon, authenticated;
revoke all on function public.task_last_report_at(uuid)           from public, anon, authenticated;
revoke all on function public.task_next_report_on(uuid)           from public, anon, authenticated;

/* ── 3. The card: 0644's, with where the updates stand ───────────────────── */

create or replace function public.task_card(p_task uuid, p_today date)
returns jsonb
language sql
stable
security invoker
set search_path to ''
as $function$
  select jsonb_build_object(
    'id',            t.id,
    'task_no',       t.task_no,
    'title',         t.title,
    'priority',      t.priority,
    'progress',      t.progress,
    'status_id',     t.status_id,
    'status_label',  st.label,
    'stage',         st.stage,
    'start_on',      t.start_on,
    'due_on',        t.due_on,
    'project_id',    t.project_id,
    'project_name',  p.name,
    'project_hue',   p.hue,
    'assigned_to',   t.assigned_to,
    'assignee_name', public.task_staff_name(t.assigned_to),
    'created_by',    t.created_by,
    'creator_name',  public.task_login_name(t.created_by),
    'created_at',    t.created_at,
    'updated_at',    t.updated_at,
    'completed_at',  t.completed_at,
    'is_overdue',    st.stage in ('todo', 'doing', 'waiting')
                     and t.due_on is not null and t.due_on < p_today,
    'is_mine',       t.assigned_to is not null and t.assigned_to = public.my_staff_id(),
    'is_given',      t.created_by = auth.uid(),
    'notes',         (select count(*) from public.staff_task_updates u
                       where u.task_id = t.id and u.kind <> 'created'),
    -- 0647
    'report_every',   t.report_every,
    'last_report_at', case when t.report_every is not null then public.task_last_report_at(t.id) end,
    'next_report_on', nr.next_on,
    'report_state',   case
                        when nr.next_on is null then null
                        when nr.next_on < p_today then 'late'
                        when nr.next_on = p_today then 'due'
                        else 'ok'
                      end
  )
  from public.staff_tasks t
  join public.task_statuses st on st.id = t.status_id
  left join public.task_projects p on p.id = t.project_id
  -- Only open work is owed an update.
  cross join lateral (
    select case
             when t.report_every is not null and st.stage in ('todo', 'doing', 'waiting')
             then public.task_next_report_on(t.id)
           end as next_on
  ) nr
  where t.id = p_task
$function$;

revoke all on function public.task_card(uuid, date) from public, anon, authenticated;

/* ── 4. task_list: 0644's, with p_due = 'report' ─────────────────────────── */

create or replace function public.task_list(
  p_box      text default 'mine',
  p_stage    text default null,
  p_status   uuid default null,
  p_priority text default null,
  p_project  uuid default null,
  p_assignee uuid default null,
  p_assigner uuid default null,
  p_due      text default null,
  p_search   text default null,
  p_limit    integer default 300
)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_school   uuid := public.current_school_id();
  v_me       uuid := public.my_staff_id();
  v_uid      uuid := auth.uid();
  v_today    date := public.task_today();
  v_over     boolean;
  v_projects uuid[];
  v_search   text := nullif(btrim(coalesce(p_search, '')), '');
  v_no       integer;
begin
  if v_school is null or v_uid is null or not public.task_may('view') then
    raise exception 'Tasks are not open to this login.' using errcode = '42501';
  end if;

  v_over := public.task_may('approve');
  select coalesce(array_agg(m.project_id), '{}') into v_projects
    from public.task_project_members m where m.staff_id = v_me;

  -- "T-12", "t12" or "12" finds task 12 as well as any title containing it.
  if v_search ~ '^[Tt]?-?\s*[0-9]{1,9}$' then
    v_no := regexp_replace(v_search, '[^0-9]', '', 'g')::integer;
  end if;

  return coalesce((
    select jsonb_agg(public.task_card(x.id, v_today) order by x.rank_open, x.rank_late,
                     x.due_on nulls last, x.rank_priority, x.created_at desc)
      from (
        select t.id, t.due_on, t.created_at,
               case when st.stage in ('todo', 'doing', 'waiting') then 0 else 1 end as rank_open,
               case when st.stage in ('todo', 'doing', 'waiting')
                         and t.due_on < v_today then 0 else 1 end as rank_late,
               case t.priority when 'urgent' then 0 when 'high' then 1
                               when 'normal' then 2 else 3 end as rank_priority
          from public.staff_tasks t
          join public.task_statuses st on st.id = t.status_id
         where t.school_id = v_school
           -- what the caller may see at all
           and (v_over
                or t.created_by = v_uid
                or (v_me is not null and t.assigned_to = v_me)
                or t.project_id = any (v_projects))
           -- which box
           and case coalesce(p_box, 'mine')
                 when 'mine'     then v_me is not null and t.assigned_to = v_me
                 when 'assigned' then t.created_by = v_uid
                                      and t.assigned_to is distinct from v_me
                 when 'project'  then t.project_id = p_project
                 else true
               end
           -- filters
           and (p_stage is null
                or (p_stage = 'open'   and st.stage in ('todo', 'doing', 'waiting'))
                or (p_stage = 'closed' and st.stage in ('done', 'dropped'))
                or st.stage = p_stage)
           and (p_status   is null or t.status_id = p_status)
           and (p_priority is null or t.priority = p_priority)
           and (p_project  is null or t.project_id = p_project)
           and (p_assignee is null or t.assigned_to = p_assignee)
           and (p_assigner is null or t.created_by = p_assigner)
           and (p_due is null
                or (p_due = 'overdue' and t.due_on < v_today
                    and st.stage in ('todo', 'doing', 'waiting'))
                or (p_due = 'today' and t.due_on = v_today)
                or (p_due = 'week'  and t.due_on between v_today and v_today + 6)
                or (p_due = 'none'  and t.due_on is null)
                -- 0647: an update is due today or late
                or (p_due = 'report' and t.report_every is not null
                    and st.stage in ('todo', 'doing', 'waiting')
                    and public.task_next_report_on(t.id) <= v_today))
           and (v_search is null
                or t.title ilike '%' || v_search || '%'
                or t.details ilike '%' || v_search || '%'
                or (v_no is not null and t.task_no = v_no))
         order by 4, 5, t.due_on nulls last, 6, t.created_at desc
         limit greatest(1, least(coalesce(p_limit, 300), 500))
      ) x), '[]'::jsonb);
end
$function$;

/* ── 5. Create and edit, with the frequency ──────────────────────────────── */

drop function if exists public.task_create(text, uuid, text, text, date, date, uuid, uuid);

create or replace function public.task_create(
  p_title        text,
  p_assignee     uuid,
  p_details      text default null,
  p_priority     text default 'normal',
  p_due_on       date default null,
  p_start_on     date default null,
  p_project      uuid default null,
  p_status       uuid default null,
  p_report_every integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school  uuid := public.current_school_id();
  v_me      uuid := public.my_staff_id();
  v_uid     uuid := auth.uid();
  v_title   text := btrim(coalesce(p_title, ''));
  v_details text := nullif(btrim(coalesce(p_details, '')), '');
  v_every   smallint;
  v_status  public.task_statuses;
  v_no      integer;
  v_task    uuid;
  v_update  uuid;
begin
  if v_school is null or v_uid is null or not public.task_may('edit') then
    raise exception 'Your role cannot create tasks here.' using errcode = '42501';
  end if;
  if v_title = '' then
    raise exception 'Give the task a title.' using errcode = 'P0001';
  end if;
  if length(v_title) > 160 then
    raise exception 'Keep the title under 160 characters.' using errcode = 'P0001';
  end if;
  if p_assignee is null or not public.task_assignable(p_assignee) then
    raise exception 'Choose somebody on the staff to do it.' using errcode = 'P0001';
  end if;
  if coalesce(p_priority, 'normal') not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'That priority is not one of low, normal, high or urgent.' using errcode = 'P0001';
  end if;
  if p_due_on is not null and p_start_on is not null and p_due_on < p_start_on then
    raise exception 'The due date is before the start date.' using errcode = 'P0001';
  end if;
  if p_report_every is not null and p_report_every <> 0 and p_report_every not between 1 and 30 then
    raise exception 'Ask for an update every 1 to 30 days, or not at all.' using errcode = 'P0001';
  end if;
  v_every := nullif(p_report_every, 0);

  if p_project is not null then
    if not exists (select 1 from public.task_projects p
                    where p.id = p_project and p.school_id = v_school and not p.is_archived) then
      raise exception 'That project is archived or no longer exists.' using errcode = 'P0001';
    end if;
    if not public.task_may('approve') and not exists (
         select 1 from public.task_project_members m
          where m.project_id = p_project and m.staff_id = v_me) then
      raise exception 'You are not on that project''s team, so you cannot add tasks to it.'
        using errcode = '42501';
    end if;
  end if;

  perform public.task_ensure_statuses(v_school);

  if p_status is not null then
    select * into v_status from public.task_statuses
     where id = p_status and school_id = v_school and is_active;
    if not found then
      raise exception 'That status is switched off or no longer exists.' using errcode = 'P0001';
    end if;
  else
    select * into v_status from public.task_statuses
     where school_id = v_school and is_default and is_active;
    if not found then
      select * into v_status from public.task_statuses
       where school_id = v_school and is_active and stage = 'todo'
       order by sort_order limit 1;
    end if;
    if not found then
      raise exception 'Tasks has no starting status. Set one up in Settings → Tasks.' using errcode = 'P0001';
    end if;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('staff_tasks:' || v_school::text, 0));
  select coalesce(max(task_no), 0) + 1 into v_no from public.staff_tasks where school_id = v_school;

  insert into public.staff_tasks (
    school_id, task_no, project_id, title, details, status_id, priority, progress,
    start_on, due_on, assigned_to, created_by, completed_at, report_every, report_since)
  values (
    v_school, v_no, p_project, v_title, v_details, v_status.id, coalesce(p_priority, 'normal'),
    case when v_status.stage = 'done' then 100 else 0 end,
    p_start_on, p_due_on, p_assignee, v_uid,
    case when v_status.stage = 'done' then now() end,
    v_every,
    case when v_every is not null then public.task_today() end)
  returning id into v_task;

  insert into public.staff_task_updates (school_id, task_id, author, kind, to_status_id, assignee_id)
  values (v_school, v_task, v_uid, 'created', v_status.id, p_assignee)
  returning id into v_update;

  -- Given work in a project is being on its team.
  if p_project is not null then
    insert into public.task_project_members (project_id, staff_id, school_id, role)
    values (p_project, p_assignee, v_school, 'member')
    on conflict (project_id, staff_id) do nothing;
  end if;

  return jsonb_build_object('id', v_task, 'task_no', v_no, 'update_id', v_update);
end
$function$;

drop function if exists public.task_edit(uuid, text, uuid, text, text, date, date, uuid);

-- Change what the task IS: title, description, who, when, priority, project,
-- and how often it should be reported on. The whole form is sent back; a null
-- date means "no date" — but a null p_report_every means "as it is", for the
-- clients that predate it.
create or replace function public.task_edit(
  p_task         uuid,
  p_title        text,
  p_assignee     uuid,
  p_details      text default null,
  p_priority     text default 'normal',
  p_due_on       date default null,
  p_start_on     date default null,
  p_project      uuid default null,
  p_report_every integer default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school   uuid := public.current_school_id();
  v_me       uuid := public.my_staff_id();
  v_uid      uuid := auth.uid();
  v_standing text := public.task_standing(p_task);
  v_title    text := btrim(coalesce(p_title, ''));
  v_details  text := nullif(btrim(coalesce(p_details, '')), '');
  t          public.staff_tasks;
  v_every    smallint;
  v_changes  text[] := '{}';
  v_reassign boolean;
  v_update   uuid;
begin
  if v_standing is null or v_standing not in ('oversight', 'creator', 'coordinator') then
    raise exception 'Only whoever assigned this task, or its project''s coordinator, can change it.'
      using errcode = '42501';
  end if;

  select * into t from public.staff_tasks where id = p_task for update;

  if v_title = '' then
    raise exception 'Give the task a title.' using errcode = 'P0001';
  end if;
  if length(v_title) > 160 then
    raise exception 'Keep the title under 160 characters.' using errcode = 'P0001';
  end if;
  if coalesce(p_priority, 'normal') not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'That priority is not one of low, normal, high or urgent.' using errcode = 'P0001';
  end if;
  if p_due_on is not null and p_start_on is not null and p_due_on < p_start_on then
    raise exception 'The due date is before the start date.' using errcode = 'P0001';
  end if;
  v_every := t.report_every;
  if p_report_every is not null then
    if p_report_every <> 0 and p_report_every not between 1 and 30 then
      raise exception 'Ask for an update every 1 to 30 days, or not at all.' using errcode = 'P0001';
    end if;
    v_every := nullif(p_report_every, 0);
  end if;

  v_reassign := p_assignee is distinct from t.assigned_to;
  if v_reassign and (p_assignee is null or not public.task_assignable(p_assignee)) then
    raise exception 'Choose somebody on the staff to do it.' using errcode = 'P0001';
  end if;

  if p_project is distinct from t.project_id and p_project is not null then
    if not exists (select 1 from public.task_projects p
                    where p.id = p_project and p.school_id = v_school and not p.is_archived) then
      raise exception 'That project is archived or no longer exists.' using errcode = 'P0001';
    end if;
    if not public.task_may('approve') and not exists (
         select 1 from public.task_project_members m
          where m.project_id = p_project and m.staff_id = v_me) then
      raise exception 'You are not on that project''s team, so you cannot move tasks into it.'
        using errcode = '42501';
    end if;
  end if;

  if v_title <> t.title then
    v_changes := v_changes || ('Renamed from "' || t.title || '"');
  end if;
  if v_details is distinct from t.details then
    v_changes := v_changes || 'Description edited'::text;
  end if;
  if coalesce(p_priority, 'normal') <> t.priority then
    v_changes := v_changes || ('Priority ' || initcap(t.priority) || ' → ' || initcap(coalesce(p_priority, 'normal')));
  end if;
  if p_due_on is distinct from t.due_on then
    v_changes := v_changes || (case
      when p_due_on is null then 'Due date removed'
      when t.due_on is null then 'Due ' || to_char(p_due_on, 'DD Mon YYYY')
      else 'Due ' || to_char(t.due_on, 'DD Mon') || ' → ' || to_char(p_due_on, 'DD Mon YYYY') end);
  end if;
  if p_start_on is distinct from t.start_on then
    v_changes := v_changes || (case
      when p_start_on is null then 'Start date removed'
      else 'Starts ' || to_char(p_start_on, 'DD Mon YYYY') end);
  end if;
  if p_project is distinct from t.project_id then
    v_changes := v_changes || (case
      when p_project is null then 'Taken out of its project'
      else 'Moved to ' || (select p.name from public.task_projects p where p.id = p_project) end);
  end if;
  if v_every is distinct from t.report_every then
    v_changes := v_changes || (case
      when v_every is null then 'Regular updates no longer asked'
      when v_every = 1 then 'An update asked every day'
      when v_every = 7 then 'An update asked every week'
      else 'An update asked every ' || v_every || ' days' end);
  end if;

  if not v_reassign and cardinality(v_changes) = 0 then
    raise exception 'Nothing was changed.' using errcode = 'P0001';
  end if;

  update public.staff_tasks
     set title        = v_title,
         details      = v_details,
         priority     = coalesce(p_priority, 'normal'),
         due_on       = p_due_on,
         start_on     = p_start_on,
         project_id   = p_project,
         assigned_to  = p_assignee,
         report_every = v_every,
         -- A new frequency is counted from today, not from the last update:
         -- asking for daily updates on an old task must not make it late at once.
         report_since = case
                          when v_every is null then null
                          when v_every is distinct from t.report_every then public.task_today()
                          else report_since
                        end,
         updated_at   = now()
   where id = p_task;

  insert into public.staff_task_updates (school_id, task_id, author, kind, note, assignee_id)
  values (
    v_school, p_task, v_uid,
    case when v_reassign then 'assigned' else 'edited' end,
    nullif(array_to_string(v_changes, ' · '), ''),
    case when v_reassign then p_assignee end)
  returning id into v_update;

  if p_project is not null and p_assignee is not null then
    insert into public.task_project_members (project_id, staff_id, school_id, role)
    values (p_project, p_assignee, v_school, 'member')
    on conflict (project_id, staff_id) do nothing;
  end if;

  return jsonb_build_object('update_id', v_update, 'reassigned', v_reassign);
end
$function$;

/* ── 6. The dashboard: 0644's, with the updates owed ─────────────────────── */

create or replace function public.task_dashboard(p_scope text default 'me')
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
  v_me     uuid := public.my_staff_id();
  v_uid    uuid := auth.uid();
  v_today  date := public.task_today();
  v_over   boolean;
  v_scope  text;
  v_week   timestamptz := now() - interval '7 days';
  v_result jsonb;
begin
  if v_school is null or v_uid is null or not public.task_may('view') then
    raise exception 'Tasks are not open to this login.' using errcode = '42501';
  end if;

  v_over  := public.task_may('approve');
  v_scope := case when p_scope = 'school' and v_over then 'school' else 'me' end;

  with base as (
    select t.*, st.stage, st.label as status_label, st.sort_order as status_sort,
           st.stage in ('todo', 'doing', 'waiting') as is_open,
           -- 0647: the day the holder's next update is due, for open work that asks for one
           case when t.report_every is not null and st.stage in ('todo', 'doing', 'waiting')
                then public.task_next_report_on(t.id) end as next_report
      from public.staff_tasks t
      join public.task_statuses st on st.id = t.status_id
     where t.school_id = v_school
       and (v_scope = 'school'
            or (v_me is not null and t.assigned_to = v_me)
            or t.created_by = v_uid)
  ),
  mine as (
    select * from base where v_me is not null and assigned_to = v_me
  ),
  given as (
    select * from base where created_by = v_uid and assigned_to is distinct from v_me
  )
  select jsonb_build_object(
    'today',    v_today,
    'scope',    v_scope,
    'oversees', v_over,
    'linked',   v_me is not null,
    'mine', (select jsonb_build_object(
        'open',       count(*) filter (where is_open),
        'overdue',    count(*) filter (where is_open and due_on < v_today),
        'due_today',  count(*) filter (where is_open and due_on = v_today),
        'due_week',   count(*) filter (where is_open and due_on between v_today and v_today + 6),
        'waiting',    count(*) filter (where stage = 'waiting'),
        'done_week',  count(*) filter (where stage = 'done' and completed_at >= v_week),
        'total',      count(*),
        'report_due', count(*) filter (where next_report <= v_today))
        from mine),
    'given', (select jsonb_build_object(
        'open',        count(*) filter (where is_open),
        'overdue',     count(*) filter (where is_open and due_on < v_today),
        'due_today',   count(*) filter (where is_open and due_on = v_today),
        'waiting',     count(*) filter (where stage = 'waiting'),
        'done_week',   count(*) filter (where stage = 'done' and completed_at >= v_week),
        'total',       count(*),
        'report_late', count(*) filter (where next_report < v_today))
        from given),
    'all', (select jsonb_build_object(
        'open',        count(*) filter (where is_open),
        'overdue',     count(*) filter (where is_open and due_on < v_today),
        'done_week',   count(*) filter (where stage = 'done' and completed_at >= v_week),
        'total',       count(*),
        'report_late', count(*) filter (where next_report < v_today))
        from base),
    'by_status', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'id', s.id, 'label', s.label, 'stage', s.stage,
                 'count', (select count(*) from base b where b.status_id = s.id))
               order by s.sort_order, s.label)
          from public.task_statuses s
         where s.school_id = v_school
           and (s.is_active or exists (select 1 from base b where b.status_id = s.id))), '[]'::jsonb),
    'by_priority', (select jsonb_build_object(
        'urgent', count(*) filter (where is_open and priority = 'urgent'),
        'high',   count(*) filter (where is_open and priority = 'high'),
        'normal', count(*) filter (where is_open and priority = 'normal'),
        'low',    count(*) filter (where is_open and priority = 'low'))
        from base),
    'projects', coalesce((
        select jsonb_agg(x.j order by x.open_count desc, x.name)
          from (
            select p.name, count(*) filter (where b.is_open) as open_count,
                   jsonb_build_object(
                     'id', p.id, 'name', p.name, 'hue', p.hue,
                     'open',    count(*) filter (where b.is_open),
                     'overdue', count(*) filter (where b.is_open and b.due_on < v_today),
                     'done',    count(*) filter (where b.stage = 'done'),
                     'total',   count(*)) as j
              from base b
              join public.task_projects p on p.id = b.project_id
             group by p.id, p.name, p.hue
          ) x), '[]'::jsonb),
    -- Who is carrying the work: everyone, for oversight; the people I gave
    -- work to, for anybody else.
    'people', coalesce((
        select jsonb_agg(x.j order by x.open_count desc, x.name)
          from (
            select public.task_staff_name(b.assigned_to) as name,
                   count(*) filter (where b.is_open) as open_count,
                   jsonb_build_object(
                     'staff_id', b.assigned_to,
                     'name', public.task_staff_name(b.assigned_to),
                     'open',      count(*) filter (where b.is_open),
                     'overdue',   count(*) filter (where b.is_open and b.due_on < v_today),
                     'done_week', count(*) filter (where b.stage = 'done' and b.completed_at >= v_week)) as j
              from base b
             where b.assigned_to is not null
               and (v_scope = 'school' or (b.created_by = v_uid and b.assigned_to is distinct from v_me))
             group by b.assigned_to
             order by count(*) filter (where b.is_open) desc
             limit 12
          ) x), '[]'::jsonb),
    'due_soon', coalesce((
        select jsonb_agg(public.task_card(y.id, v_today)
                         order by y.due_on, y.rank_priority)
          from (
            select b.id, b.due_on,
                   case b.priority when 'urgent' then 0 when 'high' then 1
                                   when 'normal' then 2 else 3 end as rank_priority
              from base b
             where b.is_open and b.due_on is not null and b.due_on <= v_today + 6
             order by b.due_on, 3
             limit 8
          ) y), '[]'::jsonb),
    -- 0647. The updates owed: mine that are due today or late, and anybody
    -- else's that are late — the earliest missed first.
    'reports', coalesce((
        select jsonb_agg(public.task_card(r.id, v_today) order by r.next_report, r.task_no)
          from (
            select b.id, b.next_report, b.task_no
              from base b
             where (v_me is not null and b.assigned_to = v_me and b.next_report <= v_today)
                or (b.assigned_to is distinct from v_me and b.next_report < v_today)
             order by b.next_report, b.task_no
             limit 8
          ) r), '[]'::jsonb),
    'recent', coalesce((
        select jsonb_agg(z.j order by z.created_at desc)
          from (
            select u.created_at,
                   jsonb_build_object(
                     'id', u.id, 'task_id', b.id, 'task_no', b.task_no, 'title', b.title,
                     'kind', u.kind, 'note', u.note,
                     'author_name', public.task_login_name(u.author),
                     'mine', u.author = v_uid,
                     'to_status', ts.label, 'to_stage', ts.stage,
                     'progress', u.progress,
                     'assignee_name', public.task_staff_name(u.assignee_id),
                     'created_at', u.created_at) as j
              from public.staff_task_updates u
              join base b on b.id = u.task_id
              left join public.task_statuses ts on ts.id = u.to_status_id
             order by u.created_at desc
             limit 12
          ) z), '[]'::jsonb)
  ) into v_result;

  return v_result;
end
$function$;

/* ── 7. The reminder sweep ───────────────────────────────────────────────── */

-- Every task whose update is due or late and whose holder has not been
-- reminded today, claimed for today in the same act, from p_hour to four hours
-- after it in each school's own time, on that school's working days only.
-- The route rings what this returns; a second call the same day returns
-- nothing for the same task.
create or replace function public.task_claim_report_reminders(p_hour integer default 15)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  r       record;
  v_now   timestamp;
  v_today date;
  v_next  date;
  v_late  boolean;
  v_out   jsonb := '[]'::jsonb;
begin
  for r in
    select t.id, t.school_id, t.task_no, t.title, t.report_every, t.created_by,
           t.report_reminded_on, t.report_flagged_for,
           s.profile_id as assignee_profile,
           public.task_staff_name(t.assigned_to) as assignee_name
      from public.staff_tasks t
      join public.task_statuses st on st.id = t.status_id
      join public.staff s on s.id = t.assigned_to
     where t.report_every is not null
       and st.stage in ('todo', 'doing', 'waiting')
       and s.profile_id is not null
       and s.status = 'active'
     order by t.school_id, t.task_no
     for update of t skip locked
  loop
    v_now   := now() at time zone public.task_school_zone(r.school_id);
    v_today := v_now::date;

    continue when extract(hour from v_now) < p_hour or extract(hour from v_now) > p_hour + 4;
    continue when r.report_reminded_on is not null and r.report_reminded_on >= v_today;
    continue when public.leave_day_class(r.school_id, v_today) <> 'working';

    v_next := public.task_next_report_on(r.id);
    continue when v_next is null or v_next > v_today;
    v_late := v_next < v_today;

    update public.staff_tasks
       set report_reminded_on = v_today,
           report_flagged_for = case when v_late then v_next else report_flagged_for end
     where id = r.id;

    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'task_id',          r.id,
      'school_id',        r.school_id,
      'task_no',          r.task_no,
      'title',            r.title,
      'report_every',     r.report_every,
      'assignee_profile', r.assignee_profile,
      'assignee_name',    r.assignee_name,
      'creator',          r.created_by,
      'next_report_on',   v_next,
      'late',             v_late,
      -- Once per missed date, and never to somebody about their own task.
      'tell_creator',     v_late
                          and r.report_flagged_for is distinct from v_next
                          and r.created_by is not null
                          and r.created_by is distinct from r.assignee_profile));
  end loop;

  return v_out;
end
$function$;

revoke all on function public.task_claim_report_reminders(integer) from public, anon, authenticated;
grant execute on function public.task_claim_report_reminders(integer) to service_role;

/* ── 8. The client surface for the new signatures ────────────────────────── */

revoke all on function public.task_create(text, uuid, text, text, date, date, uuid, uuid, integer) from public, anon;
revoke all on function public.task_edit(uuid, text, uuid, text, text, date, date, uuid, integer)  from public, anon;
grant execute on function public.task_create(text, uuid, text, text, date, date, uuid, uuid, integer) to authenticated;
grant execute on function public.task_edit(uuid, text, uuid, text, text, date, date, uuid, integer)  to authenticated;

/* ── 9. The clock ────────────────────────────────────────────────────────── */

-- Hourly at :23, through 0479's signer. The function decides the hour per
-- school, so a school in another zone is reminded at its own 15:00.
do $$
begin
  if to_regprocedure('cron.schedule(text,text,text)') is not null
     and to_regprocedure('public.dispatch_sweep_now(text,text)') is not null then
    perform cron.schedule(
      'sweep-task-reminders',
      '23 * * * *',
      $job$select public.dispatch_sweep_now('/api/tasks/report-reminders', 'ALERTS_DISPATCH_SECRET')$job$);
  end if;
end $$;

notify pgrst, 'reload schema';

commit;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'staff_tasks'
                    and column_name = 'report_every') then
    raise exception 'staff_tasks.report_every is missing';
  end if;

  if to_regprocedure('public.task_create(text, uuid, text, text, date, date, uuid, uuid, integer)') is null
     or to_regprocedure('public.task_edit(uuid, text, uuid, text, text, date, date, uuid, integer)') is null then
    raise exception 'the new task_create / task_edit are missing';
  end if;
  if to_regprocedure('public.task_create(text, uuid, text, text, date, date, uuid, uuid)') is not null
     or to_regprocedure('public.task_edit(uuid, text, uuid, text, text, date, date, uuid)') is not null then
    raise exception 'an old task_create / task_edit is still there for PostgREST to trip on';
  end if;

  if has_function_privilege('authenticated', 'public.task_next_report_on(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.task_claim_report_reminders(integer)', 'execute') then
    raise exception 'an internal task helper is callable by a client';
  end if;
  if not has_function_privilege('authenticated',
       'public.task_create(text, uuid, text, text, date, date, uuid, uuid, integer)', 'execute') then
    raise exception 'staff cannot create tasks any more';
  end if;

  -- Nested, not one condition: PL/pgSQL plans an IF's whole expression, and
  -- `cron.job` does not exist where pg_cron is not installed.
  if to_regclass('cron.job') is not null
     and to_regprocedure('public.dispatch_sweep_now(text,text)') is not null then
    if not exists (select 1 from cron.job where jobname = 'sweep-task-reminders' and active) then
      raise exception 'the task reminder sweep is not scheduled';
    end if;
  end if;
end $$;
