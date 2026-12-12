-- =============================================================================
-- 0022_iam_scope.sql — IAM phase I-2, migration 1 of 3 (spec I4)
--
-- Gives the permission model something to resolve `scope` against.
--
-- I-1 compiled every grant at scope `all`, which was the honest encoding of a
-- system with no row-level scope at all. Narrowing those grants is meaningless
-- until a row can answer "which class / department / person is this?", and
-- today most rows cannot:
--
--   * students.class_name and students.section are FREE TEXT. There is no
--     class_id and no section_id, so "the students in my class" is not a
--     question this schema can answer.
--   * Neither staff nor students link to a login. profiles has no staff_id and
--     staff has no profile_id, so `own` and `assigned` have no join path from
--     auth.uid() to anything.
--   * public.branches exists and NOTHING references it. Branch scope is inert.
--
-- This migration adds the missing columns, backfills them from the text that is
-- there, reports every row it could not resolve instead of guessing, and
-- publishes iam.scope_map — the per-table record of which column each scope
-- level resolves against, which is what makes risk R1 reviewable rather than
-- a thing discovered three weeks later by a teacher seeing one class too many.
--
-- BEHAVIOUR CHANGE: none. Every column added is nullable, every function added
-- is unreferenced, no policy is touched. 0023 rewrites the policies; the flag
-- in 0023 is what changes what anyone sees.
--
-- DEVIATION from 18-data-model-and-delivery.md §18.4: staff.profile_id is
-- scheduled for I7 (0023_hr_employee.sql), two migrations after the RLS
-- rewrite. That ordering cannot work — `own` and `assigned` scope resolve
-- through exactly that column, so I5's policies would reference a column that
-- does not exist yet. The column and its backfill are pulled forward here; I7
-- keeps the other sixteen employee-master concerns and re-runs the backfill
-- idempotently.
--
-- ROLLBACK: drop the added columns (all nullable, nothing reads them yet), drop
-- the iam tables and functions created here. Reversible in full.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The reconciliation report
--
-- Every row this migration could not resolve lands here with the reason and the
-- raw value, for a human to fix. Never a guess: a student silently attached to
-- the wrong class is a teacher seeing a child who is not theirs, and it is
-- invisible until someone complains.
-- -----------------------------------------------------------------------------
create table if not exists iam.scope_backfill_review (
  id          bigserial primary key,
  table_name  text not null,
  row_id      uuid not null,
  school_id   uuid,
  column_name text not null,
  raw_value   text,
  reason      text not null check (reason in (
                'class_not_found',      -- class_name matches no class in the session
                'section_not_found',    -- section matches no section in that class
                'no_session',           -- row has no academic_session_id to resolve against
                'no_class',             -- section cannot resolve because class did not
                'email_missing',        -- no email to match a login on
                'email_unmatched',      -- email matches no profile in this school
                'email_ambiguous')),    -- email matches more than one row on one side
  detail      jsonb not null default '{}'::jsonb,
  resolved_at timestamptz,
  resolved_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  unique (table_name, row_id, column_name)
);

comment on table iam.scope_backfill_review is
  'Rows the I-2 scope backfill could not resolve. Service-role only: it carries '
  'staff and student email addresses, which is what a human needs to resolve a '
  'mismatch, and is why authenticated has no grant on it.';

create index if not exists idx_scope_review_open
  on iam.scope_backfill_review (table_name, reason)
  where resolved_at is null;


-- -----------------------------------------------------------------------------
-- 2. Identity links — auth.uid() to a person
--
-- Without these, `own` and `assigned` cannot be expressed at all.
-- -----------------------------------------------------------------------------
alter table public.staff
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

alter table public.students
  add column if not exists profile_id uuid references public.profiles(id) on delete set null;

comment on column public.staff.profile_id is
  'The login this employee record belongs to. Nullable: an employee with no '
  'login is valid (the acceptance gate requires it), as is a login with no '
  'employee record.';

-- One login is one employee and one student. Partial, because null is the
-- normal state for staff who never sign in.
create unique index if not exists uq_staff_profile
  on public.staff (profile_id) where profile_id is not null;

