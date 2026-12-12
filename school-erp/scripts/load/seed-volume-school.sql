-- One school at real volume, for Session D of SCALE-PLAN.md.
--
-- Everything this plan says about page speed is currently calculated from a
-- 296-student database. This builds the school those numbers were guessed for —
-- ~8,000 students, ~16,000 guardians, ~150 staff, every one of them a real login,
-- and a year of attendance to date — so the guesses can be replaced by
-- measurements.
--
--   export PATH="/usr/local/opt/libpq/bin:$PATH"
--   psql "$PGURL" -v ON_ERROR_STOP=1 -f scripts/load/seed-volume-school.sql
--
-- Variables, all optional:
--   -v code=LOAD25          the school code (teardown keys on it)
--   -v students=8000
--   -v sections_per_class=6
--   -v staff=150
--   -v guardians_per_student=2
--   -v att_from=2026-04-01
--   -v att_to=today         'today' or a date. 2027-03-31 gives the full ~2M rows;
--                           the default stops at today because a sweep that finds
--                           absences in the future is not measuring anything real.
--
-- Idempotent: it purges the school of the same code first, through
-- purge_school(), which is the only delete the tenant guard lets through. Auth
-- users are NOT covered by that cascade — every login here is minted on the
-- @load25.test domain precisely so teardown can find them in one statement. See
-- scripts/load/teardown-volume-school.sql.
--
-- ── Why this is SQL and not another seed-*.mjs ────────────────────────────────
-- The existing seeders speak to PostgREST, one round trip per batch. At 8,000
-- students, 16,000 guardians, 24,000 auth users and a million attendance rows
-- that is tens of thousands of round trips from a laptop in the wrong hemisphere.
-- This does the same work set-based, in the database, in minutes. It is also the
-- plan's own first code rule: no await inside a loop over school data.
--
-- ── Why auth.users is written directly ───────────────────────────────────────
-- The Admin API mints one user per HTTPS call and is rate limited. 24,000 of them
-- is hours. The rows here carry exactly the columns a working row carries —
-- copied from a live one — plus the auth.identities row that GoTrue needs before
-- it will accept a password. handle_new_user() still fires and still makes the
-- profile, so nothing downstream can tell these apart. The acceptance test signs
-- in as one of them over the real API to prove that.

\set ON_ERROR_STOP on

\if :{?code}
\else
  \set code LOAD25
\endif
\if :{?students}
\else
  \set students 8000
\endif
\if :{?sections_per_class}
\else
  \set sections_per_class 6
\endif
\if :{?staff}
\else
  \set staff 150
\endif
\if :{?guardians_per_student}
\else
  \set guardians_per_student 2
\endif
\if :{?att_from}
\else
  \set att_from '2026-04-01'
\endif
\if :{?att_to}
\else
  \set att_to 'today'
\endif

-- A million-row insert does not fit in the 2-minute default, and this script is
-- run by hand, never by the app.
set statement_timeout = 0;

\timing on

\echo ''
\echo '════════ Session D volume seed ════════'
\echo ''

-- ---------------------------------------------------------------------------
-- 0. Teardown
-- ---------------------------------------------------------------------------

\echo '── 0. purging any previous run'

-- The teardown script IS the teardown, rather than a second copy of it here.
-- Its ordering is subtle and hard won — profiles detached in batches, then the
-- attendance, then the school, then the logins — and two copies of that would
-- drift apart on the first thing learned about it. It reads the same :code.
\i scripts/load/teardown-volume-school.sql

-- ---------------------------------------------------------------------------
-- 1. The school
-- ---------------------------------------------------------------------------
--
-- The insert fires six triggers (see \d schools): roles, settings, a trial
-- subscription, certificate tokens, the parent role and report-card tokens all
-- arrive with it. Nothing below re-creates them.

\echo '── 1. school, session, classes, sections'

insert into public.schools (name, code, board, address, phone, email, academic_year, subdomain, city, state, pincode)
values ('Load Test Public School', :'code', 'CBSE',
        '1 Volume Road, Bengaluru', '+91 80 4000 0000', 'office@load25.test',
        -- The subdomain is derived from the code, not fixed: idx_schools_subdomain
        -- is unique on lower(subdomain), so a hard-coded one means a smaller
        -- rehearsal fixture cannot exist beside the real one.
        '2026-2027', lower(:'code'), 'Bengaluru', 'Karnataka', '560001');

