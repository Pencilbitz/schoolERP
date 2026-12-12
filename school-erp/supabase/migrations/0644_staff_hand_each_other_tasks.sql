-- =============================================================================
-- 0644 — staff hand each other tasks, and follow them to done
--
-- ── What a school asked for ──────────────────────────────────────────────────
-- A way for one member of staff to give another a piece of work — "print the
-- annual-day invitations by Friday" — and for both of them to see where it
-- stands without asking: a dashboard, "my tasks", "tasks I assigned", filters,
-- and a running trail of updates on each task. Projects group the work of a
-- team (Annual Day, NAAC visit), each with one or more COORDINATORS who see and
-- steer every task in it. The statuses are the school's own words, each saying
-- which of five stages it counts as, so "Waiting for the principal" can be a
-- status without the dashboard losing track of what is still open.
--
-- Staff only. Parents and students hold no grant and no function here answers
-- them anything: every entry point resolves the caller's `staff` row or the
-- `tasks` grant, and a portal login has neither.
--
-- ── The grant: `tasks` ───────────────────────────────────────────────────────
-- A new page key, registered the way 0549 registered `helpdesk`, and with the
-- same reading of its three ticks:
--
--   view     open Tasks; see what you gave, what you were given, and every
--            task of a project you are on;
--   edit     create a task and assign it to anybody on the staff;
--   approve  OVERSIGHT — every task in the school — and the Tasks settings:
--            statuses and projects.
--
-- Every existing STAFF role receives view + edit, and the Administrator role
-- receives all five, so a staffroom can use it the day it ships. That is a
-- deliberate departure from 0549, which ticked the help desk for the
-- Administrator only: handing a colleague work is something every member of
-- staff does, and a module that opens for nobody until each role is edited is
-- one that nobody finds. Roles with `scope = 'staff'` only — the Parent and
-- Student roles are not touched (see the parents-default-role rule).
--
-- ── Why every read and write is a function ───────────────────────────────────
-- The tables are RLS-enabled with NO policies and no table grants. The web and
-- the Flutter app both go through the definer functions below, so the rule for
-- who may see a task is written once — `task_standing()` — rather than once as
-- a policy, once in TypeScript and once in Dart. The app calls these by name;
-- treat their arguments and the JSON they return as a contract.
--
-- ── Who may do what to one task ──────────────────────────────────────────────
--   oversight    tasks:approve (or a school administrator)  — everything
--   creator      whoever created it                         — edit, reassign,
--                                                              move, delete
--   coordinator  a coordinator of its project               — edit, reassign,
--                                                              move
--   assignee     the person doing it                         — move its status
--                                                              and progress
--   member       on its project's team                       — read, add a note
--
-- ── Notifications ────────────────────────────────────────────────────────────
-- Not here. Every write returns the id of the update row it wrote, and the
-- caller hands that id to the web's `notifyTaskUpdate` (or, from the phone, to
-- `/api/mobile/tasks/notify`), which rings the bell AND pushes to the device.
-- A bell rung from SQL would reach the bell and never the phone; see 0616 for
-- why the push half cannot live in the database.
-- =============================================================================

begin;

set local lock_timeout = '5s';

/* ── 1. The page key ─────────────────────────────────────────────────────── */

insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('tasks', 'Tasks & Projects',
   'Work staff assign to each other, the updates on it, projects and their coordinators',
   'page',
   'tasks',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   62, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      label           = excluded.label,
      description     = excluded.description,
      allowed_actions = excluded.allowed_actions,
      is_active       = true;

-- Every staff role: open it and hand work out. The Administrator: everything.
-- The legacy sync (0027) mirrors each tick into `iam.role_grants` because the
-- resource above now names `tasks` as its legacy key.
insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select r.school_id, r.id, 'tasks',
       true, true,
       r.name = 'Administrator', r.name = 'Administrator', r.name = 'Administrator'
  from public.roles r
 where r.scope = 'staff'
   and r.school_id is not null
on conflict (role_id, page_key) do nothing;

-- The administrators' bypass, said in the new vocabulary (0600 step 3), so the
-- wildcard holds when the `profiles.role = 'admin'` short-circuit goes.
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, 'tasks', a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.actions a
where a.action = any (
  array['view','create','edit','delete','approve','reject','export','import',
        'print','share','configure','invoke']::text[])
on conflict (role_id, resource_path, action) do nothing;

-- New schools: the template every school is created from. 0611's definition,
-- with `tasks` added to each role — and nothing else changed.
create or replace function public.starting_role_grants()
returns table(role_name text, page_key text, can_view boolean, can_edit boolean,
              can_approve boolean, can_export boolean, can_print boolean)
language sql
immutable
set search_path to ''
as $function$
  /* The Administrator holds every staff page key, in full. */
  select 'Administrator', key, true, true, true, true, true
    from unnest(array[
      'dashboard','admissions','admission_fees','admission_forms','students',
      'student_letters','student_leave','staff','leave_management','payroll',
      'academics','subjects','timetable','attendance','exams','health',
      'promotion','fees','communication','communication_chat','transport',
      'departments','roles','accounts','audit_logs','integrations',
      'subscription','inventory','library','front_office','discipline',
      -- 0601. Named last rather than beside `front_office` so the diff against
      -- the previous definition is one line, not a reflowed block.
      'helpdesk',
      -- 0602, and for the same reason. Beside `discipline` would read as the
      -- pair they are, but they are NOT a pair anywhere else: this is the one
      -- role that holds both, and every other role in this function holds
      -- neither. Only the Administrator; see the header.
      'discipline_counseling',
      -- 0644. Every role below holds it too: handing a colleague work is
      -- something the whole staffroom does.
      'tasks',
      'settings'
    ]) as key

  union all
  /* A class teacher: their register, their marks, and the lists behind them. */
  select 'Teacher', key, true, edit, false, false, print
    from (values
      ('dashboard',     false, false),
      ('students',      false, true ),
      ('student_leave', false, false),
      ('academics',     false, false),
      -- Without this, marks entry reports a permission failure as missing data.
      ('subjects',      false, false),
      ('timetable',     false, false),
      ('attendance',    true,  false),
      ('exams',         true,  true ),
      ('communication', false, false),
      ('tasks',         true,  false)
    ) as t(key, edit, print)

  union all
  /* The counter: money, the children it is collected from, and the year it
     belongs to. `admission_fees` is not optional — `fee_receipts_insert` is
     gated on it, so without it no fee can be taken at all. */
  select 'Accountant', key, true, edit, false, export, print
    from (values
      ('dashboard',      false, false, false),
      ('students',       false, false, false),
      ('academics',      false, false, false),
      ('fees',           true,  true,  true ),
      ('admission_fees', true,  true,  true ),
      ('tasks',          true,  false, false)
    ) as t(key, edit, export, print)

  union all
  /* The front desk: the admission funnel and the enquiries feeding it. */
  select 'Front Desk', key, true, edit, false, false, print
    from (values
      ('dashboard',        false, false),
      ('admissions',       true,  true ),
      ('admission_fees',   true,  false),
      ('admission_forms',  false, false),
      ('students',         false, false),
      ('front_office',     true,  false),
      ('communication',    false, false),
      ('tasks',            true,  false)
    ) as t(key, edit, print)
$function$;

/* ── 2. The tables ───────────────────────────────────────────────────────── */

-- The school's own words for where a task is. `stage` is what the words MEAN,
-- and it is the only thing the dashboards, "overdue" and the open/closed split
-- read — so a school can call a stage anything without breaking a count.
create table public.task_statuses (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  label       text not null check (length(btrim(label)) between 1 and 40),
  stage       text not null check (stage in ('todo', 'doing', 'waiting', 'done', 'dropped')),
  sort_order  smallint not null default 0,
  is_default  boolean not null default false,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

create unique index task_statuses_label_uq
  on public.task_statuses (school_id, lower(btrim(label)));
create unique index task_statuses_one_default
  on public.task_statuses (school_id) where is_default;

create table public.task_projects (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null check (length(btrim(name)) between 1 and 80),
  description  text check (description is null or length(description) <= 2000),
  -- The project's colour, as a hue through `@/lib/hue` on the web.
  hue          smallint not null default 260 check (hue between 0 and 359),
  starts_on    date,
  ends_on      date,
  is_archived  boolean not null default false,
  created_by   uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create unique index task_projects_name_uq
  on public.task_projects (school_id, lower(btrim(name)));

create table public.task_project_members (
  project_id  uuid not null references public.task_projects(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  school_id   uuid not null references public.schools(id) on delete cascade,
  role        text not null default 'member' check (role in ('coordinator', 'member')),
  added_at    timestamptz not null default now(),
  primary key (project_id, staff_id)
);

create index task_project_members_staff on public.task_project_members (staff_id);

create table public.staff_tasks (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  -- "T-12": numbered per school, in the order they were made.
  task_no       integer not null,
  project_id    uuid references public.task_projects(id) on delete set null,
  title         text not null check (length(btrim(title)) between 1 and 160),
  details       text check (details is null or length(details) <= 4000),
  status_id     uuid not null references public.task_statuses(id),
  priority      text not null default 'normal'
                check (priority in ('low', 'normal', 'high', 'urgent')),
  progress      smallint not null default 0 check (progress between 0 and 100),
  start_on      date,
  due_on        date,
  -- A STAFF row, not a login: work can be given to somebody whose login is
  -- made later. Set null rather than blocking a staff record's deletion.
  assigned_to   uuid references public.staff(id) on delete set null,
  -- A LOGIN, not a staff row: an administrator never linked to an employee
  -- record can still hand out work, and is still its creator.
  created_by    uuid references public.profiles(id) on delete set null default auth.uid(),
  completed_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (school_id, task_no),
  check (due_on is null or start_on is null or due_on >= start_on)
);

create index staff_tasks_assignee on public.staff_tasks (school_id, assigned_to);
create index staff_tasks_creator  on public.staff_tasks (school_id, created_by);
create index staff_tasks_project  on public.staff_tasks (project_id) where project_id is not null;
create index staff_tasks_due      on public.staff_tasks (school_id, due_on);

-- The trail. One row per act: created, a note, a status or progress move,
-- a reassignment, an edit. Never updated; deleted only with its task.
create table public.staff_task_updates (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  task_id         uuid not null references public.staff_tasks(id) on delete cascade,
  author          uuid references public.profiles(id) on delete set null default auth.uid(),
  kind            text not null
                  check (kind in ('created', 'note', 'status', 'progress', 'assigned', 'edited')),
  note            text check (note is null or length(note) <= 2000),
  from_status_id  uuid references public.task_statuses(id) on delete set null,
  to_status_id    uuid references public.task_statuses(id) on delete set null,
  progress        smallint check (progress is null or progress between 0 and 100),
  assignee_id     uuid references public.staff(id) on delete set null,
  created_at      timestamptz not null default now()
);

create index staff_task_updates_task on public.staff_task_updates (task_id, created_at);
create index staff_task_updates_school on public.staff_task_updates (school_id, created_at desc);

-- Function-only, for the reason in the header.
alter table public.task_statuses        enable row level security;
alter table public.task_projects        enable row level security;
alter table public.task_project_members enable row level security;
alter table public.staff_tasks          enable row level security;
alter table public.staff_task_updates   enable row level security;

revoke all on public.task_statuses, public.task_projects, public.task_project_members,
              public.staff_tasks, public.staff_task_updates
  from anon, authenticated;

/* ── 3. Internal helpers (not callable by a client) ──────────────────────── */

-- Does the caller hold `tasks:<action>`? `can_access`'s two branches (0343) —
-- the session's role, then every role a membership holds — asked of the
-- action's own column.
create or replace function public.task_may(p_action text)
returns boolean
language sql
stable
security invoker
set search_path to ''
as $function$
  select case
    when public.is_school_admin() then true
    else
      exists (
        select 1
          from public.role_permissions rp
          join public.roles r on r.id = rp.role_id
         where rp.role_id  = (select public.active_role_id())
           and r.school_id = (select public.active_school_id())
           and rp.page_key = 'tasks'
           and rp.can_view
           and case p_action
                 when 'view'    then true
                 when 'edit'    then rp.can_edit
                 when 'approve' then rp.can_approve
                 else false
               end)
      or exists (
        select 1
          from public.school_members m
          join public.school_member_roles mr on mr.member_id = m.id
          join public.roles r on r.id = mr.role_id and r.school_id = m.school_id
          join public.role_permissions rp on rp.role_id = mr.role_id
         where m.user_id   = (select auth.uid())
           and m.school_id = (select public.active_school_id())
           and m.is_active
           and rp.page_key = 'tasks'
           and rp.can_view
           and case p_action
                 when 'view'    then true
                 when 'edit'    then rp.can_edit
                 when 'approve' then rp.can_approve
                 else false
               end)
  end
$function$;

-- The school's own today, not the server's.
create or replace function public.task_today()
returns date
language sql
stable
security invoker
set search_path to ''
as $function$
  select (now() at time zone coalesce(
            (select x.timezone from public.school_settings x
              where x.school_id = public.current_school_id()),
            'Asia/Kolkata'))::date
$function$;

-- "Asha Rao", from a staff row.
create or replace function public.task_staff_name(p_staff uuid)
returns text
language sql
stable
security invoker
set search_path to ''
as $function$
  select nullif(btrim(s.first_name || ' ' || coalesce(s.last_name, '')), '')
    from public.staff s
   where s.id = p_staff
$function$;

-- A login's name in this school: its staff row's when it has one, else the
-- profile's — an administrator without an employee record still has a name.
create or replace function public.task_login_name(p_profile uuid)
returns text
language sql
stable
security invoker
set search_path to ''
as $function$
  select coalesce(
    (select nullif(btrim(s.first_name || ' ' || coalesce(s.last_name, '')), '')
       from public.staff s
      where s.profile_id = p_profile
        and s.school_id = public.current_school_id()
      limit 1),
    (select nullif(btrim(p.full_name), '') from public.profiles p where p.id = p_profile),
    'Someone')
$function$;

-- The five statuses a school starts with, written the first time anybody needs
-- them rather than for every school in this migration: a school that never
-- opens Tasks never gets rows.
create or replace function public.task_ensure_statuses(p_school uuid)
returns void
language plpgsql
security invoker
set search_path to ''
as $function$
begin
  if p_school is null then
    return;
  end if;
  if exists (select 1 from public.task_statuses where school_id = p_school) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('task_statuses:' || p_school::text, 0));
  if exists (select 1 from public.task_statuses where school_id = p_school) then
    return;
  end if;
  insert into public.task_statuses (school_id, label, stage, sort_order, is_default)
  values
    (p_school, 'To do',       'todo',    10, true),
    (p_school, 'In progress', 'doing',   20, false),
    (p_school, 'On hold',     'waiting', 30, false),
    (p_school, 'Done',        'done',    40, false),
    (p_school, 'Cancelled',   'dropped', 50, false);
end
$function$;

-- Where the caller stands on one task, or NULL when they may not see it.
-- The one rule for "who may see / change this", used by every function below.
create or replace function public.task_standing(p_task uuid)
returns text
language plpgsql
stable
security invoker
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
  v_me     uuid := public.my_staff_id();
  v_uid    uuid := auth.uid();
  t        public.staff_tasks;
begin
  if v_school is null or v_uid is null then
    return null;
  end if;

  select * into t from public.staff_tasks where id = p_task and school_id = v_school;
  if not found then
    return null;
  end if;

  if not public.task_may('view') then
    return null;
  end if;

  if public.task_may('approve') then
    return 'oversight';
  end if;
  if t.created_by = v_uid then
    return 'creator';
  end if;
  if v_me is not null and t.project_id is not null and exists (
       select 1 from public.task_project_members m
        where m.project_id = t.project_id and m.staff_id = v_me and m.role = 'coordinator') then
    return 'coordinator';
  end if;
  if v_me is not null and t.assigned_to = v_me then
    return 'assignee';
  end if;
  if v_me is not null and t.project_id is not null and exists (
       select 1 from public.task_project_members m
        where m.project_id = t.project_id and m.staff_id = v_me) then
    return 'member';
  end if;
  return null;
end
$function$;

-- One task as both clients draw it in a list.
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
                       where u.task_id = t.id and u.kind <> 'created')
  )
  from public.staff_tasks t
  join public.task_statuses st on st.id = t.status_id
  left join public.task_projects p on p.id = t.project_id
  where t.id = p_task
$function$;

-- Is this staff row somebody the caller may hand work to?
create or replace function public.task_assignable(p_staff uuid)
returns boolean
language sql
stable
security invoker
set search_path to ''
as $function$
  select exists (
    select 1 from public.staff s
     where s.id = p_staff
       and s.school_id = public.current_school_id()
       and s.status = 'active')
$function$;

revoke all on function public.task_may(text)              from public, anon, authenticated;
revoke all on function public.task_today()                from public, anon, authenticated;
revoke all on function public.task_staff_name(uuid)       from public, anon, authenticated;
revoke all on function public.task_login_name(uuid)       from public, anon, authenticated;
revoke all on function public.task_ensure_statuses(uuid)  from public, anon, authenticated;
revoke all on function public.task_standing(uuid)         from public, anon, authenticated;
revoke all on function public.task_card(uuid, date)       from public, anon, authenticated;
revoke all on function public.task_assignable(uuid)       from public, anon, authenticated;

/* ── 4. What the clients call ────────────────────────────────────────────── */

-- Everything a Tasks screen needs before it can draw a form or a filter: who I
-- am, what I may do, the statuses, the projects I can see, and the staff list.
create or replace function public.task_setup()
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
  v_me     uuid := public.my_staff_id();
  v_over   boolean;
begin
  if v_school is null or auth.uid() is null or not public.task_may('view') then
    raise exception 'Tasks are not open to this login.' using errcode = '42501';
  end if;

  perform public.task_ensure_statuses(v_school);
  v_over := public.task_may('approve');

  return jsonb_build_object(
    'me',         v_me,
    'uid',        auth.uid(),
    'linked',     v_me is not null,
    'can_create', public.task_may('edit'),
    'oversees',   v_over,
    'today',      public.task_today(),
    'statuses', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id, 'label', s.label, 'stage', s.stage, 'sort_order', s.sort_order,
               'is_default', s.is_default, 'is_active', s.is_active,
               'in_use', (select count(*) from public.staff_tasks t where t.status_id = s.id))
             order by s.sort_order, s.label)
        from public.task_statuses s
       where s.school_id = v_school), '[]'::jsonb),
    'projects', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', p.id, 'name', p.name, 'description', p.description, 'hue', p.hue,
               'starts_on', p.starts_on, 'ends_on', p.ends_on, 'is_archived', p.is_archived,
               'my_role', (select m.role from public.task_project_members m
                            where m.project_id = p.id and m.staff_id = v_me),
               'open_tasks', (select count(*) from public.staff_tasks t
                                join public.task_statuses st on st.id = t.status_id
                               where t.project_id = p.id
                                 and st.stage in ('todo', 'doing', 'waiting')),
               'total_tasks', (select count(*) from public.staff_tasks t where t.project_id = p.id),
               'members', coalesce((
                  select jsonb_agg(jsonb_build_object(
                           'staff_id', m.staff_id,
                           'name', public.task_staff_name(m.staff_id),
                           'role', m.role)
                         order by m.role, public.task_staff_name(m.staff_id))
                    from public.task_project_members m
                   where m.project_id = p.id), '[]'::jsonb))
             order by p.is_archived, p.name)
        from public.task_projects p
       where p.school_id = v_school
         and (v_over or exists (
               select 1 from public.task_project_members m
                where m.project_id = p.id and m.staff_id = v_me))), '[]'::jsonb),
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', s.id,
               'profile_id', s.profile_id,
               'name', btrim(s.first_name || ' ' || coalesce(s.last_name, '')),
               'sub', nullif(concat_ws(' · ', nullif(btrim(s.designation), ''),
                                             nullif(btrim(s.department), '')), ''),
               'has_login', s.profile_id is not null)
             order by lower(s.first_name), lower(coalesce(s.last_name, '')))
        from public.staff s
       where s.school_id = v_school
         and s.status = 'active'), '[]'::jsonb)
  );