create unique index if not exists uq_students_profile
  on public.students (profile_id) where profile_id is not null;

-- Backfill: unambiguous email match inside the same school, both directions.
-- n_profiles = 1 AND n_rows = 1 means this email identifies exactly one staff
-- row and exactly one profile. Anything else is reported, not resolved.
do $$
declare
  v_linked int;
begin
  with cand as (
    select st.id as row_id, p.id as profile_id, st.school_id, st.email,
           count(*) over (partition by st.id) as n_profiles,
           count(*) over (partition by p.id)  as n_rows
      from public.staff st
      join public.profiles p
        on p.school_id = st.school_id
       and lower(btrim(p.email)) = lower(btrim(st.email))
     where st.profile_id is null
       and nullif(btrim(st.email), '') is not null
       and nullif(btrim(p.email), '')  is not null
  )
  update public.staff st
     set profile_id = c.profile_id
    from cand c
   where c.row_id = st.id and c.n_profiles = 1 and c.n_rows = 1;
  get diagnostics v_linked = row_count;
  raise notice 'I-2 backfill: staff.profile_id linked % row(s)', v_linked;
end $$;

do $$
declare
  v_linked int;
begin
  with cand as (
    select s.id as row_id, p.id as profile_id,
           count(*) over (partition by s.id) as n_profiles,
           count(*) over (partition by p.id) as n_rows
      from public.students s
      join public.profiles p
        on p.school_id = s.school_id
       and lower(btrim(p.email)) = lower(btrim(s.email))
     where s.profile_id is null
       and nullif(btrim(s.email), '') is not null
       and nullif(btrim(p.email), '') is not null
  )
  update public.students s
     set profile_id = c.profile_id
    from cand c
   where c.row_id = s.id and c.n_profiles = 1 and c.n_rows = 1;
  get diagnostics v_linked = row_count;
  raise notice 'I-2 backfill: students.profile_id linked % row(s)', v_linked;
end $$;

-- Report every staff row that still has no login, with why. Only staff:
-- a student without a login is the norm, an employee without one is a fact
-- someone in HR needs to see.
insert into iam.scope_backfill_review (table_name, row_id, school_id, column_name, raw_value, reason, detail)
select 'staff', st.id, st.school_id, 'profile_id', btrim(st.email),
       case
         when nullif(btrim(st.email), '') is null then 'email_missing'
         when exists (select 1 from public.profiles p
                       where p.school_id = st.school_id
                         and lower(btrim(p.email)) = lower(btrim(st.email)))
              then 'email_ambiguous'
         else 'email_unmatched'
       end,
       jsonb_build_object('employee_no', st.employee_no, 'login_enabled', st.login_enabled)
  from public.staff st
 where st.profile_id is null
on conflict (table_name, row_id, column_name) do nothing;


-- -----------------------------------------------------------------------------
-- 3. Structural scope columns
--
-- students.class_name / .section are free text. classes is unique on
-- (academic_session_id, name) and sections on (class_id, name), so the text
-- resolves deterministically or not at all — there is no ranking to get wrong.
-- -----------------------------------------------------------------------------
alter table public.students
  add column if not exists class_id   uuid references public.classes(id)  on delete set null,
  add column if not exists section_id uuid references public.sections(id) on delete set null;

alter table public.attendance
  add column if not exists class_id   uuid references public.classes(id)  on delete set null,
  add column if not exists section_id uuid references public.sections(id) on delete set null;

alter table public.student_letters
  add column if not exists class_id uuid references public.classes(id) on delete set null;

create index if not exists idx_students_class   on public.students (class_id)   where class_id   is not null;
create index if not exists idx_students_section on public.students (section_id) where section_id is not null;
create index if not exists idx_attendance_section on public.attendance (section_id, date desc) where section_id is not null;
create index if not exists idx_student_letters_class on public.student_letters (class_id) where class_id is not null;

-- 3a. students.class_id from class_name within the session.
update public.students s
   set class_id = c.id
  from public.classes c
 where c.academic_session_id = s.academic_session_id
   and lower(btrim(c.name)) = lower(btrim(s.class_name))
   and s.class_id is null
   and nullif(btrim(s.class_name), '') is not null;