insert into public.academic_sessions (school_id, name, start_date, end_date, is_active, admission_enabled)
select id, '2026-2027', date '2026-04-01', date '2027-03-31', true, true
  from public.schools where code = :'code';

-- 15 classes, so ~89 students per section at the default 8,000 / 6 sections.
insert into public.classes (school_id, academic_session_id, name, class_type, total_capacity, admission_open, sort_order)
select s.id, a.id, c.name, c.kind, 120, c.ord <= 6, c.ord
  from public.schools s
  join public.academic_sessions a on a.school_id = s.id
  cross join (values
    ('Nursery','Pre-Primary',1), ('LKG','Pre-Primary',2), ('UKG','Pre-Primary',3),
    ('Grade 1','Primary',4), ('Grade 2','Primary',5), ('Grade 3','Primary',6),
    ('Grade 4','Primary',7), ('Grade 5','Primary',8),
    ('Grade 6','Middle',9), ('Grade 7','Middle',10), ('Grade 8','Middle',11),
    ('Grade 9','Secondary',12), ('Grade 10','Secondary',13),
    ('Grade 11','Senior',14), ('Grade 12','Senior',15)
  ) as c(name, kind, ord)
 where s.code = :'code';

insert into public.sections (school_id, class_id, name, capacity, sort_order)
select c.school_id, c.id, chr(64 + g.n), 120, g.n
  from public.classes c
  join public.schools s on s.id = c.school_id and s.code = :'code'
  cross join generate_series(1, :sections_per_class) as g(n);

-- ---------------------------------------------------------------------------
-- 2. Organisation and staff
-- ---------------------------------------------------------------------------

\echo '── 2. departments, designations, staff'

insert into public.departments (school_id, name)
select s.id, d.name
  from public.schools s
  cross join (values ('Academics'), ('Administration'), ('Accounts'), ('Sports'), ('Transport')) as d(name)
 where s.code = :'code';

insert into public.designations (school_id, department_id, name)
select d.school_id, d.id, x.name
  from public.departments d
  join public.schools s on s.id = d.school_id and s.code = :'code'
  cross join lateral (
    select unnest(
      case d.name
        when 'Academics'      then array['Principal','Senior Teacher','Teacher']
        when 'Administration' then array['Office Manager','Receptionist']
        when 'Accounts'       then array['Accountant']
        when 'Sports'         then array['Sports Coach']
        else array['Driver']
      end) as name
  ) x;

-- Staff are dealt round-robin across the designations, so the directory, the
-- department filters and the shift screens all have something to group by. The
-- designations are numbered once in a CTE rather than re-counted per row: at 150
-- staff that hardly matters, but the same shape carries the 8,000-row insert
-- below, where it matters a great deal.
with desig as (
  select dg.id, dg.name, dg.department_id, dp.name as dept_name,
         (row_number() over (order by dp.name, dg.name)) - 1 as idx,
         count(*) over () as n
    from public.designations dg
    join public.departments dp on dp.id = dg.department_id
    join public.schools s on s.id = dp.school_id and s.code = :'code'
)
insert into public.staff (
  school_id, employee_no, first_name, last_name, gender, dob, email, phone,
  department_id, designation_id, department, designation, date_of_joining, status, login_enabled)
select
  s.id,
  'EMP' || lpad(g.n::text, 5, '0'),
  (array['Asha','Ravi','Neha','Vikram','Priya','Arjun','Fatima','Suresh','Anita','Deepak',
         'Kavya','Manoj','Sunita','Rahul','Geeta','Imran','Lata','Nikhil','Pooja','Sanjay'])[1 + (g.n % 20)],
  (array['Menon','Kulkarni','Iyer','Rao','Nair','Desai','Sheikh','Patil','Joshi','Bose',
         'Sharma','Reddy','Patel','Gupta','Singh'])[1 + (g.n % 15)],
  case when g.n % 2 = 0 then 'F' else 'M' end,
  date '1975-01-01' + (g.n * 37 % 7000),
  'e' || g.n || '@load25.test',
  '+91 98' || lpad((45000000 + g.n)::text, 8, '0'),
  desig.department_id,
  desig.id,
  desig.dept_name,
  desig.name,
  date '2020-06-01' + (g.n % 1500),
  'active',
  true
  from public.schools s
  cross join generate_series(1, :staff) as g(n)
  join desig on desig.idx = (g.n - 1) % desig.n
 where s.code = :'code';

