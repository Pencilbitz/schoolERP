-- =============================================================================
-- 0133 — THE PARENT, AS SOMEBODY THE SYSTEM KNOWS.
--
-- ── What existed, and what it could not say ────────────────────────────────
-- 0093/0095 gave a family a way in: `activateStudentAccounts` mints one auth
-- user per STUDENT, stamps `students.profile_id`, and the portal at /my reads
-- that single row back. It works, and it answers exactly one question — "which
-- child is this login". A parent with three children at the school gets three
-- usernames, three passwords, and three separate sign-ins to check three
-- attendance registers. The school's own contact list disagrees with that
-- shape: it holds ONE mobile number for that family, dials it once, and calls
-- the person who answers the parent.
--
-- So this migration gives the parent a record of their own.
--
--   * `guardians`  — one row per adult, keyed on the phone number the school
--     already has. That is the identifier the office uses, so it is the
--     identifier the login uses.
--   * `guardian_students` — the link. Many children per parent, and many
--     parents per child: a mother and a father sign in separately, see the same
--     two children, and neither holds the other's password.
--
-- ── Why the parent gets a ROLE ─────────────────────────────────────────────
-- Every previous file that touched this area opens with the same sentence: "a
-- parent's `profiles.role_id` is null by design, so `can_access()` can only
-- ever answer false for them". That was true, and it is the reason each portal
-- feature had to carve its own hole in RLS — one `self_select_expr` at a time,
-- with no way for a school to say "this school does not show fees to parents".
--
-- It stops being true here. A parent login now holds a role like everybody
-- else, in the same `roles` table, with the same `role_permissions` matrix and
-- the same `can_access()` gate. What differs is the vocabulary: a parent role's
-- page keys are the PORTAL's pages (`parent_attendance`, `parent_fees`, …), not
-- the staff dashboard's, and `roles.scope` says which vocabulary a role speaks
-- so the two never appear on one screen.
--
-- Those keys deliberately have no `iam.resources` node. The IAM model
-- (0017-0032) describes the staff application; inventing eleven resource nodes
-- for the portal would put them in G5's contract matrix, where they have
-- nothing to be compared against. `can_access()` reads `role_permissions`
-- directly and answers correctly for a key it has never heard of, which is all
-- the portal needs — and the self-read clauses below are OR'd in AHEAD of both
-- engines, so they survive the IAM cutover untouched.
--
-- ── The shape of every permission clause below ─────────────────────────────
--     (student is mine) and (my role may see this page)
-- Both halves, always. The first is the boundary that matters — no parent ever
-- reads another family's row, whatever their role says. The second is the
-- school's choice about how much of their own child a parent may see, and it is
-- enforced here rather than by a hidden link in the sidebar, because a JWT can
-- be pointed at PostgREST directly and a hidden link cannot stop it.
--
-- ── Backfill, and why it grants rather than withholds ──────────────────────
-- Existing parent/student logins have `role_id` null. If the clauses below
-- required a role and those logins had none, this migration would silently take
-- the portal away from every family already using it. So the backfill gives
-- every one of them the seeded Parent role, whose defaults are what the portal
-- shows today plus the pages this file adds. Nobody loses anything on deploy;
-- a school that wants to narrow it now has a screen to do it on.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The parent, and the link to their children                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.guardians (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  full_name     text not null check (length(btrim(full_name)) > 0),

  /**
   * The identifier, not merely a contact detail.
   *
   * A school has one number per family and dials it; this is that number, which
   * is why it is unique per tenant and why the username is derived from it. Two
   * children of one parent therefore CANNOT produce two guardian rows — the
   * unique constraint is what makes "bulk create logins from phone numbers"
   * group siblings instead of duplicating parents.
   */
  phone         text not null check (length(btrim(phone)) > 0),
  email         text,
  relation      text not null default 'guardian'
                  check (relation in ('father', 'mother', 'guardian')),

  -- The login. Null until an administrator activates one, exactly as
  -- `staff.username` / `students.username` are.
  username      text,
  profile_id    uuid references public.profiles(id) on delete set null,
  login_enabled boolean not null default false,

  /**
   * When credentials last went out, and by which channel.
   *
   * Not decoration: "did this family ever receive their password" is the first
   * question the office is asked, and `message_log` answers it only for schools
   * that kept every row. A timestamp on the parent is the answer at a glance,
   * and it is what the resend screen sorts by.
   */
  credentials_sent_at timestamptz,

  is_active     boolean not null default true,
  notes         text,

  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (school_id, phone)
);