-- 3b. students.section_id from section within that class.
update public.students s
   set section_id = sec.id
  from public.sections sec
 where sec.class_id = s.class_id
   and lower(btrim(sec.name)) = lower(btrim(s.section))
   and s.section_id is null
   and s.class_id is not null
   and nullif(btrim(s.section), '') is not null;

-- 3c. Report what did not resolve. A student whose class_name is blank is not a
-- defect (an unassigned applicant-turned-student is a real state); a student
-- whose class_name names a class that does not exist is.
insert into iam.scope_backfill_review (table_name, row_id, school_id, column_name, raw_value, reason, detail)
select 'students', s.id, s.school_id, 'class_id', btrim(s.class_name),
       case when s.academic_session_id is null then 'no_session' else 'class_not_found' end,
       jsonb_build_object('admission_no', s.admission_no, 'status', s.status)
  from public.students s
 where s.class_id is null
   and nullif(btrim(s.class_name), '') is not null
on conflict (table_name, row_id, column_name) do nothing;

insert into iam.scope_backfill_review (table_name, row_id, school_id, column_name, raw_value, reason, detail)
select 'students', s.id, s.school_id, 'section_id', btrim(s.section),
       case when s.class_id is null then 'no_class' else 'section_not_found' end,
       jsonb_build_object('admission_no', s.admission_no, 'class_name', s.class_name)
  from public.students s
 where s.section_id is null
   and nullif(btrim(s.section), '') is not null
on conflict (table_name, row_id, column_name) do nothing;

-- 3d. Derived tables resolve through the student rather than through their own
-- text columns, so they inherit whatever 3a/3b achieved and cannot disagree
-- with it.
update public.attendance a
   set class_id = s.class_id, section_id = s.section_id
  from public.students s
 where s.id = a.student_id
   and a.class_id is null and a.section_id is null
   and (s.class_id is not null or s.section_id is not null);

update public.student_letters l
   set class_id = s.class_id
  from public.students s
 where s.id = l.student_id
   and l.class_id is null
   and s.class_id is not null;


-- -----------------------------------------------------------------------------
-- 4. Keep the new columns true
--
-- The application still writes class_name and section as text. Without these
-- triggers every student created after this migration has a null class_id and
-- is invisible to their own class teacher the moment 0023's flag flips — a
-- failure that starts small and grows one enrolment at a time. The triggers are
-- the bridge until the application writes ids directly; they never overwrite an
-- explicitly supplied id.
-- -----------------------------------------------------------------------------
create or replace function public.sync_student_scope_ids()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Staleness first, then resolution. A changed class name with an unchanged id
  -- points at the PREVIOUS class, which is worse than no id at all — it is a
  -- teacher seeing a child who moved out of their class. Clearing before the
  -- lookup means the same statement re-resolves it, so the column is never
  -- left null by this trigger.
  if tg_op = 'UPDATE' then
    if new.class_name is distinct from old.class_name
       and new.class_id is not distinct from old.class_id then
      new.class_id   := null;
      new.section_id := null;
    end if;
    if new.section is distinct from old.section
       and new.section_id is not distinct from old.section_id then
      new.section_id := null;
    end if;
  end if;

  if new.class_id is null and nullif(btrim(new.class_name), '') is not null
     and new.academic_session_id is not null then
    select c.id into new.class_id
      from public.classes c
     where c.academic_session_id = new.academic_session_id
       and lower(btrim(c.name)) = lower(btrim(new.class_name));
  end if;

  if new.section_id is null and new.class_id is not null
     and nullif(btrim(new.section), '') is not null then
    select s.id into new.section_id
      from public.sections s
     where s.class_id = new.class_id
       and lower(btrim(s.name)) = lower(btrim(new.section));
  end if;

  return new;
end $$;

drop trigger if exists trg_students_scope_ids on public.students;
create trigger trg_students_scope_ids
  before insert or update of class_name, section, academic_session_id on public.students
  for each row execute function public.sync_student_scope_ids();

create or replace function public.sync_attendance_scope_ids()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.class_id is null or new.section_id is null then
    select s.class_id, s.section_id into new.class_id, new.section_id
      from public.students s where s.id = new.student_id;
  end if;
  return new;
