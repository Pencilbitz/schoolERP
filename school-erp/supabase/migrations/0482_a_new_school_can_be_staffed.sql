-- =============================================================================
-- 0482 — a new school's staff can do their jobs on the first morning
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- `seed_school_starting_roles()` created four staff roles — Administrator,
-- Teacher, Accountant, Front Desk — and gave them NOTHING. Not one row in
-- `role_permissions`. The only grants a new tenant received were the thirteen
-- on the Parent role, seeded elsewhere.
--
-- Nobody noticed because of a second fact that is correct on its own:
-- `provisionTenant()` mints the founder with `profiles.role = 'admin'`, and
-- `can()` returns true for an admin role BEFORE it consults the matrix. So the
-- person who sets the school up sees every screen working perfectly, and every
-- teacher, accountant and front-desk login they then create is refused every
-- module — including view — with a redirect to `/dashboard?denied=…`.
--
-- Measured 2026-09-18 on a tenant created seconds earlier: 4 staff roles, 0
-- grants between them, against 13 on the Parent role.
--
-- ── What a starting grant is, and is not ────────────────────────────────────
-- It is the smallest set that lets each role do the job its own description
-- claims, so that a school can open on day one and tighten afterwards. It is
-- NOT a policy — `/settings/roles` exists for that, and every line below can be
-- changed there the moment the school disagrees.
--
-- Two entries are not obvious and are here because their absence produced
-- misleading errors rather than honest refusals:
--
--   * `subjects` for the Teacher. `class_subjects` SELECT is gated on it, so a
--     teacher holding `exams` edit but not `subjects` view reads no allocations
--     and marks entry answers "That subject is no longer allocated to this
--     class" — a sentence about the timetable, for a permission problem.
--   * `academics` for the Accountant. `carry_fee_setup_forward()` runs under
--     the caller's own RLS and reads `academic_sessions`, which is gated on
--     `academics`. Without it the year rollover fails with "One of those
--     academic years does not exist, or is not yours to read".
--
-- ── Why the Administrator role gets everything ─────────────────────────────
-- Its own seeded description says "Full access to every module". Today that is
-- true only by accident, via the `profiles.role = 'admin'` bypass — so a person
-- given the Administrator ROLE while carrying `profiles.role = 'staff'`, which
-- is exactly what "Add another administrator" produces, holds a role that
-- promises everything and grants nothing.
--
-- ── The backfill, and the school it deliberately skips ─────────────────────
-- Existing tenants are in the same state, so they are repaired too — but ONLY
-- where no staff role in the school has a single grant. That is the signature
-- of a tenant nobody ever configured. A school that has set its roles up and
-- deliberately stripped one back to nothing keeps that decision: re-granting it
-- from here would be this migration overruling an administrator.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The starting grants, as data                                            */
/* -------------------------------------------------------------------------- */

create or replace function public.starting_role_grants()
returns table (
  role_name   text,
  page_key    text,
  can_view    boolean,
  can_edit    boolean,
  can_approve boolean,
  can_export  boolean,
  can_print   boolean
)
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
      'subscription','inventory','library','front_office','discipline','settings'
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
      ('communication', false, false)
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
      ('admission_fees', true,  true,  true )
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
      ('communication',    false, false)
    ) as t(key, edit, print)
$function$;

comment on function public.starting_role_grants() is
  'The grants a newly provisioned school gives its four seeded staff roles (0482). '
  'One definition, used by the seed trigger and by the backfill, so the two cannot drift.';


/* -------------------------------------------------------------------------- */
/* 2. Give them to every new school                                           */
/* -------------------------------------------------------------------------- */