-- ---------------------------------------------------------------------------
-- 3. Students
-- ---------------------------------------------------------------------------
--
-- class_name/section are text on this table and trg_students_scope_ids resolves
-- them to class_id/section_id, so only the text is set here. Students are dealt
-- round-robin across every section, which keeps section sizes within one of each
-- other however the counts are varied.

\echo '── 3. students'

with sec as (
  select c.name as class_name, sec.name as section_name,
         (row_number() over (order by c.sort_order, sec.sort_order)) - 1 as idx,
         count(*) over () as n
    from public.sections sec
    join public.classes c on c.id = sec.class_id
    join public.schools s on s.id = sec.school_id and s.code = :'code'
)
insert into public.students (
  school_id, academic_session_id, admission_no, first_name, last_name, gender, dob,
  phone, guardian_name, guardian_phone, father_name, mother_name,
  class_name, section, blood_group, date_of_admission, status)
select
  s.id,
  a.id,
  'ADM' || lpad(g.n::text, 6, '0'),
  (array['Aarav','Diya','Vihaan','Ananya','Advait','Ishita','Kabir','Meera','Rohan','Saanvi',
         'Aditya','Riya','Arnav','Tara','Dhruv','Kiara','Ayaan','Navya','Reyansh','Anvi',
         'Shaurya','Myra','Atharv','Aadhya'])[1 + (g.n % 24)],
  (array['Sharma','Reddy','Nair','Patel','Gupta','Menon','Rao','Iyer','Singh','Desai',
         'Kulkarni','Bose'])[1 + ((g.n / 24) % 12)],
  case when g.n % 2 = 0 then 'F' else 'M' end,
  date '2008-01-01' + (g.n * 53 % 5800),
  '+91 90' || lpad((12000000 + g.n)::text, 8, '0'),
  -- Surnames are given per-student rather than per-family on purpose: the
  -- search and sibling screens are useless when 8,000 rows share twelve names.
  (array['Sharma','Reddy','Nair','Patel','Gupta','Menon','Rao','Iyer','Singh','Desai',
         'Kulkarni','Bose'])[1 + ((g.n / 24) % 12)] || ' Kumar ' || g.n,
  '+91 91' || lpad((12000000 + g.n)::text, 8, '0'),
  (array['Sharma','Reddy','Nair','Patel','Gupta','Menon','Rao','Iyer','Singh','Desai',
         'Kulkarni','Bose'])[1 + ((g.n / 24) % 12)] || ' Kumar ' || g.n,
  (array['Aarav','Diya','Vihaan','Ananya','Advait','Ishita','Kabir','Meera','Rohan','Saanvi',
         'Aditya','Riya','Arnav','Tara','Dhruv','Kiara','Ayaan','Navya','Reyansh','Anvi',
         'Shaurya','Myra','Atharv','Aadhya'])[1 + ((g.n + 7) % 24)] || ' Devi ' || g.n,
  sec.class_name,
  sec.section_name,
  (array['A+','B+','O+','AB+','A-','O-'])[1 + (g.n % 6)],
  date '2026-04-05',
  'active'
  from public.schools s
  join public.academic_sessions a on a.school_id = s.id
  cross join generate_series(1, :students) as g(n)
  join sec on sec.idx = (g.n - 1) % sec.n
 where s.code = :'code';

-- Roll numbers are unique per (session, class, section) — idx_students_roll_no —
-- so they are numbered after the fact rather than guessed from the loop counter.
update public.students st
   set roll_no = r.rn
  from (
    select st2.id,
           row_number() over (partition by st2.class_name, st2.section order by st2.admission_no) as rn
      from public.students st2
      join public.schools s on s.id = st2.school_id and s.code = :'code'
  ) r
 where r.id = st.id;

