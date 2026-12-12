/*
  0627 — A school names its own attendance statuses.

  ── What was asked for ───────────────────────────────────────────────────────
  Schools mark more than present, absent, late and leave. "OD" (on duty — a
  child at a district meet, a teacher invigilating at another centre),
  "Permission" (an hour off with the head's say-so), "Medical" — each school
  has its own short list, and each wants it in the register.

  ── Why a new status is NOT a new value in `status` ──────────────────────────
  `attendance.status` and `staff_attendance_days.status` are read by meaning in
  roughly sixty places: the attendance percentage is (present + late) over
  everything but holiday; payroll counts `absent` and only `absent` as a lost
  day; the parent alert fires on `absent` and `late`; the punch triggers flip
  `absent` to `present`; leave approval writes `leave`. A free-text "od" in that
  column is a day every one of those readers silently miscounts — invisible in
  the percentage, invisible to payroll, invisible to the parent.

  So every custom status COUNTS AS one of the built-in ones, chosen when it is
  created. The row keeps the built-in value in `status`, where all sixty
  readers already look, and the new `status_type_id` says which of the school's
  own names was picked. "On Duty, counts as Present" is present to every report
  and "On Duty" to the person reading the register.

  ── Two lists, not one with an audience column ───────────────────────────────
  The student register answers to `attendance` and the staffroom to `staff`,
  and they are different people with different grants. One table could carry
  only one page key in its policies; two tables carry the right one each, and
  the student list can offer `late` where the staff list — which has no late
  status, lateness there is minutes against a shift (0382) — cannot.

  ── The guard ────────────────────────────────────────────────────────────────
  A BEFORE trigger on each register keeps `status` and `status_type_id` telling
  the same story whoever writes the row:

    * a type set by the register forces `status` to that type's counts-as, so
      a client cannot file "On Duty" as absent;
    * any OTHER writer that moves the status and leaves the type alone — the
      punch triggers turning absent into present, leave approval, a declared
      holiday — clears the type, because "Medical (absent)" is no longer what
      the day says once a terminal has seen the child walk in.

  And a type's counts-as is fixed once a register has used it. Changing it
  would re-file every past day it was used on — last month's payroll included
  — so it is refused; the type can be archived and a new one added instead.
*/

/* -------------------------------------------------------------------------- */
/* 1. The two lists                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_attendance_status_types (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 40),
  -- Printed in a register cell beside P, A and L, so it is short, upper-case,
  -- and may not be one of the letters the built-in statuses already print.
  code        text not null check (
                code ~ '^[A-Z0-9]{1,4}$'
                and code not in ('P', 'A', 'L', 'V', 'LV', 'H')
              ),
  counts_as   text not null check (counts_as in ('present', 'absent', 'late', 'leave')),
  description text,
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create table if not exists public.staff_attendance_status_types (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null check (char_length(btrim(name)) between 2 and 40),
  code        text not null check (
                code ~ '^[A-Z0-9]{1,4}$'
                and code not in ('P', 'A', 'L', 'V', 'LV', 'H')
              ),
  -- No `late`: a staff day has no late status (lateness is minutes, 0382),
  -- and no `holiday`: that is the school speaking, not a person's day.
  counts_as   text not null check (counts_as in ('present', 'absent', 'leave')),
  description text,
  is_active   boolean not null default true,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Unique among the LIVE ones only, the same as incident types (0176): an
-- archived "OD" must not stop a school adding a new one.
create unique index if not exists student_attendance_status_types_name
  on public.student_attendance_status_types (school_id, lower(name)) where is_active;
create unique index if not exists student_attendance_status_types_code
  on public.student_attendance_status_types (school_id, code) where is_active;
create unique index if not exists staff_attendance_status_types_name
  on public.staff_attendance_status_types (school_id, lower(name)) where is_active;
create unique index if not exists staff_attendance_status_types_code
  on public.staff_attendance_status_types (school_id, code) where is_active;

drop trigger if exists trg_student_attendance_status_types_touch on public.student_attendance_status_types;
create trigger trg_student_attendance_status_types_touch
  before update on public.student_attendance_status_types
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_staff_attendance_status_types_touch on public.staff_attendance_status_types;
create trigger trg_staff_attendance_status_types_touch
  before update on public.staff_attendance_status_types
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. Row security — the same resource as the register each list serves        */
/* -------------------------------------------------------------------------- */

-- The scope row goes in BEFORE `apply_tenant_rls`, which reads it to choose
-- the policy shape (see 0073 for what the other order costs).
insert into iam.scope_map (table_name, resource_path, school_col, note, generated)
values
  ('student_attendance_status_types', 'academics.attendance', 'school_id',
   'The school''s own student attendance statuses (OD, Medical…). Same resource as the register that offers them.',
   true),
  ('staff_attendance_status_types', 'iam.employees', 'school_id',
   'The school''s own staff attendance statuses. Gated on staff, like the staff register that offers them.',
   true)
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      school_col    = excluded.school_col,
      note          = excluded.note,
      generated     = excluded.generated;

select public.apply_tenant_rls('student_attendance_status_types', 'attendance');
select public.apply_tenant_rls('staff_attendance_status_types', 'staff');

grant all on table public.student_attendance_status_types to postgres, anon, authenticated, service_role;
grant all on table public.staff_attendance_status_types to postgres, anon, authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 3. Which name was picked, on the registers themselves                       */
/* -------------------------------------------------------------------------- */

