-- =============================================================================
-- 0004 — PEOPLE: students and staff.
--
-- Shape follows the reference ERP: the commonly-filtered attributes are real
-- columns (so they can be indexed and queried), while the long tail of the
-- NextERP-style record (parents, guardians, medical, siblings, previous school,
-- bank, HR…) lives in a `details` JSONB bag. School-defined extras live in
-- `custom_fields`, keyed by custom_field_definitions.field_key.
-- =============================================================================

create extension if not exists pg_trgm;

create table if not exists public.students (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  admission_no        text,
  first_name          text not null,
  last_name           text,
  gender              text,
  dob                 date,
  email               text,
  phone               text,
  guardian_name       text,
  guardian_phone      text,
  father_name         text,
  mother_name         text,
  class_name          text,
  section             text,
  religion            text,
  blood_group         text,
  date_of_admission   date,
  status              text not null default 'active' check (status in ('active', 'inactive')),
  -- true on the previous-year row once the student has been promoted forward;
  -- that row becomes read-only history.
  promoted            boolean not null default false,
  username            text,
  login_enabled       boolean not null default false,
  photo_url           text,
  details             jsonb not null default '{}'::jsonb,
  custom_fields       jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- An admission number is unique per session, not per school: a promoted student
-- keeps the same number in the new year while the old-year row still exists.
create unique index if not exists students_admission_no_uq
  on public.students (school_id, academic_session_id, admission_no)
  where admission_no is not null and admission_no <> '';

drop trigger if exists trg_students_touch on public.students;
create trigger trg_students_touch before update on public.students
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
create table if not exists public.staff (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  employee_no     text,
  first_name      text not null,
  last_name       text,
  gender          text,
  dob             date,
  email           text,
  phone           text,
  department_id   uuid references public.departments(id) on delete set null,
  designation_id  uuid references public.designations(id) on delete set null,
  role_id         uuid references public.roles(id) on delete set null,
  -- denormalised labels kept in sync by the app, so list views need no joins
  department      text,
  designation     text,
  date_of_joining date,
  status          text not null default 'active' check (status in ('active', 'inactive')),
  username        text,
  login_enabled   boolean not null default false,
  photo_url       text,
  documents       jsonb not null default '[]'::jsonb,
  details         jsonb not null default '{}'::jsonb,
  custom_fields   jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists staff_employee_no_uq
  on public.staff (school_id, employee_no)
  where employee_no is not null and employee_no <> '';

drop trigger if exists trg_staff_touch on public.staff;
create trigger trg_staff_touch before update on public.staff
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('students', 'students');
select public.apply_tenant_rls('staff',    'staff');

create index if not exists idx_students_school   on public.students(school_id);
create index if not exists idx_students_session  on public.students(school_id, academic_session_id);
create index if not exists idx_students_class    on public.students(school_id, academic_session_id, class_name, section);
create index if not exists idx_students_status   on public.students(school_id, status);
create index if not exists idx_students_created  on public.students(school_id, created_at desc);
create index if not exists idx_staff_school      on public.staff(school_id);
create index if not exists idx_staff_department  on public.staff(school_id, department_id);
create index if not exists idx_staff_status      on public.staff(school_id, status);

-- Name search support for the list screens.
create index if not exists idx_students_name_trgm
  on public.students using gin ((lower(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) gin_trgm_ops);
create index if not exists idx_staff_name_trgm
  on public.staff using gin ((lower(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))) gin_trgm_ops);

notify pgrst, 'reload schema';