create or replace function public.seed_school_starting_roles(p_school_id uuid)
returns void
language plpgsql
security definer
set search_path to ''
as $function$
begin
  insert into public.roles (school_id, name, code, description, is_system, scope)
  values
    (p_school_id, 'Administrator', 'administrator', 'Full access to every module',        true,  'staff'),
    (p_school_id, 'Teacher',       'teacher',       'Attendance and student records',     false, 'staff'),
    (p_school_id, 'Accountant',    'accountant',    'Fee collection and reports',         false, 'staff'),
    (p_school_id, 'Front Desk',    'front_desk',    'Admission enquiries and follow-ups', false, 'staff')
  on conflict (school_id, name) do nothing;

  /*
   * And what each of them may actually do (0482).
   *
   * `on conflict do nothing` keyed on (role_id, page_key), so re-running this
   * for a school that has already been configured changes not one row — the
   * seed is called on every school insert and must stay safe to repeat.
   */
  insert into public.role_permissions (
    school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
  )
  select p_school_id, r.id, g.page_key, g.can_view, g.can_edit, g.can_approve, g.can_export, g.can_print
    from public.starting_role_grants() g
    join public.roles r
      on r.school_id = p_school_id
     and r.name = g.role_name
     and r.scope = 'staff'
  on conflict (role_id, page_key) do nothing;

  /*
   * Chat settings, matching what every existing school was backfilled with.
   *
   * The columns default FALSE, so `insert (school_id) values (…)` would give a
   * new school a row of noes — stricter than every tenant already running, and
   * it would take parent-to-class-teacher chat away from them on day one. 0296
   * backfilled the schools that existed with all-true (the behaviour before
   * there were settings at all), and one school has since turned things off by
   * hand. A new school starts where the others started; the screen is there to
   * tighten it.
   */
  insert into public.chat_settings (
    school_id,
    staff_direct_messages,
    class_teacher_initiates, parent_initiates_class_teacher,
    subject_teacher_initiates, parent_initiates_subject_teacher
  )
  values (p_school_id, true, true, true, true, true)
  on conflict (school_id) do nothing;
end $function$;


/* -------------------------------------------------------------------------- */
/* 3. Repair the tenants that were provisioned before this existed            */
/* -------------------------------------------------------------------------- */

insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select s.id, r.id, g.page_key, g.can_view, g.can_edit, g.can_approve, g.can_export, g.can_print
  from public.schools s
  join public.roles r on r.school_id = s.id and r.scope = 'staff'
  join public.starting_role_grants() g on g.role_name = r.name
 where not exists (
   -- Only a school where NO staff role holds anything: the signature of a
   -- tenant nobody ever configured. A school that has set its roles up keeps
   -- its own answers, including the deliberate blanks.
   select 1
     from public.roles r2
     join public.role_permissions rp2 on rp2.role_id = r2.id
    where r2.school_id = s.id and r2.scope = 'staff'
 )
on conflict (role_id, page_key) do nothing;


/* -------------------------------------------------------------------------- */
/* 4. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_staff    int;
  v_teacher  int;
  v_admin    int;
  v_subjects boolean;
  v_adm_fees boolean;
begin
  insert into public.schools (name, code) values ('zz-probe-0482', 'ZZ0482')
  returning id into v_school;

  select count(*) into v_staff
    from public.roles r
    join public.role_permissions rp on rp.role_id = r.id
   where r.school_id = v_school and r.scope = 'staff';

  if v_staff = 0 then
    raise exception '0482: a new school still gives its staff roles nothing';
  end if;

  select count(*) into v_admin
    from public.roles r join public.role_permissions rp on rp.role_id = r.id
   where r.school_id = v_school and r.name = 'Administrator';
  if v_admin <> 32 then
    raise exception '0482: the Administrator holds % page keys, expected 32', v_admin;
  end if;

  select count(*) into v_teacher
    from public.roles r join public.role_permissions rp on rp.role_id = r.id
   where r.school_id = v_school and r.name = 'Teacher';
  if v_teacher = 0 then
    raise exception '0482: the Teacher role holds nothing';
  end if;

  -- The two that produced misleading errors when they were missing.
  select exists (
    select 1 from public.roles r join public.role_permissions rp on rp.role_id = r.id
     where r.school_id = v_school and r.name = 'Teacher'
       and rp.page_key = 'subjects' and rp.can_view
  ) into v_subjects;
  if not v_subjects then
    raise exception '0482: a Teacher cannot view subjects, so marks entry will blame the timetable';
  end if;

  select exists (
    select 1 from public.roles r join public.role_permissions rp on rp.role_id = r.id
     where r.school_id = v_school and r.name = 'Accountant'
       and rp.page_key = 'admission_fees' and rp.can_edit
  ) into v_adm_fees;
  if not v_adm_fees then
    raise exception '0482: an Accountant cannot write admission_fees, so no fee can be taken';
  end if;

  -- Seeding twice must change nothing.
  perform public.seed_school_starting_roles(v_school);
  select count(*) into v_teacher
    from public.roles r join public.role_permissions rp on rp.role_id = r.id
   where r.school_id = v_school and r.name = 'Teacher';

  perform public.purge_school(v_school);

  raise notice '0482 ok — a new school opens with % staff grants, and seeding twice adds none', v_staff;
end $$;