-- Both registers are partitioned by month (0421, 0423). A column and a foreign
-- key added to the parent reach every partition, existing and future. The
-- column is new, so every row is null and the key validates without work.
alter table public.attendance
  add column if not exists status_type_id uuid
    references public.student_attendance_status_types(id) on delete set null;

alter table public.staff_attendance_days
  add column if not exists status_type_id uuid
    references public.staff_attendance_status_types(id) on delete set null;

-- Partial, because nearly every row is a plain present and has no type. Read
-- by the counts-as guard below ("has anybody used this yet?").
create index if not exists attendance_status_type_idx
  on public.attendance (status_type_id) where status_type_id is not null;
create index if not exists staff_attendance_days_status_type_idx
  on public.staff_attendance_days (status_type_id) where status_type_id is not null;

/* -------------------------------------------------------------------------- */
/* 4. The guard: `status` and `status_type_id` always tell the same story      */
/* -------------------------------------------------------------------------- */

create or replace function public.attendance_status_type_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_counts_as text;
  v_school    uuid;
begin
  if new.status_type_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status_type_id is not distinct from old.status_type_id then
    -- Somebody else moved the day — a punch, a leave approval, a holiday —
    -- and did not say which of the school's names it now is. The old name no
    -- longer describes it.
    if new.status is distinct from old.status then
      new.status_type_id := null;
    end if;
    return new;
  end if;

  select t.counts_as, t.school_id
    into v_counts_as, v_school
    from public.student_attendance_status_types t
   where t.id = new.status_type_id;

  if not found or v_school is distinct from new.school_id then
    raise exception 'That attendance status is not one of this school''s.'
      using hint = 'Reload the register and pick the status again.';
  end if;

  new.status := v_counts_as;
  return new;
end;
$$;

create or replace function public.staff_attendance_status_type_guard()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_counts_as text;
  v_school    uuid;
begin
  if new.status_type_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.status_type_id is not distinct from old.status_type_id then
    if new.status is distinct from old.status then
      new.status_type_id := null;
    end if;
    return new;
  end if;

  select t.counts_as, t.school_id
    into v_counts_as, v_school
    from public.staff_attendance_status_types t
   where t.id = new.status_type_id;

  if not found or v_school is distinct from new.school_id then
    raise exception 'That attendance status is not one of this school''s.'
      using hint = 'Reload the register and pick the status again.';
  end if;

  new.status := v_counts_as;
  return new;
end;
$$;

-- Named so it sorts BEFORE trg_staff_day_derive: that trigger works out
-- `day_value` from the status, so the status must be final when it runs.
drop trigger if exists trg_attendance_status_type on public.attendance;
create trigger trg_attendance_status_type
  before insert or update on public.attendance
  for each row execute function public.attendance_status_type_guard();

drop trigger if exists trg_staff_attendance_days_status_type on public.staff_attendance_days;
create trigger trg_staff_attendance_days_status_type
  before insert or update on public.staff_attendance_days
  for each row execute function public.staff_attendance_status_type_guard();

/* -------------------------------------------------------------------------- */
/* 5. A used status keeps what it counts as                                    */
/* -------------------------------------------------------------------------- */

-- Definer, because "has ANY register in this school used it" must not be
-- answered by the editor's own row scope: a settings user narrowed to two
-- classes would see none of the other classes' marks and be told it was safe.
-- It reads one id it was handed by the row being updated, and answers yes/no.
create or replace function public.attendance_status_type_keeps_meaning()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_used boolean;
begin
  if new.counts_as is not distinct from old.counts_as then
    return new;
  end if;

  if tg_table_name = 'student_attendance_status_types' then
    select exists (select 1 from public.attendance a where a.status_type_id = old.id)
      into v_used;
  else
    select exists (select 1 from public.staff_attendance_days d where d.status_type_id = old.id)
      into v_used;
  end if;

  if v_used then
    raise exception '"%" has already been used in the register, so what it counts as cannot change.', old.name
      using hint = 'Archive it and add a new status instead — past days keep the meaning they were marked with.';
  end if;

  return new;
end;
$$;

revoke all on function public.attendance_status_type_keeps_meaning() from public;

drop trigger if exists trg_student_attendance_status_types_meaning on public.student_attendance_status_types;
create trigger trg_student_attendance_status_types_meaning
  before update of counts_as on public.student_attendance_status_types
  for each row execute function public.attendance_status_type_keeps_meaning();

drop trigger if exists trg_staff_attendance_status_types_meaning on public.staff_attendance_status_types;
create trigger trg_staff_attendance_status_types_meaning
  before update of counts_as on public.staff_attendance_status_types
  for each row execute function public.attendance_status_type_keeps_meaning();

/* -------------------------------------------------------------------------- */
/* 6. Prove it                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'attendance' and column_name = 'status_type_id'
  ) then
    raise exception '0627: attendance.status_type_id is missing';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'staff_attendance_days' and column_name = 'status_type_id'
  ) then
    raise exception '0627: staff_attendance_days.status_type_id is missing';
  end if;

  if (select count(*) from pg_policies
       where schemaname = 'public'
         and tablename in ('student_attendance_status_types', 'staff_attendance_status_types')) < 8 then
    raise exception '0627: the status lists did not get their four policies each';
  end if;
end;
$$;

notify pgrst, 'reload schema';