end
$function$;

-- A list of tasks.
--   p_box       'mine' (given to me) · 'assigned' (I gave to somebody else) ·
--               'project' (p_project's tasks) · 'all' (everything I can see)
--   p_stage     'open' · 'closed' · one stage · null for every stage
--   p_due       'overdue' · 'today' · 'week' · 'none' · null
--   p_assignee  a staff id;  p_assigner  a profile id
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
                or (p_due = 'none'  and t.due_on is null))
           and (v_search is null
                or t.title ilike '%' || v_search || '%'
                or t.details ilike '%' || v_search || '%'
                or (v_no is not null and t.task_no = v_no))
         order by 4, 5, t.due_on nulls last, 6, t.created_at desc
         limit greatest(1, least(coalesce(p_limit, 300), 500))
      ) x), '[]'::jsonb);
end
$function$;

-- One task: the card, its description, the whole trail, and what the caller
-- may do to it. NULL when it is not theirs to see — a 404, not a 403.
create or replace function public.task_detail(p_task uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path to ''
as $function$
declare
  v_standing text := public.task_standing(p_task);
  v_uid      uuid := auth.uid();
begin
  if v_standing is null then
    return null;
  end if;

  return jsonb_build_object(
    'task', public.task_card(p_task, public.task_today())
            || jsonb_build_object('details', (select t.details from public.staff_tasks t where t.id = p_task)),
    'standing',   v_standing,
    'can_manage', v_standing in ('oversight', 'creator', 'coordinator'),
    'can_move',   v_standing in ('oversight', 'creator', 'coordinator', 'assignee'),
    'can_delete', v_standing in ('oversight', 'creator'),
    'updates', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', u.id,
               'kind', u.kind,
               'note', u.note,
               'author', u.author,
               'author_name', public.task_login_name(u.author),
               'mine', u.author = v_uid,
               'from_status', fs.label,
               'to_status', ts.label,
               'to_stage', ts.stage,
               'progress', u.progress,
               'assignee_name', public.task_staff_name(u.assignee_id),
               'created_at', u.created_at)
             order by u.created_at, u.id)
        from public.staff_task_updates u
        left join public.task_statuses fs on fs.id = u.from_status_id
        left join public.task_statuses ts on ts.id = u.to_status_id
       where u.task_id = p_task), '[]'::jsonb)
  );