\echo '── 4. guardians'

-- The guardian and the link that proves whose guardian it is are made together,
-- from one materialized list of (student, role) pairs. Matching them back up by
-- name afterwards would be guesswork — `Sharma Kumar` is not a key.
with pairs as materialized (
  select gen_random_uuid() as guardian_id,
         st.id             as student_id,
         st.school_id,
         r.k,
         case when r.k = 1 then st.father_name else st.mother_name end as full_name,
         case when r.k = 1 then 'father' else 'mother' end as relation,
         row_number() over (order by st.admission_no, r.k) as seq
    from public.students st
    join public.schools s on s.id = st.school_id and s.code = :'code'
    cross join generate_series(1, :guardians_per_student) as r(k)
),
made as (
  insert into public.guardians (id, school_id, full_name, phone, email, relation, login_enabled, is_active)
  select guardian_id, school_id, full_name,
         '+91 9' || lpad((200000000 + seq)::text, 9, '0'),
         'g' || seq || '@load25.test',
         relation, true, true
    from pairs
  returning id
)
-- Without this link my_children() returns nothing and every parent-portal
-- measurement would be measuring an empty page.
insert into public.guardian_students (school_id, guardian_id, student_id, relation, is_primary)
select school_id, guardian_id, student_id, relation, k = 1
  from pairs;

\echo ''
\echo '── seeded so far:'
select
  (select count(*) from public.students  st join public.schools s on s.id = st.school_id where s.code = :'code') as students,
  (select count(*) from public.guardians gd join public.schools s on s.id = gd.school_id where s.code = :'code') as guardians,
  (select count(*) from public.staff     sf join public.schools s on s.id = sf.school_id where s.code = :'code') as staff,
  (select count(*) from public.sections  sx join public.schools s on s.id = sx.school_id where s.code = :'code') as sections;

-- ---------------------------------------------------------------------------
-- 5. Logins — one real auth user per student, guardian and staff member
-- ---------------------------------------------------------------------------

\echo ''
\echo '── 5. auth users (this is the slow one)'

\if :{?password}
\else
  \set password 'Load@12345'
\endif

-- ONE bcrypt, reused by every row. crypt(pw, gen_salt('bf')) is volatile, so
-- inlining it would re-hash per user — 24,000 bcrypts is twenty minutes of CPU
-- for no benefit, since every account here shares the same password anyway.
create temporary table _pw as
select extensions.crypt(:'password', extensions.gen_salt('bf')) as hash;

-- The three populations, each with the login handle it will sign in with and
-- the portal role its profile must carry. Students and guardians both take the
-- `parent` role: that is what src/features/students/portal-actions.ts and
-- src/features/parents/actions.ts do, and a portal login with any other role
-- meets a page that refuses it.
create temporary table _accounts as
with everyone as (
  select gen_random_uuid()          as user_id,
         'staff'::text              as kind,
         sf.id                      as owner_id,
         lower(sf.email)            as email,
         sf.first_name || ' ' || coalesce(sf.last_name, '') as full_name,
         sf.phone                   as phone,
         'staff'::text              as portal_role
    from public.staff sf
    join public.schools s on s.id = sf.school_id and s.code = :'code'
  union all
  select gen_random_uuid(), 'guardian', gd.id, lower(gd.email), gd.full_name, gd.phone, 'parent'
    from public.guardians gd
    join public.schools s on s.id = gd.school_id and s.code = :'code'
  union all
  select gen_random_uuid(), 'student', st.id,
         lower(st.admission_no) || '@load25.test', st.first_name || ' ' || coalesce(st.last_name, ''),
         st.guardian_phone, 'parent'
    from public.students st
    join public.schools s on s.id = st.school_id and s.code = :'code'
)
-- Batched, because one statement cannot do this. Every auth.users row fires
-- handle_new_user(), and every profile it makes fires three more triggers; at
-- 24,150 rows in a single transaction the locks those take exhaust
-- max_locks_per_transaction and the whole insert dies with "out of shared
-- memory". 2,000 at a time is comfortably under it and still only a dozen
-- round trips.
select e.*, ((row_number() over (order by e.email)) - 1) / 2000 as batch
  from everyone e;

