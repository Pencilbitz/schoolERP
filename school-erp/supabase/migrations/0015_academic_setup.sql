-- =============================================================================
-- 0015 — PHASE 1: ACADEMIC SETUP.
--
-- Terms, houses, streams, subjects and the timetable — everything a school
-- configures once a year and every later phase reads:
--   * exams (Phase 6) need subjects, terms and class_subjects
--   * period attendance (Phase 4) needs periods and the timetable
--   * report cards need houses, streams and subject groups
--
-- The two rules the database enforces rather than trusting the UI:
--   * no section may hold two subjects in the same period on the same weekday
--   * no teacher may stand in two rooms in the same period on the same weekday
-- Both are unique indexes, so a double-booking is impossible even from a race
-- between two people editing the timetable at once.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Terms — the reporting periods a session divides into.
-- -----------------------------------------------------------------------------
create table if not exists public.terms (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  name                text not null,             -- "Term 1", "Semester 2"
  start_date          date,
  end_date            date,
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now(),
  unique (academic_session_id, name),
  constraint terms_date_order
    check (start_date is null or end_date is null or start_date <= end_date)
);

create index if not exists idx_terms_session on public.terms(academic_session_id, sort_order);
select public.apply_tenant_rls('terms', 'academics');

-- -----------------------------------------------------------------------------
-- Houses — the inter-house competition grouping.
-- -----------------------------------------------------------------------------
create table if not exists public.houses (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  name          text not null,
  code          text,
  -- Rendered as a swatch in lists and on ID cards.
  color         text not null default '#4f46e5',
  motto         text,
  head_staff_id uuid references public.staff(id) on delete set null,
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now(),
  unique (school_id, name)
);

select public.apply_tenant_rls('houses', 'academics');

