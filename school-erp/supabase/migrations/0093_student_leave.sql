-- =============================================================================
-- 0093 — STUDENT LEAVE: a class teacher per section, parent/student self-service,
-- and approval that writes straight into the attendance register.
--
-- Three things this adds:
--   * `sections.class_teacher_id` — the "reporting head" equivalent for a
--     student. 0022_iam_scope.sql already anticipated this exact column
--     ("when one exists it is a fourth union arm" — see §4 below).
--   * `student_leave_requests` — applied by the student/parent login attached
--     to `students.profile_id` (0022), decided by the section's class teacher.
--   * Deciding a request writes `attendance` rows for its date range, so the
--     register and the leave log cannot disagree. That needs future-dated
--     attendance rows, which `attendance_not_future` (0008) forbids outright —
--     see §3 for why dropping it is safe.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Class teacher
-- -----------------------------------------------------------------------------
alter table public.sections
  add column if not exists class_teacher_id uuid references public.staff(id) on delete set null;

comment on column public.sections.class_teacher_id is
  'Who this section''s student leave requests go to. Also the seat '
  'iam.scoped_sections() (0022) named as its future fourth arm.';

create index if not exists idx_sections_class_teacher
  on public.sections (school_id, class_teacher_id) where class_teacher_id is not null;


-- -----------------------------------------------------------------------------
-- 2. iam.scoped_sections() — the fourth arm 0022 left for this column
--
-- Inert until a tenant flips `iam.rls_rollout` (still off everywhere — see
-- 0023 §6c), so this changes no behaviour today. Recorded here rather than
-- skipped because the alternative is this column existing for years before
-- anyone remembers scoped_sections() was written to expect it.
-- -----------------------------------------------------------------------------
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
    union
    select sec.id
      from public.sections sec
     where sec.class_teacher_id = iam.current_staff_id()
  ) q where id is not null
$$;

grant execute on function iam.scoped_sections() to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Attendance may now carry a future date
--
-- `attendance_not_future` protected against a mis-keyed manual entry — there
-- was no other writer. `saveAttendance` (src/features/attendance/schema.ts)
-- already enforces the same rule at the app layer with its own Zod refine, so
-- the guarantee for manual entry is unchanged; only the database's blanket
-- refusal is lifted, which is what a class teacher approving next week's leave
-- now needs.
-- -----------------------------------------------------------------------------
alter table public.attendance
  drop constraint if exists attendance_not_future;


-- -----------------------------------------------------------------------------
-- 4. student_leave_requests
-- -----------------------------------------------------------------------------
create table if not exists public.student_leave_requests (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  student_id         uuid not null references public.students(id) on delete cascade,
  -- Snapshot of the student's class teacher at the moment of applying — see
  -- 0092's identical reasoning for staff.reporting_head_id.
  class_teacher_id   uuid references public.staff(id) on delete set null,
  leave_type         text not null check (leave_type in (
                        'Sick Leave', 'Personal Leave', 'Family Function',
                        'Vacation', 'Other')),
  start_date         date not null,
  end_date           date not null,
  days               integer not null check (days > 0),
  reason             text,
  status             text not null default 'pending'
                       check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by         uuid references public.staff(id) on delete set null,
  decided_at         timestamptz,
  decision_note      text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (end_date >= start_date)
);

drop trigger if exists trg_student_leave_requests_touch on public.student_leave_requests;
create trigger trg_student_leave_requests_touch before update on public.student_leave_requests
  for each row execute function public.touch_updated_at();

create index if not exists idx_student_leave_requests_school
  on public.student_leave_requests (school_id, created_at desc);
create index if not exists idx_student_leave_requests_student
  on public.student_leave_requests (school_id, student_id, created_at desc);
create index if not exists idx_student_leave_requests_teacher_pending
  on public.student_leave_requests (school_id, class_teacher_id, status);


-- -----------------------------------------------------------------------------
-- 5. RLS — bespoke, and NOT gated behind a page-permission bar on insert
--
-- Staff hold a `role_id` and are subject to `role_permissions`; a parent or
-- student login does not — `profiles.role_id` is null for them, so
-- `can_do()`/`can_access()` can only ever answer false. 0092's staff policy
-- required `can_do('leave_management', 'view')` on insert deliberately, to
-- keep applying inside a module a school can turn off per role; that bar would
-- silently lock every parent out here, so it is absent from `insert` and
-- `select`'s own-row arm. `select`'s and `update`'s HR-oversight arms still use
-- `can_do()` — those only need to ever answer true for a staff caller.
-- -----------------------------------------------------------------------------
alter table public.student_leave_requests enable row level security;
alter table public.student_leave_requests force row level security;