-- Partial, because "no username yet" is the normal state and NULLs must not
-- collide with each other.
create unique index if not exists idx_guardians_username
  on public.guardians (school_id, username) where username is not null;

create unique index if not exists idx_guardians_profile
  on public.guardians (profile_id) where profile_id is not null;

create index if not exists idx_guardians_school on public.guardians (school_id);

comment on table public.guardians is
  'One row per parent/guardian who may hold a portal login. Keyed on the mobile '
  'number the school already dials, so a family with three children is one row '
  'and one password rather than three.';

drop trigger if exists trg_guardians_touch on public.guardians;
create trigger trg_guardians_touch before update on public.guardians
  for each row execute function public.touch_updated_at();


create table if not exists public.guardian_students (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  guardian_id uuid not null references public.guardians(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,

  relation    text not null default 'guardian'
                check (relation in ('father', 'mother', 'guardian')),

  /**
   * Which adult the school writes to first about this child.
   *
   * Both parents may hold a login and both see everything; `is_primary` decides
   * whose number a single-recipient message goes to, and it is per LINK rather
   * than per guardian because the answer can differ between two children of the
   * same household.
   */
  is_primary  boolean not null default false,

  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),

  unique (guardian_id, student_id)
);

create index if not exists idx_guardian_students_student
  on public.guardian_students (student_id);
create index if not exists idx_guardian_students_guardian
  on public.guardian_students (guardian_id);

comment on table public.guardian_students is
  'Which children a guardian may see. Many-to-many on purpose: a mother and a '
  'father each hold their own login over the same two children.';


/* -------------------------------------------------------------------------- */
/* 2. Who the caller is, as a parent                                          */
/*                                                                            */
/* The guardian equivalent of `iam.current_student_id()` (0022). Both are      */
/* SECURITY DEFINER because they are called from inside the policies that      */
/* would otherwise have to read the tables they read.                         */
/* -------------------------------------------------------------------------- */

create or replace function iam.current_guardian_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select g.id from public.guardians g
   where g.profile_id = (select auth.uid())
     and g.is_active
   limit 1
$$;

comment on function iam.current_guardian_id() is
  'The guardian record behind the signed-in login, or null for anybody else.';

/**
 * Every child this login may see.
 *
 * TWO sources, unioned, and the second is not legacy debris — it is the whole
 * of 0093's model. Accounts minted by `activateStudentAccounts` are linked
 * straight to a student through `students.profile_id` and have no guardian row
 * at all. Reading only `guardian_students` here would take the portal away from
 * every family already signed in, on deploy, silently.
 *
 * Promoted rows are excluded on the same grounds as `current_student_id()`: a
 * student carries one row per session and the promoted ones are history, so
 * "my children" means the live records.
 */
create or replace function iam.guardian_student_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct id), '{}'::uuid[]) from (
    select s.id
      from public.guardian_students gs
      join public.guardians g on g.id = gs.guardian_id
      join public.students s on s.id = gs.student_id
     where g.profile_id = (select auth.uid())
       and g.is_active
       and s.promoted = false
    union
    select s.id
      from public.students s
     where s.profile_id = (select auth.uid())
       and s.promoted = false
  ) as mine
$$;

comment on function iam.guardian_student_ids() is
  'The live student rows this login may see as a family member — guardian links '
  'and 0093''s direct students.profile_id link, unioned. Empty for staff, which '
  'is what makes every clause built on it fail closed.';

grant execute on function iam.current_guardian_id()   to authenticated;
grant execute on function iam.guardian_student_ids()  to authenticated;


/* -------------------------------------------------------------------------- */
/* 3. A role a parent can hold                                                */
/* -------------------------------------------------------------------------- */

alter table public.roles
  add column if not exists scope text not null default 'staff'
    check (scope in ('staff', 'parent'));

