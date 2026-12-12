-- =============================================================================
-- 0565 — EXAMINATIONS CAN SEE THE CLASS IT EXAMINES.
--
-- A role granted `exams` and nothing else could open Mark Entry and read
-- NOTHING. Measured on DEMO as a real subject teacher holding four allocations
-- and a class-teacher seat:
--
--     classes 0 · sections 0 · subjects 0 · class_subjects 0 · students 0
--     exams 7 · exam_subject_maps 251 · exam_activities 420
--
-- The assessment and its columns came back; the class it examines, the subject
-- it is of, and the children who sat it did not. Every picker was empty and the
-- screen concluded the teacher was mapped to nothing — see 0564, which fixed
-- the diagnosis and left the cause standing.
--
-- The cause is that the examination module reads six tables belonging to three
-- other modules:
--
--     classes, sections     → `academics`
--     subjects, class_subjects, class_subject_teachers → `subjects`
--     students, student_subjects → `students`
--     staff                 → `staff`
--
-- So "let a teacher key marks" was really "grant them four modules", which no
-- school would guess and which hands a subject teacher the whole student
-- register to get at one roll.
--
-- ── What this does ────────────────────────────────────────────────────────
-- One extra SELECT policy per table, admitting a caller who may open
-- Examinations. PERMISSIVE policies are OR-ed, so nothing anybody can read
-- today becomes unreadable — this only adds a door, and `apply_tenant_rls` will
-- not drop it, because that helper only ever drops `<table>_select/_insert/
-- _update/_delete` (the same reasoning as 0560).
--
-- ── Why the roll is narrowed and the structure is not ─────────────────────
-- A class's NAME, a section's name and a subject's name are not personal data,
-- and a person keying marks has to print all three at the top of the grid. They
-- are admitted school-wide.
--
-- A child is different. `students` carries addresses, guardians and a `details`
-- jsonb a school may have put anything in, and a Grade 2 Hindi teacher has no
-- business reading Grade 9's register to key Grade 2's marks. So the roll is
-- admitted only for the classes and sections the caller may actually key —
-- exactly the set 0563's `exam_may_key` enforces, resolved here through 0564's
-- `exam_my_scope()`. An exam-cell member (`exams:approve`) keys every class and
-- so reads every roll, which is the same widening they already had.
--
-- This is deliberately NARROWER than `students:view`. A school that wants a
-- teacher to browse the register still grants that; this is the minimum the
-- exam screens need to function.
--
-- ── Why two helper functions come with it ─────────────────────────────────
-- `staff` answers to the `staff` page key, so a teacher could not read their
-- OWN staff row — which is what `sections.class_teacher_id` is compared against
-- and what decides whose signature a batch waits on. Widening `staff` for the
-- exam grant would hand out an employee directory to get at one id. Two
-- definer functions answer the two questions the module actually asks: "what is
-- my staff id" and "who are the class teachers of these sections". Neither can
-- be asked about anything else.
-- =============================================================================

begin;

/* -------------------------------------------------------------------------- */
/* 1. The two questions the module asks about staff                           */
/* -------------------------------------------------------------------------- */

/** The caller's own `staff.id`, or null for a login with no employee record. */
create or replace function public.exam_my_staff_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select s.id
    from public.staff s
   where s.profile_id = (select auth.uid())
     and s.school_id = (select public.current_school_id())
$$;

revoke all on function public.exam_my_staff_id() from public, anon;
grant execute on function public.exam_my_staff_id() to authenticated;

/**
 * Who holds these sections — names only, for the queue's "waiting on" line.
 *
 * Gated on the caller being able to open Examinations at all, and returning
 * nothing else about the person: this is a label on a row somebody is chasing,
 * not a staff record.
 */
create or replace function public.exam_section_signers(p_section_ids uuid[])
returns table (section_id uuid, staff_id uuid, full_name text)
language sql stable security definer set search_path = '' as $$
  select sec.id,
         st.id,
         btrim(coalesce(st.first_name, '') || ' ' || coalesce(st.last_name, ''))
    from public.sections sec
    join public.staff st
      on st.id in (sec.class_teacher_id, sec.assistant_class_teacher_id)
   where sec.id = any(coalesce(p_section_ids, '{}'))
     and sec.school_id = (select public.current_school_id())
     and public.can_do('exams', 'view')