-- -----------------------------------------------------------------------------
-- Streams — Science / Commerce / Arts at the senior end.
-- -----------------------------------------------------------------------------
create table if not exists public.streams (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  code        text,
  description text,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

select public.apply_tenant_rls('streams', 'academics');

-- A class may belong to a stream; most primary classes do not.
alter table public.classes add column if not exists stream_id uuid
  references public.streams(id) on delete set null;

-- -----------------------------------------------------------------------------
-- Curriculum — the syllabus a class follows, above the board.
-- -----------------------------------------------------------------------------
create table if not exists public.curricula (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  board       text,
  description text,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

select public.apply_tenant_rls('curricula', 'academics');

-- -----------------------------------------------------------------------------
-- Subjects
-- -----------------------------------------------------------------------------
create table if not exists public.subjects (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  code         text,
  subject_type text not null default 'core'
                 check (subject_type in ('core', 'elective', 'language', 'co_scholastic')),
  -- Co-scholastic subjects are graded but excluded from percentage totals.
  is_graded    boolean not null default true,
  is_active    boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, name)
);

create unique index if not exists idx_subjects_code
  on public.subjects (school_id, upper(code)) where code is not null;

drop trigger if exists trg_subjects_touch on public.subjects;
create trigger trg_subjects_touch before update on public.subjects
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('subjects', 'subjects');

-- -----------------------------------------------------------------------------
-- Subject groups — a named bundle ("PCM", "Humanities") offered to a stream.
-- -----------------------------------------------------------------------------
create table if not exists public.subject_groups (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  stream_id   uuid references public.streams(id) on delete set null,
  description text,
  -- How many of this group's electives a student must take.
  min_choices integer not null default 0 check (min_choices >= 0),
  max_choices integer check (max_choices is null or max_choices >= min_choices),
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.subject_group_subjects (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  group_id    uuid not null references public.subject_groups(id) on delete cascade,
  subject_id  uuid not null references public.subjects(id) on delete cascade,
  is_elective boolean not null default false,
  sort_order  integer not null default 0,
  unique (group_id, subject_id)
);

create index if not exists idx_subject_group_subjects_group
  on public.subject_group_subjects(group_id);

select public.apply_tenant_rls('subject_groups', 'subjects');
select public.apply_tenant_rls('subject_group_subjects', 'subjects');

-- -----------------------------------------------------------------------------
-- class_subjects — which subjects a class actually teaches, and who teaches
-- them. This is the row the mark sheet and the timetable both hang off.
-- -----------------------------------------------------------------------------
create table if not exists public.class_subjects (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete cascade,
  class_id            uuid not null references public.classes(id) on delete cascade,
  subject_id          uuid not null references public.subjects(id) on delete cascade,
  -- Optional: a section-specific teacher overrides the class-wide one.
  section_id          uuid references public.sections(id) on delete cascade,
  staff_id            uuid references public.staff(id) on delete set null,
  is_elective         boolean not null default false,
  max_marks           numeric(6, 2) not null default 100 check (max_marks >= 0),
  pass_marks          numeric(6, 2) not null default 35 check (pass_marks >= 0),
  weekly_periods      integer not null default 0 check (weekly_periods >= 0),
  sort_order          integer not null default 0,
  created_at          timestamptz not null default now(),
  constraint class_subjects_pass_le_max check (pass_marks <= max_marks)
);

-- One row per class+subject, or per class+section+subject when a section has
-- its own teacher. Two partial indexes because NULL never equals NULL.
create unique index if not exists idx_class_subjects_class_wide
  on public.class_subjects (class_id, subject_id) where section_id is null;
create unique index if not exists idx_class_subjects_section
  on public.class_subjects (class_id, section_id, subject_id) where section_id is not null;

create index if not exists idx_class_subjects_staff on public.class_subjects(staff_id);

select public.apply_tenant_rls('class_subjects', 'subjects');

-- -----------------------------------------------------------------------------
-- Periods — the daily bell schedule.
-- -----------------------------------------------------------------------------
create table if not exists public.periods (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,                -- "Period 1", "Lunch"
  start_time time not null,
  end_time   time not null,
  -- Breaks occupy a slot in the day but hold no subject.
  is_break   boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (school_id, name),
  constraint periods_time_order check (start_time < end_time)
);

-- Two periods of one school must not overlap in time. `time` has no built-in
-- range type, so declare one.
do $$
begin
  if not exists (select 1 from pg_type where typname = 'timerange') then
    create type public.timerange as range (subtype = time);
  end if;
end $$;

alter table public.periods drop constraint if exists periods_no_overlap;
alter table public.periods
  add constraint periods_no_overlap
  exclude using gist (
    school_id with =,
    public.timerange(start_time, end_time, '[)') with &&
  );

select public.apply_tenant_rls('periods', 'timetable');

-- -----------------------------------------------------------------------------
-- Working days — which weekdays the school runs.
-- 0 = Sunday … 6 = Saturday, matching JavaScript's getDay().
-- -----------------------------------------------------------------------------
create table if not exists public.working_days (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6),
  is_working  boolean not null default true,
  -- A half day still counts as working but runs a shorter bell schedule.
  is_half_day boolean not null default false,
  note        text,
  unique (school_id, weekday)
);

select public.apply_tenant_rls('working_days', 'timetable');

-- -----------------------------------------------------------------------------
-- Holidays — closures that override the working-day pattern.
-- -----------------------------------------------------------------------------
create table if not exists public.holidays (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete cascade,
  name                text not null,
  start_date          date not null,
  -- Single-day holidays repeat the start date rather than leaving this null,
  -- so every range query can treat the column as present.
  end_date            date not null,
  holiday_type        text not null default 'holiday'
                        check (holiday_type in ('holiday', 'vacation', 'exam', 'event', 'optional')),
  description         text,
  created_at          timestamptz not null default now(),
  constraint holidays_date_order check (start_date <= end_date)
);

create index if not exists idx_holidays_range
  on public.holidays(school_id, start_date, end_date);

select public.apply_tenant_rls('holidays', 'timetable');

-- -----------------------------------------------------------------------------
-- Timetable
-- -----------------------------------------------------------------------------
create table if not exists public.timetable_entries (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete cascade,
  class_id            uuid not null references public.classes(id) on delete cascade,
  section_id          uuid not null references public.sections(id) on delete cascade,
  weekday             smallint not null check (weekday between 0 and 6),
  period_id           uuid not null references public.periods(id) on delete cascade,
  subject_id          uuid references public.subjects(id) on delete set null,
  staff_id            uuid references public.staff(id) on delete set null,
  room                text,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- A section cannot be taught two things at once.
create unique index if not exists idx_timetable_section_slot
  on public.timetable_entries (section_id, weekday, period_id);

-- Nor can a teacher be in two rooms at once. Partial, because an unassigned
-- slot legitimately has no teacher.
create unique index if not exists idx_timetable_staff_slot
  on public.timetable_entries (staff_id, weekday, period_id)
  where staff_id is not null;

create index if not exists idx_timetable_class
  on public.timetable_entries(class_id, weekday);

drop trigger if exists trg_timetable_touch on public.timetable_entries;
create trigger trg_timetable_touch before update on public.timetable_entries
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('timetable_entries', 'timetable');

-- -----------------------------------------------------------------------------
-- Student additions: house and roll number.
-- -----------------------------------------------------------------------------
alter table public.students add column if not exists house_id uuid
  references public.houses(id) on delete set null;
alter table public.students add column if not exists roll_no integer;

-- Roll numbers are unique within a class-section of a session, not school-wide.
create unique index if not exists idx_students_roll_no
  on public.students (academic_session_id, class_name, section, roll_no)
  where roll_no is not null and not promoted;

-- =============================================================================
-- Helpers
-- =============================================================================

-- -----------------------------------------------------------------------------
-- is_working_day — the single answer to "was the school open?", consulted by
-- attendance so a Sunday or a declared holiday is never counted as absent.
-- -----------------------------------------------------------------------------
create or replace function public.is_working_day(p_date date)
returns boolean language sql stable security definer set search_path = public as $$
  select
    coalesce(
      (select wd.is_working
       from public.working_days wd
       where wd.school_id = public.current_school_id()
         and wd.weekday = extract(dow from p_date)::smallint),
      -- No pattern configured: assume Monday–Saturday.
      extract(dow from p_date)::smallint <> 0
    )
    and not exists (
      select 1 from public.holidays h
      where h.school_id = public.current_school_id()
        and p_date between h.start_date and h.end_date
        and h.holiday_type <> 'optional'
    )
$$;

grant execute on function public.is_working_day(date) to authenticated;

-- -----------------------------------------------------------------------------
-- generate_roll_numbers — renumber a class-section from 1.
--
-- Ordering is a deliberate choice, not an accident of insertion: most schools
-- roll-number alphabetically, some by admission date. Returns the count.
-- -----------------------------------------------------------------------------
create or replace function public.generate_roll_numbers(
  p_class_name text,
  p_section    text,
  p_session_id uuid default null,
  p_order      text default 'name'
)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_count     integer;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('students', true) then
    raise exception 'Not permitted to renumber students';
  end if;

  with ordered as (
    select
      s.id,
      row_number() over (
        order by
          case when p_order = 'admission' then s.admission_no end nulls last,
          case when p_order = 'dob'       then s.dob            end nulls last,
          -- Alphabetical is the fallback, and the tie-break for the others.
          lower(s.first_name), lower(coalesce(s.last_name, ''))
      ) as rn
    from public.students s
    where s.school_id = v_school_id
      and s.class_name = p_class_name
      and s.section = p_section
      and s.status = 'active'
      and not s.promoted
      and (p_session_id is null or s.academic_session_id = p_session_id)
  )
  update public.students s
  set roll_no = ordered.rn
  from ordered
  where s.id = ordered.id;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.generate_roll_numbers(text, text, uuid, text) to authenticated;

-- -----------------------------------------------------------------------------
-- next_employee_no — the staff counterpart of next_admission_number.
-- -----------------------------------------------------------------------------
create or replace function public.next_employee_no(p_prefix text default 'EMP')
returns text language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_max       integer;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;

  -- Read the numeric tail of existing codes that match the prefix, ignoring any
  -- hand-entered value that does not.
  select coalesce(max(substring(employee_no from '[0-9]+$')::integer), 0)
  into v_max
  from public.staff
  where school_id = v_school_id
    and employee_no ~ ('^' || p_prefix || '[0-9]+$');

  return p_prefix || lpad((v_max + 1)::text, 4, '0');
end $$;

grant execute on function public.next_employee_no(text) to authenticated;

-- -----------------------------------------------------------------------------
-- timetable_grid — one call returns a section's whole week with the names
-- resolved, so the grid does not fire a query per cell.
-- -----------------------------------------------------------------------------
create or replace function public.timetable_grid(p_section_id uuid)
returns table (
  entry_id     uuid,
  weekday      smallint,
  period_id    uuid,
  period_name  text,
  start_time   time,
  end_time     time,
  is_break     boolean,
  sort_order   integer,
  subject_id   uuid,
  subject_name text,
  staff_id     uuid,
  staff_name   text,
  room         text
)
language sql stable security definer set search_path = public as $$
  select
    t.id,
    t.weekday,
    p.id,
    p.name,
    p.start_time,
    p.end_time,
    p.is_break,
    p.sort_order,
    sub.id,
    sub.name,
    st.id,
    nullif(trim(st.first_name || ' ' || coalesce(st.last_name, '')), ''),
    t.room
  from public.timetable_entries t
  join public.periods p        on p.id = t.period_id
  left join public.subjects sub on sub.id = t.subject_id
  left join public.staff st     on st.id = t.staff_id
  where t.school_id = public.current_school_id()
    and t.section_id = p_section_id
    and public.can_access('timetable', false)
  order by t.weekday, p.sort_order
$$;

grant execute on function public.timetable_grid(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Grant the two new pages to existing system roles.
-- -----------------------------------------------------------------------------
insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select r.school_id, r.id, k, true, true, true, true, true
from public.roles r
cross join unnest(array['subjects', 'timetable']) as k
where r.is_system
on conflict (role_id, page_key) do nothing;

-- -----------------------------------------------------------------------------
-- Default working pattern for every existing tenant: Monday–Saturday.
-- -----------------------------------------------------------------------------
insert into public.working_days (school_id, weekday, is_working)
select s.id, d.weekday, d.weekday <> 0
from public.schools s
cross join (select generate_series(0, 6) as weekday) d
on conflict (school_id, weekday) do nothing;

notify pgrst, 'reload schema';