end
$function$;

-- Hand somebody a task.
create or replace function public.task_create(
  p_title     text,
  p_assignee  uuid,
  p_details   text default null,
  p_priority  text default 'normal',
  p_due_on    date default null,
  p_start_on  date default null,
  p_project   uuid default null,
  p_status    uuid default null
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
    start_on, due_on, assigned_to, created_by, completed_at)
  values (
    v_school, v_no, p_project, v_title, v_details, v_status.id, coalesce(p_priority, 'normal'),
    case when v_status.stage = 'done' then 100 else 0 end,
    p_start_on, p_due_on, p_assignee, v_uid,
    case when v_status.stage = 'done' then now() end)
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

-- Move a task along: a new status, a progress figure, a note — any of them,
-- in one act and one row of the trail.
create or replace function public.task_post_update(
  p_task     uuid,
  p_status   uuid default null,
  p_progress integer default null,
  p_note     text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school   uuid := public.current_school_id();
  v_uid      uuid := auth.uid();
  v_standing text := public.task_standing(p_task);
  v_note     text := nullif(btrim(coalesce(p_note, '')), '');
  t          public.staff_tasks;
  v_from     public.task_statuses;
  v_to       public.task_statuses;
  v_moved    boolean := false;
  v_progress smallint;
  v_kind     text;
  v_update   uuid;
begin
  if v_standing is null then
    raise exception 'That task is not one you can see.' using errcode = '42501';
  end if;

  select * into t from public.staff_tasks where id = p_task for update;
  select * into v_from from public.task_statuses where id = t.status_id;

  if (p_status is not null and p_status <> t.status_id)
     or (p_progress is not null and p_progress <> t.progress) then
    if v_standing not in ('oversight', 'creator', 'coordinator', 'assignee') then
      raise exception 'Only the person doing this task, or whoever assigned it, can move it.'
        using errcode = '42501';
    end if;
  end if;

  if v_note is not null and length(v_note) > 2000 then
    raise exception 'Keep the note under 2,000 characters.' using errcode = 'P0001';
  end if;

  v_to := v_from;
  if p_status is not null and p_status <> t.status_id then
    select * into v_to from public.task_statuses
     where id = p_status and school_id = v_school and is_active;
    if not found then
      raise exception 'That status is switched off or no longer exists.' using errcode = 'P0001';
    end if;
    v_moved := true;
  end if;

  v_progress := t.progress;
  if p_progress is not null then
    v_progress := greatest(0, least(100, p_progress));
  end if;
  -- Done is all of it.
  if v_moved and v_to.stage = 'done' then
    v_progress := 100;
  end if;

  if not v_moved and v_progress = t.progress and v_note is null then
    raise exception 'Write a note, or change the status or progress.' using errcode = 'P0001';
  end if;

  v_kind := case
              when v_moved then 'status'
              when v_progress <> t.progress then 'progress'
              else 'note'
            end;

  update public.staff_tasks
     set status_id    = v_to.id,
         progress     = v_progress,
         completed_at = case
                          when v_to.stage = 'done' and v_from.stage <> 'done' then now()
                          when v_to.stage <> 'done' then null
                          else completed_at
                        end,
         updated_at   = now()
   where id = p_task;

  insert into public.staff_task_updates (
    school_id, task_id, author, kind, note, from_status_id, to_status_id, progress)
  values (
    v_school, p_task, v_uid, v_kind, v_note,
    case when v_moved then v_from.id end,
    case when v_moved then v_to.id end,
    case when v_progress <> t.progress or v_moved then v_progress end)
  returning id into v_update;

  return jsonb_build_object('update_id', v_update, 'stage', v_to.stage, 'progress', v_progress);
end
$function$;

-- Change what the task IS: title, description, who, when, priority, project.
-- The whole form is sent back; a null date means "no date".
create or replace function public.task_edit(
  p_task      uuid,
  p_title     text,
  p_assignee  uuid,
  p_details   text default null,
  p_priority  text default 'normal',
  p_due_on    date default null,
  p_start_on  date default null,
  p_project   uuid default null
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

  if not v_reassign and cardinality(v_changes) = 0 then
    raise exception 'Nothing was changed.' using errcode = 'P0001';
  end if;

  update public.staff_tasks
     set title       = v_title,
         details     = v_details,
         priority    = coalesce(p_priority, 'normal'),
         due_on      = p_due_on,
         start_on    = p_start_on,
         project_id  = p_project,
         assigned_to = p_assignee,
         updated_at  = now()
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

create or replace function public.task_delete(p_task uuid)
returns void
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_standing text := public.task_standing(p_task);
begin
  if v_standing is null or v_standing not in ('oversight', 'creator') then
    raise exception 'Only whoever created this task can delete it.' using errcode = '42501';
  end if;
  delete from public.staff_tasks where id = p_task;
end
$function$;

-- The dashboard.
--   p_scope  'me' — what I was given and what I gave;
--            'school' — every task (oversight only; anybody else gets 'me').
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
           st.stage in ('todo', 'doing', 'waiting') as is_open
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
        'open',      count(*) filter (where is_open),
        'overdue',   count(*) filter (where is_open and due_on < v_today),
        'due_today', count(*) filter (where is_open and due_on = v_today),
        'due_week',  count(*) filter (where is_open and due_on between v_today and v_today + 6),
        'waiting',   count(*) filter (where stage = 'waiting'),
        'done_week', count(*) filter (where stage = 'done' and completed_at >= v_week),
        'total',     count(*))
        from mine),
    'given', (select jsonb_build_object(
        'open',      count(*) filter (where is_open),
        'overdue',   count(*) filter (where is_open and due_on < v_today),
        'due_today', count(*) filter (where is_open and due_on = v_today),
        'waiting',   count(*) filter (where stage = 'waiting'),
        'done_week', count(*) filter (where stage = 'done' and completed_at >= v_week),
        'total',     count(*))
        from given),
    'all', (select jsonb_build_object(
        'open',      count(*) filter (where is_open),
        'overdue',   count(*) filter (where is_open and due_on < v_today),
        'done_week', count(*) filter (where stage = 'done' and completed_at >= v_week),
        'total',     count(*))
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

/* ── 5. Settings: statuses and projects ──────────────────────────────────── */

create or replace function public.task_status_save(
  p_id         uuid,
  p_label      text,
  p_stage      text,
  p_sort_order integer default null,
  p_is_active  boolean default true,
  p_is_default boolean default false
)
returns uuid
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
  v_label  text := btrim(coalesce(p_label, ''));
  v_id     uuid;
  v_old    public.task_statuses;
begin
  if v_school is null or not public.task_may('approve') then
    raise exception 'Only somebody with oversight of Tasks can change its statuses.' using errcode = '42501';
  end if;
  perform public.task_ensure_statuses(v_school);

  if v_label = '' or length(v_label) > 40 then
    raise exception 'A status needs a name of up to 40 characters.' using errcode = 'P0001';
  end if;
  if p_stage not in ('todo', 'doing', 'waiting', 'done', 'dropped') then
    raise exception 'Say what the status counts as.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.task_statuses
              where school_id = v_school and lower(btrim(label)) = lower(v_label)
                and id is distinct from p_id) then
    raise exception 'There is already a status called "%".', v_label using errcode = 'P0001';
  end if;
  if coalesce(p_is_default, false) and (not coalesce(p_is_active, true)
                                        or p_stage not in ('todo', 'doing', 'waiting')) then
    raise exception 'The status new tasks start in must be switched on and count as open work.'
      using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.task_statuses (school_id, label, stage, sort_order, is_active, is_default)
    values (v_school, v_label, p_stage,
            coalesce(p_sort_order,
                     (select coalesce(max(sort_order), 0) + 10 from public.task_statuses
                       where school_id = v_school)),
            coalesce(p_is_active, true), false)
    returning id into v_id;
  else
    select * into v_old from public.task_statuses where id = p_id and school_id = v_school;
    if not found then
      raise exception 'That status no longer exists.' using errcode = 'P0001';
    end if;
    if v_old.is_default and (not coalesce(p_is_active, true)
                             or p_stage not in ('todo', 'doing', 'waiting')) then
      raise exception 'This is the status new tasks start in. Make another status the starting one first.'
        using errcode = 'P0001';
    end if;
    update public.task_statuses
       set label = v_label, stage = p_stage,
           sort_order = coalesce(p_sort_order, sort_order),
           is_active = coalesce(p_is_active, true)
     where id = p_id
    returning id into v_id;
  end if;

  if coalesce(p_is_default, false) then
    update public.task_statuses set is_default = false
     where school_id = v_school and is_default and id <> v_id;
    update public.task_statuses set is_default = true where id = v_id;
  end if;

  -- Work must be able to start and to finish.
  if not exists (select 1 from public.task_statuses
                  where school_id = v_school and is_active and stage = 'done') then
    raise exception 'Keep at least one status that counts as done switched on.' using errcode = 'P0001';
  end if;

  return v_id;