create index on _accounts (owner_id);
create index on _accounts (batch);

-- One batch of logins: the auth row, then the identity GoTrue needs before it
-- will accept a password for it.
--
-- The auth.users column list is the one a live row carries, read off
-- admin@gmail.com. The empty-string token columns matter — GoTrue compares them,
-- and a NULL there makes a sign-in fail in a way that reads like a wrong
-- password. auth.identities.email is a stored generated column derived from
-- identity_data, so it is not in the list.
create or replace function pg_temp.seed_auth_batch(p_batch integer)
returns bigint
language plpgsql
as $fn$
declare
  v_rows bigint;
begin
  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change,
    email_change_token_current, phone_change, phone_change_token,
    reauthentication_token, is_sso_user, is_anonymous)
  select '00000000-0000-0000-0000-000000000000', a.user_id, 'authenticated', 'authenticated',
         a.email, p.hash, now(),
         '{"provider": "email", "providers": ["email"]}'::jsonb,
         jsonb_build_object('full_name', a.full_name, 'role', a.portal_role, 'email_verified', true),
         now(), now(),
         '', '', '', '', '', '', '', '', false, false
    from _accounts a cross join _pw p
   where a.batch = p_batch;

  get diagnostics v_rows = row_count;

  insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
  select gen_random_uuid(), a.user_id::text, a.user_id,
         jsonb_build_object('sub', a.user_id::text, 'email', a.email,
                            'email_verified', true, 'phone_verified', false),
         'email', now(), now()
    from _accounts a
   where a.batch = p_batch;

  return v_rows;
end
$fn$;

-- handle_new_user() has already made each profile from the metadata above; this
-- binds it to the tenant and gives it the role row the permission checks read.
-- Batched for the same reason, and through the same door.
create or replace function pg_temp.bind_profiles_batch(p_batch integer, p_code text)
returns bigint
language plpgsql
as $fn$
declare
  v_rows bigint;
begin
  update public.profiles pr
     set school_id = s.id,
         role      = a.portal_role,
         role_id   = r.id,
         phone     = a.phone,
         is_active = true
    from _accounts a
    join public.schools s on s.code = p_code
    join public.roles r
      on r.school_id = s.id
     and r.code = case when a.portal_role = 'parent' then 'parent' else 'teacher' end
   where pr.id = a.user_id and a.batch = p_batch;

  get diagnostics v_rows = row_count;
  return v_rows;
end
$fn$;

-- \gexec runs each generated line as its own statement, so each batch is its own
-- transaction and the locks are released between them. A single SELECT over the
-- batches would put them all back into one transaction and fail exactly as
-- before.
select format('select pg_temp.seed_auth_batch(%s) as logins_in_batch_%s', b, b)
  from generate_series(0, (select max(batch) from _accounts)) as b
\gexec

select format('select pg_temp.bind_profiles_batch(%s, %L) as profiles_in_batch_%s', b, :'code', b)
  from generate_series(0, (select max(batch) from _accounts)) as b
\gexec

update public.staff sf
   set profile_id = a.user_id, username = a.email, login_enabled = true
  from _accounts a
 where a.kind = 'staff' and a.owner_id = sf.id;

update public.guardians gd
   set profile_id = a.user_id, username = a.email, login_enabled = true
  from _accounts a
 where a.kind = 'guardian' and a.owner_id = gd.id;

update public.students st
   set profile_id = a.user_id, username = a.email, login_enabled = true, email = a.email
  from _accounts a
 where a.kind = 'student' and a.owner_id = st.id;

-- school_members is NOT written here. trg_profile_membership_sync on `profiles`
-- already makes the membership row when school_id is set above, and writing it
-- again only produces a conflict to swallow.

select count(*) as auth_users_created from _accounts;

-- ---------------------------------------------------------------------------
-- 6. Subjects and the class-subject map
-- ---------------------------------------------------------------------------
--
-- class_subjects is what the marks screens read. Without it every exam column is
-- built with a NULL class_subject_id and four readers silently count nothing —
-- the trap 0349 and its predecessors kept falling into.

