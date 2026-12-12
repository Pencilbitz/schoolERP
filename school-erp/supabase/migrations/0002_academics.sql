-- =============================================================================
-- 0002 — ACADEMICS: sessions, classes, sections, branches.
--
-- Business rules carried over from the reference ERP:
--   * exactly one active academic session per school
--   * two sessions of the same school may not overlap in date range
--   * classes belong to a session; sections belong to a class
--   * a session/class can be flagged "admission open"
-- =============================================================================

create table if not exists public.academic_sessions (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  name              text not null,             -- e.g. "2025-2026"
  start_date        date,
  end_date          date,
  is_active         boolean not null default false,
  admission_enabled boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (school_id, name),
  constraint academic_sessions_date_order
    check (start_date is null or end_date is null or start_date <= end_date)
);

-- Only one session per school may be active at a time.
create or replace function public.enforce_single_active_session()
returns trigger language plpgsql as $$
begin
  if new.is_active then
    update public.academic_sessions
       set is_active = false
     where school_id = new.school_id
       and id <> new.id
       and is_active;
  end if;
  return new;
end $$;

drop trigger if exists trg_single_active_session on public.academic_sessions;
create trigger trg_single_active_session
  before insert or update of is_active on public.academic_sessions
  for each row execute function public.enforce_single_active_session();

-- No two dated sessions of one school may overlap.
alter table public.academic_sessions drop constraint if exists academic_sessions_no_overlap;
alter table public.academic_sessions
  add constraint academic_sessions_no_overlap
  exclude using gist (
    school_id with =,
    daterange(start_date, end_date, '[]') with &&
  ) where (start_date is not null and end_date is not null);

drop trigger if exists trg_sessions_touch on public.academic_sessions;
create trigger trg_sessions_touch before update on public.academic_sessions
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
create table if not exists public.classes (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  name                text not null,            -- e.g. "Grade 1"
  class_type          text,                     -- e.g. Pre-Primary / Primary / Secondary
  total_capacity      int check (total_capacity is null or total_capacity >= 0),
  admission_open      boolean not null default false,
  sort_order          int not null default 0,
  created_at          timestamptz not null default now(),
  unique (academic_session_id, name)
);

create table if not exists public.sections (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  class_id   uuid not null references public.classes(id) on delete cascade,
  name       text not null,                     -- e.g. "A"
  capacity   int check (capacity is null or capacity >= 0),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  unique (class_id, name)
);

create table if not exists public.branches (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  address    text,
  phone      text,
  is_main    boolean not null default false,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('academic_sessions', 'academics');
select public.apply_tenant_rls('classes',           'academics');
select public.apply_tenant_rls('sections',          'academics');
select public.apply_tenant_rls('branches',          'academics');

create index if not exists idx_sessions_school  on public.academic_sessions(school_id);
create index if not exists idx_sessions_active  on public.academic_sessions(school_id) where is_active;
create index if not exists idx_classes_session  on public.classes(academic_session_id, sort_order);
create index if not exists idx_classes_school   on public.classes(school_id);
create index if not exists idx_sections_class   on public.sections(class_id, sort_order);
create index if not exists idx_branches_school  on public.branches(school_id);

notify pgrst, 'reload schema';