end $$;

drop trigger if exists trg_attendance_scope_ids on public.attendance;
create trigger trg_attendance_scope_ids
  before insert or update of student_id on public.attendance
  for each row execute function public.sync_attendance_scope_ids();


-- -----------------------------------------------------------------------------
-- 5. Explicit scope bindings
--
-- Most scope is derived from the org structure (a teacher's sections come from
-- their timetable). Bindings cover what derivation cannot: an HOD who also
-- covers a second department, a coordinator responsible for three classes, a
-- branch head — the branch case being the only way branch scope resolves at
-- all, since nothing references public.branches.
-- -----------------------------------------------------------------------------
create table if not exists iam.scope_bindings (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  scope_kind text not null check (scope_kind in ('branch','department','class','section')),
  scope_id   uuid not null,
  granted_by uuid references public.profiles(id) on delete set null,
  reason     text,
  valid_from timestamptz not null default now(),
  valid_to   timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint scope_bindings_validity check (valid_to is null or valid_to > valid_from),
  unique (profile_id, scope_kind, scope_id)
);

create index if not exists idx_scope_bindings_live
  on iam.scope_bindings (profile_id, scope_kind)
  where valid_to is null;

drop trigger if exists trg_scope_bindings_touch on iam.scope_bindings;
create trigger trg_scope_bindings_touch before update on iam.scope_bindings
  for each row execute function iam.set_updated_at();

alter table iam.scope_bindings enable row level security;
alter table iam.scope_bindings force row level security;

-- Readable by the holder and by anyone who may see the permission matrix.
-- Written only through I-2's server actions, which run as service role.
drop policy if exists scope_bindings_read on iam.scope_bindings;
create policy scope_bindings_read on iam.scope_bindings for select to authenticated
  using (
    profile_id = (select auth.uid())
    or (school_id = (select iam.current_school_id())
        and (select iam.can('iam.permissions.scope', 'view')))
  );


-- -----------------------------------------------------------------------------
-- 6. Resolvers
--
-- Each returns the set the caller holds, in the key space the row carries, so a
-- policy is one array membership test. All are stable + security definer and
-- meant to be called as `(select iam.scoped_x())` so Postgres hoists them into
-- an InitPlan and evaluates them once per statement rather than once per row —
-- the difference between a 300 ms student list and a 30 s one.
-- -----------------------------------------------------------------------------
create or replace function iam.current_staff_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.staff s where s.profile_id = (select auth.uid())
$$;

create or replace function iam.current_student_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id from public.students s
   where s.profile_id = (select auth.uid()) and s.promoted = false
   order by s.created_at desc limit 1
$$;

comment on function iam.current_student_id() is
  'A student has one row per academic session; the promoted ones are history. '
  'Returns the live row, so `own` scope means this year.';

create or replace function iam.scoped_branches()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct b.scope_id), '{}'::uuid[])
    from iam.scope_bindings b
   where b.profile_id = (select auth.uid())
     and b.scope_kind = 'branch'
     and b.valid_from <= now()
     and (b.valid_to is null or b.valid_to > now())
$$;

comment on function iam.scoped_branches() is
  'Explicit bindings only. No table in public references public.branches, so '
  'there is nothing to derive from; branch scope resolves to the empty set and '
  'therefore to no rows until multi-branch is real. Fails closed, deliberately.';

create or replace function iam.scoped_departments()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select b.scope_id as id
      from iam.scope_bindings b
     where b.profile_id = (select auth.uid()) and b.scope_kind = 'department'
       and b.valid_from <= now() and (b.valid_to is null or b.valid_to > now())
    union
    select st.department_id
      from public.staff st
     where st.profile_id = (select auth.uid()) and st.department_id is not null
  ) q where id is not null
$$;

comment on function iam.scoped_departments() is
  'My own department, plus explicit bindings. public.departments has no head '
  'column — only public.houses does — so "the department I head" is not a fact '
  'this schema records and an HOD covering a second department needs a binding. '
  'When I6 introduces org_units with a head, that becomes a third union arm.';