\echo ''
\echo '── 6. subjects'

insert into public.subjects (school_id, name, code, subject_type, sort_order)
select s.id, x.name, x.code, 'core', x.ord
  from public.schools s
  cross join (values
    ('English','ENG',1), ('Hindi','HIN',2), ('Mathematics','MAT',3),
    ('Science','SCI',4), ('Social Studies','SST',5), ('Computer Science','CSC',6),
    ('Physical Education','PED',7), ('Art','ART',8)
  ) as x(name, code, ord)
 where s.code = :'code';

-- Every section gets every subject, with a teacher dealt round-robin off the
-- Academics staff so the mapping screen and the timetable have real owners.
with teachers as (
  select sf.id,
         (row_number() over (order by sf.employee_no)) - 1 as idx,
         count(*) over () as n
    from public.staff sf
    join public.schools s on s.id = sf.school_id and s.code = :'code'
   where sf.department = 'Academics'
)
insert into public.class_subjects (
  school_id, academic_session_id, class_id, subject_id, section_id, staff_id,
  max_marks, pass_marks, weekly_periods, sort_order)
select sec.school_id, c.academic_session_id, c.id, sub.id, sec.id, t.id,
       100, 35, 5, sub.sort_order
  from public.sections sec
  join public.classes c on c.id = sec.class_id
  join public.schools s on s.id = sec.school_id and s.code = :'code'
  join public.subjects sub on sub.school_id = s.id
  left join teachers t
    on t.idx = (sub.sort_order + c.sort_order) % nullif((select count(*) from teachers), 0);

-- ---------------------------------------------------------------------------
-- 7. Fees
-- ---------------------------------------------------------------------------
--
-- The school-defaults trigger seeds roles and settings but NOT fee types — the
-- gap the migration seed blocks left behind — so the whole fee spine is built
-- here: a category every student sits in, four heads, a four-instalment schedule,
-- and one structure per class carrying real money.

\echo '── 7. fee spine'

insert into public.student_fee_categories (school_id, academic_session_id, name, code, colour)
select s.id, a.id, x.name, x.code, x.colour
  from public.schools s
  join public.academic_sessions a on a.school_id = s.id
  cross join (values ('Regular','REG','sky'), ('Staff Ward','STF','lime'), ('RTE','RTE','amber')) as x(name, code, colour)
 where s.code = :'code';

-- Everyone sits in Regular. A category is what makes a student billable at all;
-- without it the write-off and ledger screens render empty.
update public.students st
   set fee_category_id = fc.id
  from public.student_fee_categories fc
  join public.schools s on s.id = fc.school_id and s.code = :'code'
 where st.school_id = s.id and fc.code = 'REG';

insert into public.fee_types (school_id, academic_session_id, name, code, label, nature, is_recurring, sort_order, colour)
select s.id, a.id, x.name, x.code, x.name, 'mandatory', true, x.ord, x.colour
  from public.schools s
  join public.academic_sessions a on a.school_id = s.id
  cross join (values
    ('Tuition Fee','TUI',1,'sky'), ('Development Fee','DEV',2,'violet'),
    ('Exam Fee','EXM',3,'amber'),  ('Library Fee','LIB',4,'emerald')
  ) as x(name, code, ord, colour)
 where s.code = :'code';

insert into public.fee_type_classes (school_id, fee_type_id, class_id, academic_session_id)
select ft.school_id, ft.id, c.id, c.academic_session_id
  from public.fee_types ft
  join public.schools s on s.id = ft.school_id and s.code = :'code'
  join public.classes c on c.school_id = s.id;

insert into public.fee_schedules (school_id, academic_session_id, name, description)
select s.id, a.id, 'Quarterly 2026-27', 'Four instalments, April / July / October / January'
  from public.schools s
  join public.academic_sessions a on a.school_id = s.id
 where s.code = :'code';