comment on column public.roles.scope is
  'Which permission vocabulary this role speaks: the staff dashboard''s page '
  'keys, or the parent portal''s. The roles editor shows one list per scope — a '
  'staff role that could tick `parent_fees` would grant nothing and read as a '
  'bug.';

/**
 * The seeded Parent role, and its defaults.
 *
 * Defaults are what the portal already showed a family before this file
 * existed, plus the pages it adds. Deliberately generous: a school that has
 * never thought about parent permissions must not discover them by having the
 * portal go blank, and narrowing is one screen away.
 *
 * `is_system` so it cannot be deleted out from under every parent login that
 * points at it — the same protection the Administrator role has held since
 * 0009.
 */
create or replace function public.ensure_parent_role(p_school_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, description, is_system, scope)
    values (p_school_id, 'Parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  -- A tenant that already had a role called "Parent" from before this column
  -- existed is adopted rather than duplicated; it is a parent role by name and
  -- was never usable as a staff one.
  update public.roles set scope = 'parent', is_system = true
   where id = v_role_id and scope <> 'parent';

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values (p_school_id, v_role_id, v_page,
            v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $$;

grant execute on function public.ensure_parent_role(uuid) to authenticated;

-- Every school that exists today.
do $$
declare r record;
begin
  for r in select id from public.schools loop
    perform public.ensure_parent_role(r.id);
  end loop;
end $$;

-- And every school created from here on. A separate trigger rather than an edit
-- to `seed_school_defaults` (0009): that function is re-declared by several
-- later migrations, and appending to it from here is how two versions of it end
-- up in the tree.
create or replace function public.on_school_created_parent_role()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.ensure_parent_role(new.id);
  return new;
end $$;

drop trigger if exists trg_school_parent_role on public.schools;
create trigger trg_school_parent_role after insert on public.schools
  for each row execute function public.on_school_created_parent_role();

/**
 * The backfill. See the header: this GRANTS, it does not withhold.
 *
 * Every portal login minted before today holds `role_id` null, and every clause
 * added below asks `can_access()`, which answers false without a role. Without
 * this line the migration would log every existing family out of everything
 * they can see today.
 */
update public.profiles p
   set role_id = public.ensure_parent_role(p.school_id)
 where p.role in ('parent', 'student')
   and p.role_id is null
   and p.school_id is not null;


/* -------------------------------------------------------------------------- */
/* 4. RLS on the two new tables                                               */
/*                                                                            */
/* Staff reach them through `accounts` — the same grant that already gates who */
/* may mint a login. A guardian reads their own row and their own links and    */
/* nothing else, through 0026's self-read clause.                             */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('guardians', 'iam.users',
   'A portal identity, tenant-wide like every other user record. The self-read '
   'clause is what lets a parent see the row that defines them.', true),
  ('guardian_students', 'iam.users',
   'Child of guardians. Narrowing it below the tenant would hide a link from '
   'the office that created it.', true)
on conflict (table_name) do nothing;

update iam.scope_map
   set self_select_expr = 'profile_id = (select auth.uid())'
 where table_name = 'guardians';

update iam.scope_map
   set self_select_expr = 'guardian_id = (select iam.current_guardian_id())'
 where table_name = 'guardian_students';

select public.apply_tenant_rls('guardians', 'accounts');
select public.apply_tenant_rls('guardian_students', 'accounts');


/* -------------------------------------------------------------------------- */
/* 5. What a parent may read about their own child                            */
/*                                                                            */
/* One `self_select_expr` per table, each the same two-part shape: the row is  */
/* about a child of mine, AND my role may open that page. SELECT only —        */
/* insert/update/delete are untouched everywhere below except leave, which is  */
/* handled separately in §6 because applying for leave is a write.            */
/* -------------------------------------------------------------------------- */

-- Students. 0095's clause stays exactly as it was — a student login reading the
-- row that defines them — and the family arm is added beside it.
update iam.scope_map
   set self_select_expr =
     'profile_id = (select auth.uid())'
     || ' or (id = any((select iam.guardian_student_ids())::uuid[])'
     || ' and (select public.can_access(''parent_children'', false)))'
 where table_name = 'students';

select public.apply_tenant_rls('students', 'students');

-- Attendance. Nothing to publish and nothing to withhold: the register for a
-- child is a fact about that child, and the school decides whether the portal
-- shows it at all through `parent_attendance`.
update iam.scope_map
   set self_select_expr =
     'student_id = any((select iam.guardian_student_ids())::uuid[])'
     || ' and (select public.can_access(''parent_attendance'', false))'
 where table_name = 'attendance';

select public.apply_tenant_rls('attendance', 'attendance');

-- Marks and remarks. 0110's publication test is kept verbatim and ANDed: a
-- school that has not released a result must not have released it to the
-- parent either, whatever the role says.
--
-- ── Why the permission gates BOTH arms, not just the guardian one ──────────
-- The first draft read `(own row) OR (my child AND parent_results)`, which put
-- the student arm outside the grant. That arm is not only reached by a student:
-- `activateStudentAccounts` mints accounts with role `parent` and a
-- `students.profile_id` link, so `iam.current_student_id()` is non-null for
-- them — and a school that unticked Results for parents would have had it
-- refused at `/parent/results`, refused in the sidebar, and still returned by
-- PostgREST to anyone who asked that account's token directly.
--
-- A permission that holds at one door and not the other is not a permission.
-- Both arms are inside the grant, and the exception left ungated is deliberately
-- one table wide: `students.profile_id = auth.uid()`, below, because that is the
-- row that ESTABLISHES the session and gating it would let one unticked box lock
-- a family out of the portal entirely.
update iam.scope_map
   set self_select_expr =
     '(student_id = (select iam.current_student_id())'
     || ' or student_id = any((select iam.guardian_student_ids())::uuid[]))'
     || ' and (select public.can_access(''parent_results'', false))'
     || ' and (select public.exam_result_published(exam_id, student_id))'
 where table_name in ('exam_marks', 'exam_remarks');

select public.apply_tenant_rls('exam_marks', 'exams');
select public.apply_tenant_rls('exam_remarks', 'exams');

-- Money. Receipts and challans are what a family is asked to produce at the
-- counter, so a portal that cannot show them sends people to the office for a
-- photocopy.
--
-- `fee_challans` (0062) and `student_leave_requests` (0093) were both put under
-- RLS without a `iam.scope_map` row — the omission 0073 describes and G6's first
-- check exists to catch. Recording them here is not incidental tidying: without
-- the row, `apply_tenant_rls` silently takes its LEGACY branch, which has no
-- self-read clause at all, and the parent arm below would be written to a table
-- and then dropped on the floor. That is exactly what this file's
-- self-verification caught on its first run.
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_challans', 'fees.configuration',
   'A demand for money against one student. Same argument as fee_receipts: '
   'scoping it by class hides a challan from the people who reconcile it.', true),
  -- `students.list`, not a `students.leave` node: no such row exists in
  -- iam.resources (the accepted gap iam.ts records for `student_leave`), and a
  -- foreign key will not take a path that was never created.
  ('student_leave_requests', 'students.list',
   'Hand-written policies (0093/0094/0133) — the class-teacher arm is not a '
   'scope this generator can express. Recorded so the decision is visible.', false)
on conflict (table_name) do nothing;

update iam.scope_map
   set self_select_expr =
     'student_id = any((select iam.guardian_student_ids())::uuid[])'
     || ' and (select public.can_access(''parent_fees'', false))'
 where table_name in ('fee_receipts', 'fee_challans');

select public.apply_tenant_rls('fee_receipts', 'admission_fees');
select public.apply_tenant_rls('fee_challans', 'fees');

-- The bus. Which stop, which route, from when — the three facts a parent rings
-- the office about in the first week of term.
update iam.scope_map
   set self_select_expr =
     'student_id = any((select iam.guardian_student_ids())::uuid[])'
     || ' and (select public.can_access(''parent_transport'', false))'
 where table_name = 'transport_assignments';

select public.apply_tenant_rls('transport_assignments', 'transport');

-- The document checklist: what the school is still waiting for from this
-- family, which is the one list a parent can actually act on.
update iam.scope_map
   set self_select_expr =
     'student_id = any((select iam.guardian_student_ids())::uuid[])'
     || ' and (select public.can_access(''parent_documents'', false))'
 where table_name = 'student_documents';

select public.apply_tenant_rls('student_documents', 'students');

-- Notices and the calendar already admit a portal login by role (0097/0099/
-- 0117) and are left alone: they are school-wide announcements with no student
-- on them, so there is no child to match and nothing to narrow.


/* -------------------------------------------------------------------------- */
/* 6. Leave — the one thing a parent WRITES                                   */
/*                                                                            */
/* 0093 wrote these policies by hand and 0094 widened them; this adds the      */
/* guardian arm to all three, in the same idiom. The insert arm is what lets a */
/* parent apply on behalf of a child they are linked to — and `parent_leave` + */
/* edit is the grant a school withdraws if it wants applications to come by    */
/* phone instead.                                                             */
/* -------------------------------------------------------------------------- */

drop policy if exists student_leave_requests_select on public.student_leave_requests;
create policy student_leave_requests_select on public.student_leave_requests for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      student_id = (select iam.current_student_id())
      or (student_id = any((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_leave', false)))
      or class_teacher_id = (select iam.current_staff_id())
      or (select public.can_do('student_leave', 'view'))
      or (select public.can_do('students', 'view'))
    )
  );

drop policy if exists student_leave_requests_insert on public.student_leave_requests;
create policy student_leave_requests_insert on public.student_leave_requests for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and (
      student_id = (select iam.current_student_id())
      or (student_id = any((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_leave', true)))
      or (select public.can_do('students', 'edit'))
    )
  );

-- Withdrawal only, exactly as the student arm: `using` says which row may be
-- touched, `with check` says a parent may only ever move it to `cancelled`.
drop policy if exists student_leave_requests_update on public.student_leave_requests;
create policy student_leave_requests_update on public.student_leave_requests for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (student_id = (select iam.current_student_id()) and status = 'pending')
      or (student_id = any((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_leave', true))
          and status = 'pending')
      or (class_teacher_id = (select iam.current_staff_id()) and status = 'pending')
      or (select public.can_do('student_leave', 'edit'))
      or (select public.can_do('student_leave', 'approve'))
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (student_id = (select iam.current_student_id()) and status = 'cancelled')
      or (student_id = any((select iam.guardian_student_ids())::uuid[])
          and (select public.can_access('parent_leave', true))
          and status = 'cancelled')
      or (class_teacher_id = (select iam.current_staff_id()) and status in ('approved', 'rejected'))
      or (select public.can_do('student_leave', 'edit'))
      or (select public.can_do('student_leave', 'approve'))
    )
  );


/* -------------------------------------------------------------------------- */
/* 7. Deriving parents from the roll                                          */
/*                                                                            */
/* A school does not want to type four hundred parents in. It already has them */
/* — one mobile number per student record, entered at admission. This walks    */
/* the roll and turns those numbers into guardian rows, grouping every child   */
/* that shares a number under one parent.                                      */
/*                                                                            */
/* SECURITY DEFINER because it writes `guardians` on behalf of a caller whose  */
/* grant is checked here explicitly — and because grouping siblings means      */
/* reading the whole roll in one statement, which a class teacher's narrowed   */
/* scope would silently cut in half.                                           */
/*                                                                            */
/* Re-runnable. Running it twice adds the children admitted since the first    */
/* run and touches nothing else; it never renames a parent an administrator    */
/* has corrected by hand, because the update below only fills a blank.         */
/* -------------------------------------------------------------------------- */

create or replace function public.sync_guardians_from_students(p_school_id uuid default null)
returns table (guardians_created int, links_created int, students_skipped int)
language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := coalesce(p_school_id, (select public.current_school_id()));
  v_actor  uuid := (select auth.uid());
  r        record;
  v_gid    uuid;
  v_name   text;
  v_created int := 0;
  v_linked  int := 0;
  v_skipped int := 0;
begin
  if v_school is null then
    raise exception 'sync_guardians_from_students: no school in context';
  end if;

  if not (select public.can_do('accounts', 'edit')) then
    raise exception 'You do not have permission to manage portal accounts.'
      using errcode = '42501';
  end if;

  for r in
    select s.id            as student_id,
           btrim(s.guardian_phone) as phone,
           coalesce(nullif(btrim(s.guardian_name), ''),
                    nullif(btrim(s.father_name), ''),
                    nullif(btrim(s.mother_name), '')) as guardian_name,
           s.father_name,
           s.mother_name,
           s.email
      from public.students s
     where s.school_id = v_school
       and s.status = 'active'
       and s.promoted = false
     order by s.created_at
  loop
    if r.phone is null or r.phone = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    -- The parent's name is the least-bad of what the roll holds. "Parent of X"
    -- is a placeholder an administrator can correct; a blank is not, because
    -- the column is NOT NULL and a failed insert here would abort the whole run
    -- for one incomplete record.
    v_name := coalesce(r.guardian_name,
                       'Parent of ' || (select coalesce(st.first_name, 'student')
                                          from public.students st where st.id = r.student_id));

    select g.id into v_gid
      from public.guardians g
     where g.school_id = v_school and g.phone = r.phone;

    if v_gid is null then
      insert into public.guardians (school_id, full_name, phone, email, relation, created_by)
      values (v_school, v_name, r.phone, nullif(btrim(coalesce(r.email, '')), ''),
              case
                when r.guardian_name is not null and r.guardian_name = btrim(coalesce(r.father_name, '')) then 'father'
                when r.guardian_name is not null and r.guardian_name = btrim(coalesce(r.mother_name, '')) then 'mother'
                else 'guardian'
              end,
              v_actor)
      returning id into v_gid;
      v_created := v_created + 1;
    end if;

    insert into public.guardian_students
      (school_id, guardian_id, student_id, relation, is_primary, created_by)
    values (v_school, v_gid, r.student_id, 'guardian', true, v_actor)
    on conflict (guardian_id, student_id) do nothing;

    if found then
      v_linked := v_linked + 1;
    end if;
  end loop;

  guardians_created := v_created;
  links_created := v_linked;
  students_skipped := v_skipped;
  return next;
end $$;

revoke all on function public.sync_guardians_from_students(uuid) from public, anon;
grant execute on function public.sync_guardians_from_students(uuid) to authenticated;

comment on function public.sync_guardians_from_students(uuid) is
  'Derives guardian rows from students.guardian_phone, grouping every child '
  'that shares a number under one parent. Re-runnable; adds only what is '
  'missing. Requires accounts.edit.';


/* -------------------------------------------------------------------------- */
/* 8. The portal''s own read                                                  */
/*                                                                            */
/* One call that returns a parent''s children with the handful of facts the    */
/* switcher needs. It exists because the alternative is four round trips from  */
/* the layout on every page — and because `sections`/`classes` are not         */
/* self-rows for a parent, so the class-teacher name has to come from a        */
/* definer function either way (the argument 0095 made for                     */
/* `class_teacher_for_student`, one table wider).                             */
/* -------------------------------------------------------------------------- */

create or replace function public.my_children()
returns table (
  id            uuid,
  first_name    text,
  last_name     text,
  admission_no  text,
  class_name    text,
  section       text,
  section_id    uuid,
  class_id      uuid,
  photo_url     text,
  roll_no       int,
  relation      text,
  is_primary    boolean
)
language sql stable security definer set search_path = '' as $$
  select s.id, s.first_name, s.last_name, s.admission_no,
         s.class_name, s.section, s.section_id, s.class_id,
         s.photo_url, s.roll_no,
         coalesce(gs.relation, 'self'),
         coalesce(gs.is_primary, true)
    from public.students s
    left join public.guardians g
           on g.profile_id = (select auth.uid()) and g.is_active
    left join public.guardian_students gs
           on gs.guardian_id = g.id and gs.student_id = s.id
   where s.id = any ((select iam.guardian_student_ids())::uuid[])
     and s.school_id = (select public.current_school_id())
   order by s.first_name
$$;

comment on function public.my_children() is
  'The children behind the signed-in portal login. Definer, but it can only '
  'ever return rows iam.guardian_student_ids() already admits — which is empty '
  'for everybody who is not a parent or a student.';

grant execute on function public.my_children() to authenticated;


/* -------------------------------------------------------------------------- */
/* 8b. The three reads a portal page cannot make for itself                   */
/*                                                                            */
/* Widening a SELECT policy answers "may this parent read this row". It does  */
/* not answer "what is this row CALLED", and every screen below needs a name  */
/* that lives on a table a family holds no grant on:                          */
/*                                                                            */
/*   * a mark knows its exam by id; `exams` is gated on the `exams` page key   */
/*   * a subject total knows its subject by id, two joins away through         */
/*     `exam_subject_maps`/`class_subjects`                                    */
/*   * a bus assignment knows its stop by id; `transport_stops` and            */
/*     `transport_routes` are gated on `transport`                             */
/*                                                                            */
/* Widening those tables would be the wrong fix twice over: `exams` is the     */
/* whole school's exam calendar and `transport_routes` is every child's stop.  */
/* So the join happens inside a definer function that has already filtered to  */
/* this caller's children — the shape 0095 established for                      */
/* `class_teacher_for_student`, which exists for exactly this reason.          */
/*                                                                            */
/* NOTE: the student portal at /my/results reads `exams` directly and hits     */
/* this wall today — the marks come back and every one of them is orphaned, so */
/* the page renders an empty list. `my_child_results` is the fix for both; the */
/* /my page is left as it is here because rewriting it is not this file's job. */
/* -------------------------------------------------------------------------- */

create or replace function public.my_child_results(p_student_id uuid)
returns table (
  exam_id        uuid,
  exam_name      text,
  starts_on      date,
  published_on   timestamptz,
  subject_label  text,
  max_marks      numeric,
  marks_obtained numeric,
  is_absent      boolean,
  sort_order     int
)
language sql stable security definer set search_path = '' as $$
  select
    e.id,
    e.name,
    e.starts_on,
    e.published_on,
    coalesce(mapped.name, direct.name, 'Subject'),
    m.max_marks,
    m.marks_obtained,
    m.is_absent,
    coalesce(map.sort_order, 0)
  from public.exam_marks m
  join public.exams e on e.id = m.exam_id
  -- Two ways a mark names its subject, and a mark uses exactly one of them: a
  -- computed roll-up goes through 0105's mapping (repointed at `class_subjects`
  -- by 0126), a manually keyed paper straight at the allocation.
  left join public.exam_subject_maps map on map.id = m.subject_map_id
  left join public.class_subjects map_cs on map_cs.id = map.class_subject_id
  left join public.subjects mapped on mapped.id = map_cs.subject_id
  left join public.class_subjects cs on cs.id = m.class_subject_id
  left join public.subjects direct on direct.id = cs.subject_id
  where m.student_id = p_student_id
    and m.school_id = (select public.current_school_id())
    -- The three gates, unchanged from the policy: this child is mine, my role
    -- may open Results, and the school has released this exam. A definer
    -- function that skipped any of them would be a way around all three.
    and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
    and (select public.can_access('parent_results', false))
    and (select public.exam_result_published(m.exam_id, m.student_id))
  order by e.starts_on desc nulls last, coalesce(map.sort_order, 0), 5
$$;

comment on function public.my_child_results(uuid) is
  'One child''s published results with exam and subject NAMES. Definer because '
  'the names live on tables a family holds no page grant on; it re-applies the '
  'same two gates the exam_marks policy applies, so it can return nothing the '
  'caller could not already read.';

create or replace function public.my_child_remarks(p_student_id uuid)
returns table (exam_id uuid, remark_type text, text text, version int)
language sql stable security definer set search_path = '' as $$
  select r.exam_id, r.remark_type, r.text, r.version
    from public.exam_remarks r
   where r.student_id = p_student_id
     and r.school_id = (select public.current_school_id())
     and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
     and (select public.can_access('parent_results', false))
     and (select public.exam_result_published(r.exam_id, r.student_id))
   order by r.version desc
$$;

/**
 * The class teacher, for a GUARDIAN as well.
 *
 * 0095 wrote this for a student login and 0096 widened its staff arm. Neither
 * arm admits a parent: `current_student_id()` is null for them, and
 * `can_do('students', …)` is a staff grant they will never hold. So a guardian
 * calling it got nothing back — and because both the apply screen AND the insert
 * resolve the teacher through this function (0096's whole point), the portal
 * would have told every parent "this section has no class teacher assigned" for
 * sections that have one, and refused every leave request.
 *
 * Found by `scripts/ci/.parent-portal.mjs` signing in and trying to apply. It
 * could not have been found here: this file's do-block runs as the owner, for
 * whom the third arm is true and the function looks perfect.
 */
create or replace function public.class_teacher_for_student(p_student_id uuid)
returns table(id uuid, first_name text, last_name text)
language sql stable security definer set search_path = public as $$
  select st.id, st.first_name, st.last_name
    from public.students s
    join public.sections sec on sec.id = s.section_id
    join public.staff st on st.id = sec.class_teacher_id
   where s.id = p_student_id
     and s.school_id = (select public.current_school_id())
     and (
       s.id = (select iam.current_student_id())
       or s.id = any ((select iam.guardian_student_ids())::uuid[])
       or (select public.can_do('students', 'view'))
       or (select public.can_do('students', 'edit'))
     )
$$;

create or replace function public.my_child_transport(p_student_id uuid)
returns table (
  assignment_id uuid,
  route_name    text,
  vehicle_no    text,
  stop_name     text,
  landmark      text,
  pickup_time   time,
  drop_time     time,
  direction     text,
  starts_on     date,
  ends_on       date
)
language sql stable security definer set search_path = '' as $$
  select a.id, r.name, v.registration_no, st.name, st.landmark,
         st.pickup_time, st.drop_time, a.direction, a.starts_on, a.ends_on
    from public.transport_assignments a
    join public.transport_stops st on st.id = a.stop_id
    join public.transport_routes r on r.id = st.route_id
    left join public.transport_vehicles v on v.id = r.vehicle_id
   where a.student_id = p_student_id
     and a.school_id = (select public.current_school_id())
     and p_student_id = any ((select iam.guardian_student_ids())::uuid[])
     and (select public.can_access('parent_transport', false))
   order by a.starts_on desc
$$;

comment on function public.my_child_transport(uuid) is
  'The route, stop and times for one child. Definer because transport_stops and '
  'transport_routes are gated on the `transport` page key, which is a staff '
  'grant — a parent may see their own child''s stop, not every stop.';

grant execute on function public.my_child_results(uuid)   to authenticated;
grant execute on function public.my_child_remarks(uuid)   to authenticated;
grant execute on function public.my_child_transport(uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 9. Self-verification                                                       */
/*                                                                            */
/* Catalogue checks only. What these CANNOT prove is that a signed-in parent   */
/* actually reads their child's attendance — a do-block runs as the migration  */
/* owner, for whom every policy is moot. That is proven by                     */
/* scripts/ci/parent-portal.mjs, through a real sign-in.                       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_expr text;
  v_missing text[];
begin
  if to_regclass('public.guardians') is null
     or to_regclass('public.guardian_students') is null then
    raise exception '0133: the guardian tables were not created';
  end if;

  -- The self-read arms actually landed. `apply_tenant_rls` reads scope_map at
  -- CALL time, so a migration that updates the row after calling it gets the
  -- old policy and no error at all — the failure 0073 documents.
  for v_expr in
    select unnest(array['students', 'attendance', 'exam_marks', 'fee_receipts',
                        'fee_challans', 'transport_assignments', 'student_documents'])
  loop
    if (select p.qual from pg_policies p
         where p.schemaname = 'public' and p.tablename = v_expr
           and p.policyname = v_expr || '_select') not like '%guardian_student_ids%'
    then
      raise exception
        '0133: public.%.select does not admit a parent — the self-read clause '
        'was updated but the policy was not regenerated', v_expr;
    end if;
  end loop;

  -- Every school can seat a parent.
  select coalesce(array_agg(sc.code), '{}') into v_missing
    from public.schools sc
   where not exists (
     select 1 from public.roles ro
      where ro.school_id = sc.id and ro.scope = 'parent');

  if array_length(v_missing, 1) > 0 then
    raise exception '0133: schools with no parent role: %',
      array_to_string(v_missing, ', ');
  end if;

  -- And no portal login was left without one.
  if exists (
    select 1 from public.profiles
     where role in ('parent', 'student') and role_id is null and school_id is not null)
  then
    raise exception
      '0133: a parent/student login still holds no role — the portal would be '
      'blank for it';
  end if;
end $$;

notify pgrst, 'reload schema';