end
$function$;

create or replace function public.task_status_delete(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
  v_old    public.task_statuses;
begin
  if v_school is null or not public.task_may('approve') then
    raise exception 'Only somebody with oversight of Tasks can change its statuses.' using errcode = '42501';
  end if;
  select * into v_old from public.task_statuses where id = p_id and school_id = v_school;
  if not found then
    return;
  end if;
  if v_old.is_default then
    raise exception 'This is the status new tasks start in. Make another status the starting one first.'
      using errcode = 'P0001';
  end if;
  -- The trail names statuses too: "To do → In progress" must keep its words.
  if exists (select 1 from public.staff_tasks where status_id = p_id)
     or exists (select 1 from public.staff_task_updates
                 where from_status_id = p_id or to_status_id = p_id) then
    raise exception 'Tasks have used this status. Switch it off instead, so their history keeps its name.'
      using errcode = 'P0001';
  end if;
  delete from public.task_statuses where id = p_id;
  if not exists (select 1 from public.task_statuses
                  where school_id = v_school and is_active and stage = 'done') then
    raise exception 'Keep at least one status that counts as done switched on.' using errcode = 'P0001';
  end if;
end
$function$;

-- Create or change a project, and say who is on it. Coordinators and members
-- are sent whole; anybody left out is taken off the team.
create or replace function public.task_project_save(
  p_id           uuid,
  p_name         text,
  p_coordinators uuid[],
  p_members      uuid[] default '{}',
  p_description  text default null,
  p_hue          integer default 260,
  p_starts_on    date default null,
  p_ends_on      date default null,
  p_is_archived  boolean default false
)
returns uuid
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
  v_me     uuid := public.my_staff_id();
  v_over   boolean := public.task_may('approve');
  v_name   text := btrim(coalesce(p_name, ''));
  v_coords uuid[] := array(select distinct x from unnest(coalesce(p_coordinators, '{}')) x where x is not null);
  v_team   uuid[];
  v_id     uuid;
begin
  if v_school is null or not public.task_may('view') then
    raise exception 'Tasks are not open to this login.' using errcode = '42501';
  end if;

  if p_id is null then
    if not v_over then
      raise exception 'Only somebody with oversight of Tasks can start a project.' using errcode = '42501';
    end if;
  else
    if not exists (select 1 from public.task_projects where id = p_id and school_id = v_school) then
      raise exception 'That project no longer exists.' using errcode = 'P0001';
    end if;
    if not v_over and not exists (
         select 1 from public.task_project_members m
          where m.project_id = p_id and m.staff_id = v_me and m.role = 'coordinator') then
      raise exception 'Only the project''s coordinators can change it.' using errcode = '42501';
    end if;
  end if;

  if v_name = '' or length(v_name) > 80 then
    raise exception 'A project needs a name of up to 80 characters.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.task_projects
              where school_id = v_school and lower(btrim(name)) = lower(v_name)
                and id is distinct from p_id) then
    raise exception 'There is already a project called "%".', v_name using errcode = 'P0001';
  end if;
  if cardinality(v_coords) = 0 then
    raise exception 'Name at least one coordinator.' using errcode = 'P0001';
  end if;
  if p_ends_on is not null and p_starts_on is not null and p_ends_on < p_starts_on then
    raise exception 'The project ends before it starts.' using errcode = 'P0001';
  end if;

  v_team := array(select distinct x from unnest(v_coords || coalesce(p_members, '{}')) x where x is not null);
  if exists (select 1 from unnest(v_team) x
              where not exists (select 1 from public.staff s
                                 where s.id = x and s.school_id = v_school)) then
    raise exception 'Somebody on that team is not on this school''s staff.' using errcode = 'P0001';
  end if;

  if p_id is null then
    insert into public.task_projects (school_id, name, description, hue, starts_on, ends_on, is_archived)
    values (v_school, v_name, nullif(btrim(coalesce(p_description, '')), ''),
            greatest(0, least(359, coalesce(p_hue, 260))), p_starts_on, p_ends_on,
            coalesce(p_is_archived, false))
    returning id into v_id;
  else
    update public.task_projects
       set name = v_name,
           description = nullif(btrim(coalesce(p_description, '')), ''),
           hue = greatest(0, least(359, coalesce(p_hue, 260))),
           starts_on = p_starts_on,
           ends_on = p_ends_on,
           is_archived = coalesce(p_is_archived, false),
           updated_at = now()
     where id = p_id
    returning id into v_id;
  end if;

  delete from public.task_project_members
   where project_id = v_id and not (staff_id = any (v_team));

  insert into public.task_project_members (project_id, staff_id, school_id, role)
  select v_id, x, v_school, case when x = any (v_coords) then 'coordinator' else 'member' end
    from unnest(v_team) x
  on conflict (project_id, staff_id) do update set role = excluded.role;

  return v_id;