insert into public.fee_schedule_installments (school_id, schedule_id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date)
select sch.school_id, sch.id, x.seq, x.name, x.due_start, x.due_end, x.p_start, x.p_end
  from public.fee_schedules sch
  join public.schools s on s.id = sch.school_id and s.code = :'code'
  cross join (values
    (1, 'Quarter 1', date '2026-04-01', date '2026-04-15', date '2026-04-01', date '2026-06-30'),
    (2, 'Quarter 2', date '2026-07-01', date '2026-07-15', date '2026-07-01', date '2026-09-30'),
    (3, 'Quarter 3', date '2026-10-01', date '2026-10-15', date '2026-10-01', date '2026-12-31'),
    (4, 'Quarter 4', date '2027-01-01', date '2027-01-15', date '2027-01-01', date '2027-03-31')
  ) as x(seq, name, due_start, due_end, p_start, p_end);

insert into public.fee_schedule_classes (school_id, schedule_id, class_id, academic_session_id)
select sch.school_id, sch.id, c.id, c.academic_session_id
  from public.fee_schedules sch
  join public.schools s on s.id = sch.school_id and s.code = :'code'
  join public.classes c on c.school_id = s.id;

-- One structure per class, priced so the total climbs with the year group.
insert into public.fee_structures (school_id, academic_session_id, class_id, category_id, name)
select c.school_id, c.academic_session_id, c.id, fc.id, c.name || ' — Regular 2026-27'
  from public.classes c
  join public.schools s on s.id = c.school_id and s.code = :'code'
  join public.student_fee_categories fc on fc.school_id = s.id and fc.code = 'REG';

insert into public.fee_structure_items (school_id, structure_id, fee_type_id, amount, schedule_id, sort_order)
select fs.school_id, fs.id, ft.id,
       -- ₹6,000–20,000 tuition by year group, the others a fraction of it.
       round((case ft.code
                when 'TUI' then 6000 + c.sort_order * 900
                when 'DEV' then 1500 + c.sort_order * 120
                when 'EXM' then 800
                else 400 end)::numeric, 2),
       sch.id,
       ft.sort_order
  from public.fee_structures fs
  join public.schools s on s.id = fs.school_id and s.code = :'code'
  join public.classes c on c.id = fs.class_id
  join public.fee_types ft on ft.school_id = s.id
  join public.fee_schedules sch on sch.school_id = s.id;

-- The per-instalment split. A head with no instalment rows is priced but not
-- billable, which is the shape that makes a ledger look mysteriously empty.
insert into public.fee_structure_item_installments (school_id, item_id, installment_id, amount)
select it.school_id, it.id, si.id, round(it.amount / 4.0, 2)
  from public.fee_structure_items it
  join public.schools s on s.id = it.school_id and s.code = :'code'
  join public.fee_schedule_installments si on si.schedule_id = it.schedule_id;

-- ---------------------------------------------------------------------------
-- 8. One exam with marks for every student in every subject
-- ---------------------------------------------------------------------------

\echo '── 8. exam + marks'

insert into public.terms (school_id, academic_session_id, name, code, start_date, end_date, sort_order, weightage)
select s.id, a.id, 'Term 1', 'T1', date '2026-04-01', date '2026-09-30', 1, 50
  from public.schools s join public.academic_sessions a on a.school_id = s.id
 where s.code = :'code';

-- Created as a draft on purpose. guard_exam_marks_locked() refuses every write
-- to a published exam — "Re-open the exam first" — so the marks go in while it
-- is still open and it is published at the foot of this stage, which is the same
-- order a real school works in.
insert into public.exams (school_id, academic_session_id, term_id, name, code, starts_on, ends_on, weightage, status, max_marks)
select s.id, a.id, t.id, 'Half Yearly', 'HY1', date '2026-09-01', date '2026-09-10', 100, 'draft', 100
  from public.schools s
  join public.academic_sessions a on a.school_id = s.id
  join public.terms t on t.school_id = s.id and t.code = 'T1'
 where s.code = :'code';

-- students × subjects. class_subject_id is set, not left NULL: it is the join
-- every marks reader uses, and a NULL there is how a full mark sheet reads as
-- zero everywhere.
insert into public.exam_marks (
  school_id, exam_id, student_id, class_subject_id, class_id, section_id,
  max_marks, pass_marks, marks_obtained, is_absent, source)