$$;

revoke all on function public.exam_section_signers(uuid[]) from public, anon;
grant execute on function public.exam_section_signers(uuid[]) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The classes and sections whose roll the caller may see                  */
/* -------------------------------------------------------------------------- */

/**
 * Deliberately built from `exam_my_scope()` rather than restating the joins:
 * the set a teacher may READ a roll for and the set they may KEY marks for are
 * the same set, and two spellings of it would drift on the day somebody adds a
 * third way of being a class's teacher.
 */
create or replace function public.exam_scoped_classes()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct s.class_id), '{}')
    from public.exam_my_scope() s
$$;

create or replace function public.exam_scoped_sections()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct s.section_id) filter (where s.section_id is not null), '{}')
    from public.exam_my_scope() s
$$;

revoke all on function public.exam_scoped_classes() from public, anon;
revoke all on function public.exam_scoped_sections() from public, anon;
grant execute on function public.exam_scoped_classes() to authenticated;
grant execute on function public.exam_scoped_sections() to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The structure — school-wide, because a name is not personal data        */
/* -------------------------------------------------------------------------- */

do $$
declare
  t text;
begin
  foreach t in array array[
    'classes', 'sections', 'subjects', 'class_subjects', 'class_subject_teachers'
  ] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_exams', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (school_id = (select public.current_school_id())
                and (
                  (not (select iam.rls_enabled())
                   and (select public.can_access(''exams'', false)))
                  or ((select iam.rls_enabled())
                      and (select iam.can(''academics.exams'', ''view'')))))',
      t || '_select_exams', t);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 4. The roll — only for the classes this person may key                     */
/* -------------------------------------------------------------------------- */

do $$
declare
  t text;
begin
  foreach t in array array['students', 'student_subjects'] loop
    execute format('drop policy if exists %I on public.%I', t || '_select_exams', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (school_id = (select public.current_school_id())
                and (
                  (not (select iam.rls_enabled())
                   and (select public.can_access(''exams'', false)))
                  or ((select iam.rls_enabled())
                      and (select iam.can(''academics.exams'', ''view''))))
                and (
                  (select public.exam_keys_whole_school())
                  or class_id = any((select public.exam_scoped_classes())::uuid[])
                  or section_id = any((select public.exam_scoped_sections())::uuid[])))',
      t || '_select_exams', t);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* 5. Prove it, rather than assume it                                         */
/*                                                                            */
/* A probe school, a probe teacher, and the seven reads performed as that      */
/* teacher — holding `exams` and nothing else, which is the configuration that */
/* read zero rows from all of them.                                           */
/* -------------------------------------------------------------------------- */

do $verify$
declare
  v_school  uuid;
  v_session uuid;
  v_mine    uuid;
  v_theirs  uuid;
  v_section uuid;
  v_subject uuid;
  v_staff   uuid;
  v_profile uuid;
  v_role    uuid;
  v_seen    int;