end
$function$;

create or replace function public.task_project_delete(p_id uuid)
returns void
language plpgsql
volatile
security definer
set search_path to ''
as $function$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null or not public.task_may('approve') then
    raise exception 'Only somebody with oversight of Tasks can delete a project.' using errcode = '42501';
  end if;
  if exists (select 1 from public.staff_tasks where project_id = p_id) then
    raise exception 'This project has tasks. Archive it instead, so they keep their project.'
      using errcode = 'P0001';
  end if;
  delete from public.task_projects where id = p_id and school_id = v_school;
end
$function$;

-- The client surface, and only to signed-in users.
revoke all on function public.task_setup()                                     from public, anon;
revoke all on function public.task_list(text, text, uuid, text, uuid, uuid, uuid, text, text, integer) from public, anon;
revoke all on function public.task_detail(uuid)                                from public, anon;
revoke all on function public.task_create(text, uuid, text, text, date, date, uuid, uuid) from public, anon;
revoke all on function public.task_post_update(uuid, uuid, integer, text)      from public, anon;
revoke all on function public.task_edit(uuid, text, uuid, text, text, date, date, uuid) from public, anon;
revoke all on function public.task_delete(uuid)                                from public, anon;
revoke all on function public.task_dashboard(text)                             from public, anon;
revoke all on function public.task_status_save(uuid, text, text, integer, boolean, boolean) from public, anon;
revoke all on function public.task_status_delete(uuid)                         from public, anon;
revoke all on function public.task_project_save(uuid, text, uuid[], uuid[], text, integer, date, date, boolean) from public, anon;
revoke all on function public.task_project_delete(uuid)                        from public, anon;