create or replace function iam.scoped_sections()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select b.scope_id as id
      from iam.scope_bindings b
     where b.profile_id = (select auth.uid()) and b.scope_kind = 'section'
       and b.valid_from <= now() and (b.valid_to is null or b.valid_to > now())
    union
    select t.section_id
      from public.timetable_entries t
     where t.staff_id = iam.current_staff_id()
    union
    select cs.section_id
      from public.class_subjects cs
     where cs.staff_id = iam.current_staff_id() and cs.section_id is not null
    union
    select s.section_id
      from public.students s
     where s.id = iam.current_student_id() and s.section_id is not null
  ) q where id is not null
$$;

comment on function iam.scoped_sections() is
  'A teacher''s assignment is derived from what they actually teach — the '
  'timetable and the class-subject allocation — because that is the only record '
  'this schema keeps of it. There is no class_teacher column; when one exists it '
  'is a fourth union arm here and nothing else changes.';

create or replace function iam.scoped_classes()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select b.scope_id as id
      from iam.scope_bindings b
     where b.profile_id = (select auth.uid()) and b.scope_kind = 'class'
       and b.valid_from <= now() and (b.valid_to is null or b.valid_to > now())
    union
    select sec.class_id
      from public.sections sec
     where sec.id = any (iam.scoped_sections())
    union
    -- a subject taught to a whole class rather than one section
    select cs.class_id
      from public.class_subjects cs
     where cs.staff_id = iam.current_staff_id() and cs.section_id is null
  ) q where id is not null
$$;

grant execute on function iam.current_staff_id()    to authenticated;
grant execute on function iam.current_student_id()  to authenticated;
grant execute on function iam.scoped_branches()     to authenticated;
grant execute on function iam.scoped_departments()  to authenticated;
grant execute on function iam.scoped_sections()     to authenticated;
grant execute on function iam.scoped_classes()      to authenticated;


-- -----------------------------------------------------------------------------
-- 7. iam.scope_map — the per-table scope decision, as data
--
-- Risk R1 in §18.10 is "the backfill maps a table to the wrong column; users see
-- too much", and its stated mitigation is a per-table review with a named owner.
-- A review needs an artifact. This is it: one row per RLS'd table naming the
-- column each scope level resolves against, reviewable with a SELECT.
--
-- A NULL column means the table cannot resolve that level, and 0023 emits no
-- predicate arm for it — so a user holding `department` scope on a table with no
-- department column sees NOTHING, not everything. Fail closed is the only safe
-- reading of "I do not know".
-- -----------------------------------------------------------------------------
create table if not exists iam.scope_map (
  table_name     text primary key,
  resource_path  text not null references iam.resources(path) on update cascade,
  school_col     text not null default 'school_id',
  branch_col     text,
  department_col text,
  class_col      text,
  section_col    text,
  owner_col      text,
  owner_kind     text check (owner_kind in ('profile','staff','student')),
  note           text not null,
  reviewed_at    timestamptz,
  reviewed_by    text,
  constraint scope_map_owner_pair check ((owner_col is null) = (owner_kind is null))
);

comment on table iam.scope_map is
  'Which column each scope level resolves against, per table. NULL means the '
  'table cannot resolve that level and the policy omits the arm, so the scope '
  'yields no rows rather than all of them.';

