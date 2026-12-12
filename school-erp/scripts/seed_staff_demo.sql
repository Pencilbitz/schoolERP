-- =============================================================================
-- Staff for school "Demo" (code DEMO, 823f00d4-8f79-40c7-bcf2-837285bd0b6e).
--
-- This tenant was created by hand after the seed migrations ran, so it has none
-- of the per-school defaults the demo tenant got: no departments, no
-- designations, and an empty establishment. Its two logins — admin@gmail.com
-- and demo@gmail.com — could sign in and administer a school with nobody on it.
--
-- What this writes:
--   * four departments and the designations under them;
--   * twelve staff, sized for a school that runs only LKG and UKG;
--   * the two existing logins BOUND to their staff row via profile_id, which is
--     what iam.current_staff_id() reads — see src/features/staff/provision.ts.
--
-- The school id is spelled out rather than bound to a variable: this runs
-- through `supabase db query`, which is the API and not psql, so \set is a
-- syntax error there.
--
-- Idempotent: every insert is guarded, so re-running adds nothing. Dummy rows
-- carry details->>'seed' = 'staff-demo' and can be removed with
--   delete from public.staff where details->>'seed' = 'staff-demo';
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* Departments and designations — the two fields the staff list calls a "gap"  */
/* -------------------------------------------------------------------------- */

insert into public.departments (school_id, name)
select '823f00d4-8f79-40c7-bcf2-837285bd0b6e', d.name
  from (values ('Academics'), ('Administration'), ('Accounts'), ('Support')) as d(name)
 where not exists (
   select 1 from public.departments x where x.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and x.name = d.name);

insert into public.designations (school_id, department_id, name)
select '823f00d4-8f79-40c7-bcf2-837285bd0b6e', dep.id, t.name
  from (values
    ('Academics',      'Principal'),
    ('Academics',      'Coordinator'),
    ('Academics',      'Teacher'),
    ('Academics',      'Assistant Teacher'),
    ('Administration', 'Office Manager'),
    ('Administration', 'Receptionist'),
    ('Accounts',       'Accountant'),
    ('Support',        'Attendant')
  ) as t(dept, name)
  join public.departments dep
    on dep.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and dep.name = t.dept
 where not exists (
   select 1 from public.designations x
    where x.department_id = dep.id and x.name = t.name);

/* -------------------------------------------------------------------------- */
/* The establishment                                                          */
/* -------------------------------------------------------------------------- */

-- Employee numbers are typed by hand in this app — there is no series to draw
-- from — so they are spelled out here and the unique index (school_id,
-- employee_no) is what makes re-running safe.
insert into public.staff (
  school_id, employee_no, first_name, last_name, gender, dob, email, phone,
  department_id, designation_id, department, designation,
  date_of_joining, status, login_enabled, details
)
select
  '823f00d4-8f79-40c7-bcf2-837285bd0b6e', t.emp, t.first, t.last, t.gender, t.dob::date,
  t.email, t.phone,
  dep.id, des.id, t.dept, t.desig,
  t.joined::date, 'active', false,
  jsonb_build_object('seed', 'staff-demo')
  from (values
    ('EMP0003','Kavita','Deshpande','F','1979-04-12','kavita.deshpande@demo.school','+91 98450 10003','Academics','Principal','2019-06-01'),
    ('EMP0004','Meena', 'Raghavan', 'F','1986-09-03','meena.raghavan@demo.school', '+91 98450 10004','Academics','Coordinator','2020-06-01'),
    ('EMP0005','Shalini','Bhat',    'F','1990-01-22','shalini.bhat@demo.school',   '+91 98450 10005','Academics','Teacher','2021-06-01'),
    ('EMP0006','Rekha', 'Pillai',   'F','1992-07-15','rekha.pillai@demo.school',   '+91 98450 10006','Academics','Teacher','2021-06-01'),
    ('EMP0007','Farida','Qureshi',  'F','1988-11-30','farida.qureshi@demo.school', '+91 98450 10007','Academics','Teacher','2022-06-01'),
    ('EMP0008','Deepa', 'Shetty',   'F','1995-03-08','deepa.shetty@demo.school',   '+91 98450 10008','Academics','Assistant Teacher','2023-06-01'),
    ('EMP0009','Sunita','Kamble',   'F','1996-05-19','sunita.kamble@demo.school',  '+91 98450 10009','Academics','Assistant Teacher','2024-06-01'),
    ('EMP0010','Girish','Hegde',    'M','1983-02-27','girish.hegde@demo.school',   '+91 98450 10010','Administration','Office Manager','2020-01-06'),
    ('EMP0011','Pooja', 'Sawant',   'F','1994-08-14','pooja.sawant@demo.school',   '+91 98450 10011','Administration','Receptionist','2023-01-09'),
    ('EMP0012','Mahesh','Gowda',    'M','1985-12-05','mahesh.gowda@demo.school',   '+91 98450 10012','Accounts','Accountant','2021-04-01'),
    ('EMP0013','Lakshmi','Naik',    'F','1981-06-21','lakshmi.naik@demo.school',   '+91 98450 10013','Support','Attendant','2022-06-01'),
    ('EMP0014','Ramesh','Yadav',    'M','1977-10-09','ramesh.yadav@demo.school',   '+91 98450 10014','Support','Attendant','2019-06-01')
  ) as t(emp, first, last, gender, dob, email, phone, dept, desig, joined)
  join public.departments dep
    on dep.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and dep.name = t.dept
  join public.designations des
    on des.department_id = dep.id and des.name = t.desig
 where not exists (
   select 1 from public.staff s
    where s.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and s.employee_no = t.emp);

/* -------------------------------------------------------------------------- */
/* The two logins that had no staff record — the reported bug, backfilled      */
/* -------------------------------------------------------------------------- */

insert into public.staff (
  school_id, employee_no, first_name, last_name, email,
  department_id, designation_id, department, designation, role_id,
  date_of_joining, status, login_enabled, profile_id
)
select
  '823f00d4-8f79-40c7-bcf2-837285bd0b6e', t.emp, t.first, t.last, p.email,
  dep.id, des.id, t.dept, t.desig, p.role_id,
  t.joined::date, 'active', true, p.id
  from (values
    ('EMP0001','admin@gmail.com','Administrator','',      'Administration','Office Manager','2019-06-01'),
    ('EMP0002','demo@gmail.com', 'Demo',         'User',  'Administration','Receptionist',  '2019-06-01')
  ) as t(emp, login, first, last, dept, desig, joined)
  join public.profiles p
    on p.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and lower(p.email) = t.login
  join public.departments dep
    on dep.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and dep.name = t.dept
  join public.designations des
    on des.department_id = dep.id and des.name = t.desig
 where not exists (select 1 from public.staff s where s.profile_id = p.id)
   and not exists (
     select 1 from public.staff s
      where s.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and s.employee_no = t.emp);

/* -------------------------------------------------------------------------- */
/* Reporting line — everyone under the Principal, who reports to nobody        */
/* -------------------------------------------------------------------------- */

update public.staff s
   set reporting_head_id = head.id
  from public.staff head
 where s.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e'
   and head.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e'
   and head.employee_no = 'EMP0003'
   and s.id <> head.id
   and s.reporting_head_id is null;