begin
  insert into public.schools (name, code) values ('ZZ 0565 probe', 'ZZ0565')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
    values (v_school, '2026-27', '2026-04-01', '2027-03-31') returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Mine') returning id into v_mine;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Theirs') returning id into v_theirs;
  insert into public.sections (school_id, class_id, name)
    values (v_school, v_mine, 'A') returning id into v_section;
  insert into public.subjects (school_id, name, code)
    values (v_school, 'Probe Subject', 'PRB') returning id into v_subject;

  /*
    A real auth account, because `profiles.id` references it. The profile then
    already exists by the next line: `on_auth_user_created` (0001) mirrors every
    new auth user into `public.profiles`, so this is an UPDATE.
  */
  insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
                          email_confirmed_at, created_at, updated_at)
  values (gen_random_uuid(), '00000000-0000-0000-0000-000000000000', 'authenticated',
          'authenticated', 'zz0565@probe.local', '', now(), now(), now())
  returning id into v_profile;

  update public.profiles
     set school_id = v_school, full_name = 'Probe Teacher', role = 'staff', is_active = true
   where id = v_profile;
  insert into public.staff (school_id, first_name, last_name, profile_id)
    values (v_school, 'Probe', 'Teacher', v_profile) returning id into v_staff;

  insert into public.class_subjects
    (school_id, academic_session_id, class_id, subject_id, section_id, staff_id)
    values (v_school, v_session, v_mine, v_subject, v_section, v_staff);

  -- A child in the class she teaches, and one in a class she does not.
  insert into public.students (school_id, academic_session_id, class_id, section_id,
                               admission_no, first_name, status)
    values (v_school, v_session, v_mine, v_section, 'ZZ0565-1', 'Hers', 'active');
  insert into public.students (school_id, academic_session_id, class_id,
                               admission_no, first_name, status)
    values (v_school, v_session, v_theirs, 'ZZ0565-2', 'Not hers', 'active');

  -- Examinations, and nothing else.
  insert into public.roles (school_id, name, scope)
    values (v_school, 'Probe Teacher Role', 'staff') returning id into v_role;
  insert into public.role_permissions (school_id, role_id, page_key, can_view, can_edit)
    values (v_school, v_role, 'exams', true, true);
  update public.profiles set role_id = v_role where id = v_profile;
  -- `update profiles set school_id` already minted the membership (0195), so
  -- this asserts its shape rather than creating a second one.
  insert into public.school_members (user_id, school_id, coarse_role, is_active)
    values (v_profile, v_school, 'staff', true)
  on conflict (user_id, school_id) do update
    set coarse_role = 'staff', is_active = true;

  /*
    ── Both halves, or the checks below prove nothing ─────────────────────────
    The claims alone are not enough: this block runs as the migration's own
    superuser, and a superuser BYPASSES row-level security outright. The first
    draft of this verification set only the claims, read both children, and
    would have passed whatever the policies said. `role` has to move too.
  */
  perform set_config('request.jwt.claims',
    json_build_object('sub', v_profile, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  -- current_school_id() has to resolve, or every check below passes vacuously.
  if (select public.current_school_id()) is distinct from v_school then
    raise exception '0565: the probe session did not land in the probe school';
  end if;

  select count(*) into v_seen from public.classes where school_id = v_school;
  if v_seen <> 2 then raise exception '0565: classes still unreadable (% seen)', v_seen; end if;

  select count(*) into v_seen from public.sections where school_id = v_school;
  if v_seen <> 1 then raise exception '0565: sections still unreadable (% seen)', v_seen; end if;

  select count(*) into v_seen from public.subjects where school_id = v_school;
  if v_seen <> 1 then raise exception '0565: subjects still unreadable (% seen)', v_seen; end if;

  select count(*) into v_seen from public.class_subjects where school_id = v_school;
  if v_seen <> 1 then raise exception '0565: allocations still unreadable (% seen)', v_seen; end if;

  -- The roll: HER class only. Both would be a widening; neither is the bug.
  select count(*) into v_seen from public.students where school_id = v_school;
  if v_seen <> 1 then
    raise exception '0565: the roll reads % children, expected only her own class', v_seen;
  end if;
  if not exists (select 1 from public.students
                  where school_id = v_school and class_id = v_mine) then
    raise exception '0565: she cannot read the roll of the class she teaches';
  end if;

  -- Her own staff id, which `staff` itself still refuses her.
  if (select public.exam_my_staff_id()) is distinct from v_staff then
    raise exception '0565: a teacher cannot resolve their own staff id';
  end if;
  if exists (select 1 from public.staff where school_id = v_school) then
    raise exception '0565: the employee directory was widened, which it must not be';
  end if;

  perform set_config('role', 'none', true);
  perform set_config('request.jwt.claims', null, true);
  perform public.purge_school(v_school);
  delete from auth.users where id = v_profile;

  raise notice
    '0565: Examinations reads the class it examines, and only the roll it keys.';
end
$verify$;

commit;