drop policy if exists student_leave_requests_select on public.student_leave_requests;
create policy student_leave_requests_select on public.student_leave_requests for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      student_id = (select iam.current_student_id())
      or class_teacher_id = (select iam.current_staff_id())
      or (select public.can_do('student_leave', 'view'))
    )
  );

drop policy if exists student_leave_requests_insert on public.student_leave_requests;
create policy student_leave_requests_insert on public.student_leave_requests for insert to authenticated
  with check (
    school_id = (select public.current_school_id())
    and student_id = (select iam.current_student_id())
  );

-- Same split as 0092: `using` gates which pending row a caller may touch,
-- `with check` gates what it may become — a self-withdrawal moves the
-- `student_id = me` arm OFF pending, and a decision moves the
-- `class_teacher_id = me` arm off it too.
drop policy if exists student_leave_requests_update on public.student_leave_requests;
create policy student_leave_requests_update on public.student_leave_requests for update to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (student_id = (select iam.current_student_id()) and status = 'pending')
      or (class_teacher_id = (select iam.current_staff_id()) and status = 'pending')
      or (select public.can_do('student_leave', 'edit'))
      or (select public.can_do('student_leave', 'approve'))
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and (
      (student_id = (select iam.current_student_id()) and status = 'cancelled')
      or (class_teacher_id = (select iam.current_staff_id()) and status in ('approved', 'rejected'))
      or (select public.can_do('student_leave', 'edit'))
      or (select public.can_do('student_leave', 'approve'))
    )
  );

-- -----------------------------------------------------------------------------
-- 6. decide_student_leave — the one write that has to cross both tables
--
-- A class teacher deciding a request is not guaranteed to also hold `edit` on
-- `attendance` — the two are different grants, and requiring the second to use
-- the first would be a permission this feature invented rather than one the
-- school granted. RLS on `attendance` (`apply_tenant_rls`, 0001) checks exactly
-- that grant, so an ordinary client-side update from a teacher who lacks it
-- would silently write zero rows — no error, just a register that quietly
-- stops matching the leave log.
--
-- SECURITY DEFINER sidesteps that by design: this function re-implements the
-- same authorisation `student_leave_requests_update`'s `using` clause already
-- expresses (class teacher, or HR via `can_do`), and having checked it,
-- deliberately writes `attendance` as a privileged operation — the same shape
-- as `activateStaffAccounts` minting a login the caller could not otherwise
-- create. `for update` holds the row for the duration so two decisions on the
-- same request cannot both pass the pending check.
-- -----------------------------------------------------------------------------
create or replace function public.decide_student_leave(
  p_id       uuid,
  p_decision text,
  p_note     text default null
) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_school_id     uuid := public.current_school_id();
  v_caller_staff  uuid := iam.current_staff_id();
  v_req           record;
  v_day           date;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Invalid decision';
  end if;

  select * into v_req
    from public.student_leave_requests
   where id = p_id and school_id = v_school_id
   for update;

  if not found then
    raise exception 'That leave request no longer exists';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'This request has already been decided';
  end if;

  if not (
    (v_caller_staff is not null and v_req.class_teacher_id = v_caller_staff)
    or public.can_do('student_leave', 'edit')
    or public.can_do('student_leave', 'approve')
  ) then
    raise exception 'Only the class teacher, or HR, can decide this request';
  end if;

  update public.student_leave_requests
     set status        = p_decision,
         decided_by    = v_caller_staff,
         decided_at    = now(),
         decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_id;

  if p_decision = 'approved' then
    for v_day in select generate_series(v_req.start_date, v_req.end_date, interval '1 day')::date loop
      insert into public.attendance
        (school_id, academic_session_id, student_id, class_name, section, date, status, marked_by)
      select v_school_id, s.academic_session_id, s.id, s.class_name, s.section, v_day, 'leave', auth.uid()
        from public.students s
       where s.id = v_req.student_id
      on conflict (student_id, date) do update
        set status = 'leave', marked_by = excluded.marked_by, updated_at = now();
    end loop;
  end if;
end $$;

comment on function public.decide_student_leave(uuid, text, text) is
  'Approve or refuse a student leave request. Authorises the caller itself '
  '(class teacher, or HR via can_do), then — only on approval — upserts a '
  '''leave'' attendance row for every date in range, bypassing attendance''s own '
  'edit grant deliberately: see the block comment above this function.';

grant execute on function public.decide_student_leave(uuid, text, text) to authenticated;


notify pgrst, 'reload schema';