select st.school_id, e.id, st.id, cs.id, st.class_id, st.section_id,
       100, 35,
       -- A spread with a real tail, so pass/fail, ranks and graphs all have
       -- something to separate.
       least(100, greatest(0, 35 + ((hashtext(st.id::text || cs.id::text) % 66))))::numeric,
       false, 'manual'
  from public.students st
  join public.schools s on s.id = st.school_id and s.code = :'code'
  join public.exams e on e.school_id = s.id and e.code = 'HY1'
  join public.class_subjects cs
    on cs.school_id = s.id and cs.class_id = st.class_id and cs.section_id = st.section_id;

-- Now that the marks are in, the exam becomes what the result screens read.
update public.exams e
   set status = 'published', published_on = date '2026-09-15'
  from public.schools s
 where s.id = e.school_id and s.code = :'code' and e.code = 'HY1';

-- ---------------------------------------------------------------------------
-- 9. Attendance — the volume the partitioning in 0421 was built for
-- ---------------------------------------------------------------------------
--
-- Mondays to Saturdays between att_from and att_to, one row per student per day.
-- At the defaults that is ~8,000 × ~145 days ≈ 1.16 million rows. Inserted month
-- by month rather than in one statement: each month lands in its own partition,
-- the transaction stays a sane size, and a failure half way names the month it
-- failed on instead of rolling back an hour of work.

\echo '── 9. attendance (the big one)'

create or replace function pg_temp.seed_attendance_month(p_code text, p_from date, p_to date)
returns bigint
language plpgsql
as $fn$
declare
  v_rows bigint;
begin
  insert into public.attendance (school_id, academic_session_id, student_id, class_name, section, date, status, source)
  select st.school_id, st.academic_session_id, st.id, st.class_name, st.section, d.day,
         -- ~92% present, with absences and lates clustered by a stable hash of
         -- (student, day), so the same child is unreliable all year the way a
         -- real register reads — rather than noise that averages out per child
         -- and leaves every absence report identical.
         case ((hashtext(st.id::text || d.day::text) % 100) + 100) % 100
           when 0 then 'late' when 1 then 'late' when 2 then 'late'
           when 3 then 'leave'
           else case when ((hashtext(st.id::text || d.day::text) % 100) + 100) % 100 < 12
                     then 'absent' else 'present' end
         end,
         'manual'
    from public.students st
    join public.schools s on s.id = st.school_id and s.code = p_code
    cross join lateral (
      select g::date as day
        from generate_series(p_from, p_to, interval '1 day') as g
       where extract(isodow from g) <= 6      -- Monday to Saturday
    ) d;

  get diagnostics v_rows = row_count;
  return v_rows;
end
$fn$;

-- One statement per month, for two reasons. Each month is a single partition, so
-- the insert goes straight in rather than routing across twelve. And every row
-- fires trg_attendance_scope_ids — a million of those in one transaction hits the
-- same max_locks_per_transaction wall the logins did.
select format(
         'select pg_temp.seed_attendance_month(%L, %L, %L) as rows_in_%s',
         :'code',
         greatest(m, date :'att_from'),
         least((m + interval '1 month' - interval '1 day')::date,
               case when :'att_to' = 'today' then current_date else date :'att_to' end),
         to_char(m, 'YYYY_MM'))
  from generate_series(
         date_trunc('month', date :'att_from')::date,
         date_trunc('month', case when :'att_to' = 'today' then current_date else date :'att_to' end)::date,
         interval '1 month') as m
\gexec

\echo ''
\echo '════════ done ════════'

select
  (select count(*) from public.students   st join public.schools s on s.id=st.school_id where s.code=:'code') as students,
  (select count(*) from public.guardians  gd join public.schools s on s.id=gd.school_id where s.code=:'code') as guardians,
  (select count(*) from public.staff      sf join public.schools s on s.id=sf.school_id where s.code=:'code') as staff,
  (select count(*) from auth.users where email like '%@load25.test')                                          as logins,
  (select count(*) from public.attendance a join public.schools s on s.id=a.school_id where s.code=:'code')   as attendance,
  (select count(*) from public.exam_marks m join public.schools s on s.id=m.school_id where s.code=:'code')   as exam_marks,
  pg_size_pretty(pg_database_size(current_database()))                                                        as db_size;