grant execute on function public.task_setup()                                  to authenticated;
grant execute on function public.task_list(text, text, uuid, text, uuid, uuid, uuid, text, text, integer) to authenticated;
grant execute on function public.task_detail(uuid)                             to authenticated;
grant execute on function public.task_create(text, uuid, text, text, date, date, uuid, uuid) to authenticated;
grant execute on function public.task_post_update(uuid, uuid, integer, text)   to authenticated;
grant execute on function public.task_edit(uuid, text, uuid, text, text, date, date, uuid) to authenticated;
grant execute on function public.task_delete(uuid)                             to authenticated;
grant execute on function public.task_dashboard(text)                          to authenticated;
grant execute on function public.task_status_save(uuid, text, text, integer, boolean, boolean) to authenticated;
grant execute on function public.task_status_delete(uuid)                      to authenticated;
grant execute on function public.task_project_save(uuid, text, uuid[], uuid[], text, integer, date, date, boolean) to authenticated;
grant execute on function public.task_project_delete(uuid)                     to authenticated;

commit;

/*
  ── Does it hold? ──────────────────────────────────────────────────────────
*/
do $$
declare
  v_short text;
begin
  -- 1. Registered, and pointing where TypeScript does.
  if not exists (select 1 from iam.resources
                  where path = 'tasks' and legacy_page_key = 'tasks' and is_active) then
    raise exception 'tasks did not register';
  end if;

  -- 2. The template: one more key for each of the four roles, and nothing else.
  if (select count(*) from public.starting_role_grants() where role_name = 'Administrator') <> 35
     or (select count(*) from public.starting_role_grants() where role_name = 'Teacher') <> 10
     or (select count(*) from public.starting_role_grants() where role_name = 'Accountant') <> 6
     or (select count(*) from public.starting_role_grants() where role_name = 'Front Desk') <> 8
  then
    raise exception 'starting_role_grants() did not take the tasks key as expected';
  end if;

  -- 3. Every staff role holds it; no parent or student role does.
  select string_agg(distinct r.name, ', ') into v_short
    from public.roles r
   where r.scope = 'staff' and r.school_id is not null
     and not exists (select 1 from public.role_permissions rp
                      where rp.role_id = r.id and rp.page_key = 'tasks' and rp.can_view);
  if v_short is not null then
    raise exception 'staff roles without tasks: %', v_short;
  end if;

  if exists (select 1 from public.role_permissions rp
               join public.roles r on r.id = rp.role_id
              where rp.page_key = 'tasks' and r.scope <> 'staff') then
    raise exception 'a non-staff role was given tasks';
  end if;

  -- 4. Nothing is reachable without a function.
  if has_table_privilege('authenticated', 'public.staff_tasks', 'select')
     or has_table_privilege('anon', 'public.staff_tasks', 'select') then
    raise exception 'staff_tasks is directly readable';
  end if;
  if has_function_privilege('authenticated', 'public.task_standing(uuid)', 'execute')
     or has_function_privilege('authenticated', 'public.task_card(uuid, date)', 'execute') then
    raise exception 'an internal task helper is callable by a client';
  end if;
end $$;