alter table iam.scope_map enable row level security;
alter table iam.scope_map force row level security;
drop policy if exists scope_map_read on iam.scope_map;
create policy scope_map_read on iam.scope_map for select to authenticated using (true);

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  -- ---- the tables where narrowing actually changes what someone sees --------
  ('students', 'students.list', null, null, 'class_id', 'section_id', 'profile_id', 'profile',
   'The headline case. assigned = the sections on my timetable; own = the student themselves. No branch link exists.'),
  ('attendance', 'academics.attendance', null, null, 'class_id', 'section_id', null, null,
   'Resolved through the student, never through its own class_name/section text, so it cannot disagree with students.'),
  ('student_letters', 'students.letters', null, null, 'class_id', null, null, null,
   'Class only. A letter has no section of its own; it inherits the student''s class at issue time.'),
  ('staff', 'iam.employees', null, 'department_id', null, null, 'profile_id', 'profile',
   'own = my own employee record, which is what eight of the eighteen default roles get.'),
  ('timetable_entries', 'academics.timetable', null, null, 'class_id', 'section_id', 'staff_id', 'staff',
   'own = the periods I teach.'),
  ('class_subjects', 'academics.subjects', null, null, 'class_id', 'section_id', 'staff_id', 'staff',
   'own = the subject allocations naming me.'),
  ('sections', 'academics.sessions', null, null, 'class_id', 'id', null, null,
   'A section is its own section key — section scope on this table is exactly the sections I hold.'),
  ('classes', 'academics.sessions', null, null, 'id', null, null, null,
   'A class is its own class key.'),
  ('departments', 'iam.org', null, 'id', null, null, null, null,
   'A department is its own department key. No head column exists here (houses has one, departments does not), so there is no owner.'),
  ('houses', 'academics.sessions', null, null, null, null, 'head_staff_id', 'staff',
   'own = the house I am head of. The only place in the schema that records a headship.'),
  ('branches', 'academics.sessions', 'id', null, null, null, null, null,
   'A branch is its own branch key. Inert until something references it.'),

  -- ---- school-level configuration ------------------------------------------
  -- These narrow no further than the tenant. Stated explicitly rather than
  -- omitted, because "we decided school-level" and "nobody looked" must not
  -- look the same in this table.
  ('academic_sessions', 'academics.sessions', null, null, null, null, null, null, 'School-level configuration.'),
  ('terms', 'academics.sessions', null, null, null, null, null, null, 'School-level configuration.'),
  ('streams', 'academics.sessions', null, null, null, null, null, null, 'School-level configuration.'),
  ('curricula', 'academics.sessions', null, null, null, null, null, null, 'School-level configuration.'),
  ('subjects', 'academics.subjects', null, null, null, null, null, null, 'A subject is not owned by a class; class_subjects is where it becomes scoped.'),
  ('subject_groups', 'academics.subjects', null, null, null, null, null, null, 'School-level configuration.'),
  ('subject_group_subjects', 'academics.subjects', null, null, null, null, null, null, 'Child of subject_groups.'),
  ('periods', 'academics.timetable', null, null, null, null, null, null, 'The bell schedule is school-wide.'),
  ('working_days', 'academics.timetable', null, null, null, null, null, null, 'School-level configuration.'),
  ('holidays', 'academics.timetable', null, null, null, null, null, null, 'School-level configuration.'),
  ('designations', 'iam.org', null, null, null, null, null, null, 'School-level configuration.'),
  ('custom_field_definitions', 'settings.school', null, null, null, null, null, null, 'School-level configuration.'),
  ('school_settings', 'settings.school', null, null, null, null, null, null, 'School-level configuration.'),
  ('communications', 'communication.notices', null, null, null, null, null, null,
   'Audience targeting lives in the row, not in RLS. Narrowing this needs a delivery model, which is F5.'),

  -- ---- admission ------------------------------------------------------------
  -- Admission is pre-enrolment: an applicant has no class_id and no section, so
  -- there is nothing narrower than the tenant to resolve against. The admission
  -- architecture (docs/architecture/admission/db) introduces the ids that would
  -- change this; until those tables exist, school-level is the truthful answer.
  ('admission_enquiries', 'admission.enquiries', null, null, null, null, null, null, 'Applicants are pre-enrolment; no class_id exists to scope on.'),
  ('admission_documents', 'admission.enquiries', null, null, null, null, null, null, 'Child of admission_enquiries.'),
  ('admission_enquiry_documents', 'admission.enquiries', null, null, null, null, null, null, 'Child of admission_enquiries.'),
  ('admission_enquiry_followups', 'admission.enquiries', null, null, null, null, null, null, 'Child of admission_enquiries.'),
  ('admission_exam_subjects', 'admission.enquiries', null, null, null, null, null, null, 'Child of admission_enquiries.'),
  ('admission_settings', 'admission.enquiries', null, null, null, null, null, null, 'School-level configuration.'),
  ('application_fees', 'admission.fees', null, null, null, null, null, null, 'School-level configuration.'),
  ('document_templates', 'admission.forms', null, null, null, null, null, null, 'School-level configuration.'),
  ('document_template_versions', 'admission.forms', null, null, null, null, null, null, 'Child of document_templates.'),
  ('document_template_classes', 'admission.forms', null, null, null, null, null, null, 'Child of document_templates.'),
  ('template_merge_fields', 'admission.forms', null, null, null, null, null, null, 'Child of document_templates.'),

  -- ---- fees -----------------------------------------------------------------
  -- Every fee table reaches a student only through student_id. Denormalising a
  -- section onto a receipt to let a class teacher see it is a schema change made
  -- for a permission check, and the roles that read fees hold school scope.
  ('fee_types', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('fee_structures', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('fee_structure_items', 'fees.configuration', null, null, null, null, null, null, 'Child of fee_structures.'),
  ('fee_concessions', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('student_fee_categories', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('student_fee_concessions', 'fees.configuration', null, null, null, null, null, null,
   'Reaches a student only via student_id. Accountants hold school scope; narrowing needs a denormalised section this table should not carry.'),
  ('fee_fines', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('fee_settings', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('bank_accounts', 'fees.configuration', null, null, null, null, null, null, 'School-level configuration.'),
  ('fee_receipts', 'admission.fees', null, null, null, null, null, null, 'A financial record; scoping it by class would hide receipts from the people who reconcile them.'),

  -- ---- IAM configuration ----------------------------------------------------
  ('roles', 'iam.roles', null, null, null, null, null, null, 'A role is tenant-wide by definition.'),
  ('role_permissions', 'iam.roles', null, null, null, null, null, null, 'Child of roles.'),
  ('permission_groups', 'iam.roles', null, null, null, null, null, null, 'School-level configuration.'),
  ('permission_group_items', 'iam.roles', null, null, null, null, null, null, 'Child of permission_groups.'),

  -- ---- hand-written policies -------------------------------------------------
  -- Not generated by apply_tenant_rls, but tenant tables with RLS all the same.
  -- A scope decision is owed for every RLS'd table, not only the convenient ones.
  ('admission_enquiry_history', 'admission.enquiries', null, null, null, null, null, null,
   'Append-only history of an enquiry; inherits the enquiry''s reach.'),
  ('device_tokens', 'communication.notices', null, null, null, null, 'profile_id', 'profile',
   'A push token belongs to one login. own is the correct default and the current policy already enforces it.'),
  ('promotion_runs', 'academics.promotion', null, null, null, null, null, null,
   'A promotion run moves a whole cohort; scoping it below the school would show half a run.'),
  ('school_integrations', 'settings.integrations', null, null, null, null, null, null,
   'Tenant-wide, and holds credentials — this row exists so that a future narrowing is a decision rather than an oversight.')
on conflict (table_name) do nothing;


-- -----------------------------------------------------------------------------
-- 8. Self-verification
--
-- The migration proves its own claims. A scope_map row naming a column that does
-- not exist would produce a policy that fails to compile in 0023, at which point
-- the tenant is locked out of a table — so it fails here instead.
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  c text;
begin
  for r in select * from iam.scope_map loop
    if to_regclass('public.' || quote_ident(r.table_name)) is null then
      raise exception 'iam.scope_map names table public.% which does not exist', r.table_name;
    end if;

    foreach c in array array_remove(array[r.school_col, r.branch_col, r.department_col,
                                          r.class_col, r.section_col, r.owner_col], null)
    loop
      if not exists (
        select 1 from information_schema.columns
         where table_schema = 'public' and table_name = r.table_name and column_name = c)
      then
        raise exception 'iam.scope_map: public.%.% does not exist', r.table_name, c;
      end if;
    end loop;
  end loop;
end $$;

-- Every table the tenant policy generator covers must have a scope decision.
-- A table with RLS and no row here is a table nobody made a decision about, and
-- 0023 would have to guess. Detected by the generated policy name, which is the
-- only durable record of an apply_tenant_rls() call.
do $$
declare
  v_missing text[];
begin
  select coalesce(array_agg(distinct p.tablename order by p.tablename), '{}')
    into v_missing
    from pg_policies p
   where p.schemaname = 'public'
     and p.policyname = p.tablename || '_select'
     and not exists (select 1 from iam.scope_map m where m.table_name = p.tablename);

  if array_length(v_missing, 1) > 0 then
    raise exception 'tables under apply_tenant_rls with no iam.scope_map row: %',
      array_to_string(v_missing, ', ');
  end if;
end $$;

-- The identity link must be one-to-one. The partial unique indexes enforce it;
-- this asserts the backfill did not need them to.
do $$
declare
  v_dupe int;
begin
  select count(*) into v_dupe from (
    select profile_id from public.staff where profile_id is not null
     group by profile_id having count(*) > 1) q;
  if v_dupe > 0 then
    raise exception 'staff.profile_id backfill produced % duplicated login(s)', v_dupe;
  end if;
end $$;

-- Coverage, reported rather than enforced: a school that has not set up classes
-- yet legitimately resolves nothing, and failing the migration for that would be
-- wrong. The numbers are what the operator reads before flipping 0023's flag.
do $$
declare
  v_students int; v_with_class int; v_with_section int;
  v_staff int; v_staff_linked int; v_open int;
begin
  select count(*), count(class_id), count(section_id) into v_students, v_with_class, v_with_section
    from public.students;
  select count(*), count(profile_id) into v_staff, v_staff_linked from public.staff;
  select count(*) into v_open from iam.scope_backfill_review where resolved_at is null;

  raise notice 'I-2 scope coverage: students % (class % / section %), staff % (login %), % row(s) need review',
    v_students, v_with_class, v_with_section, v_staff, v_staff_linked, v_open;
end $$;


-- -----------------------------------------------------------------------------
-- 9. Reporting surface for the CI guard and the review screen
--
-- `unresolved_rows` counts rows that NO narrow scope can reach — every scope
-- column null at once. That is the number that matters before 0023's flag flip,
-- because it is exactly how many rows become invisible to a narrowly-scoped
-- user on the day it happens.
-- -----------------------------------------------------------------------------
create or replace function public.iam_scope_coverage()
returns table (
  table_name       text,
  resource_path    text,
  resolves         text[],
  total_rows       bigint,
  unresolved_rows  bigint
)
language plpgsql stable security definer set search_path = '' as $$
declare
  r record;
  v_total bigint;
  v_unresolved bigint;
begin
  if not iam.is_admin_bypass() then
    raise exception 'insufficient privilege';
  end if;

  -- `m.` qualification is not cosmetic: an unqualified `table_name` here binds
  -- to the OUT parameter of the same name, not to the column.
  for r in select m.* from iam.scope_map m order by m.table_name loop
    execute format('select count(*) from public.%I', r.table_name) into v_total;

    if r.class_col is null and r.section_col is null and r.owner_col is null then
      v_unresolved := 0;
    else
      execute format(
        'select count(*) from public.%I where %s',
        r.table_name,
        array_to_string(
          array_remove(array[
            case when r.class_col   is not null then quote_ident(r.class_col)   || ' is null' end,
            case when r.section_col is not null then quote_ident(r.section_col) || ' is null' end,
            case when r.owner_col   is not null then quote_ident(r.owner_col)   || ' is null' end
          ], null), ' and '))
      into v_unresolved;
    end if;

    table_name      := r.table_name;
    resource_path   := r.resource_path;
    resolves        := array_remove(array[
                         'school',
                         case when r.branch_col     is not null then 'branch'     end,
                         case when r.department_col is not null then 'department' end,
                         case when r.class_col      is not null then 'class'      end,
                         case when r.section_col    is not null then 'assigned'   end,
                         case when r.owner_col      is not null then 'own'        end], null);
    total_rows      := v_total;
    unresolved_rows := v_unresolved;
    return next;
  end loop;
end $$;

revoke all on function public.iam_scope_coverage() from public;
grant execute on function public.iam_scope_coverage() to authenticated;

grant usage on schema iam to authenticated;
grant select on iam.scope_map      to authenticated;
grant select on iam.scope_bindings to authenticated;
-- scope_backfill_review is deliberately absent: it holds email addresses and is
-- read by the service role only.
