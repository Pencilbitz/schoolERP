-- =============================================================================
-- 0086 — Students on the same terminals, and the day that closes itself.
--
-- 0085 gave the school a record of when staff were present and hardware that
-- could say so. It stopped at the staffroom door. This puts children on the
-- same wall-mounted boxes and gives the register the two things that were
-- missing once a machine started writing into it.
--
-- ── Why one enrolment table and not two ────────────────────────────────────
-- A terminal knows people by a number it calls PIN. That number is scarce and
-- flat: there is one namespace per device, and enrolment 47 is enrolment 47
-- whether it belongs to a teacher or a child in class 6B. Two tables would let
-- the same PIN be claimed twice, once on each side, and the punch that arrived
-- would be filed against whichever row was read first.
--
-- So `biometric_enrolments` keeps its single `unique (school_id, device_pin)`
-- and gains a second target column. Exactly one of `staff_id` / `student_id` is
-- set, enforced. A PIN means one person — the constraint is the whole point.
--
-- ── Why student punches get their own table ────────────────────────────────
-- `attendance` is one row per student per day and has been since 0008. A punch
-- is one row per moment. Those are different grains and the second cannot be
-- folded into the first without losing the thing that makes a punch worth
-- keeping — that there were four of them, at these times, from that device.
--
-- `student_attendance_punches` therefore mirrors `staff_attendance_punches`
-- exactly, including its append-only discipline: no update policy, no delete
-- policy, a correction is a new claim. Student attendance decides who sits an
-- exam, so it earns the same treatment as the table that decides who gets paid.
--
-- ── Why `attendance` is extended rather than replaced ──────────────────────
-- Every screen, report and percentage in the app already reads `attendance`.
-- Giving the device its own parallel day table would mean two answers to "was
-- she here", which is exactly what 0085's header refused to do for staff. So
-- the existing row gains `first_in`, `last_out`, `punches` and `source`,
-- maintained by trigger from the punches beneath it, and every existing reader
-- keeps working untouched.
--
-- ── What a punch may and may not overturn ──────────────────────────────────
-- A punch turns `absent` into `present`: the hardware saw them, whatever the
-- office had assumed. It leaves `leave`, `holiday` and `late` alone. The first
-- two are statements the school stands behind. The third is subtler and worth
-- saying out loud: `late` is a human judgement against a start time this
-- schema does not know, and a terminal that overwrote it with `present` would
-- quietly erase the only record that anybody was late at all.
--
-- ── Why closing the day is an action and not a trigger ─────────────────────
-- On a biometric register the absentees are the children who never punched.
-- Nothing in the database can know that: at 09:05 a missing punch is a child
-- on a late bus, and at 16:00 it is an absence. Only a person knows the day is
-- over. `close_attendance_day()` is that statement, made once, with an author
-- on it — see the function's own header.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* A PIN belongs to one person — staff or student                             */
/* -------------------------------------------------------------------------- */

alter table public.biometric_enrolments
  add column if not exists student_id uuid references public.students(id) on delete cascade;

alter table public.biometric_enrolments alter column staff_id drop not null;

-- Exactly one. Neither is a row that files nothing; both is a row that files
-- the same punch twice, against two different people.
alter table public.biometric_enrolments drop constraint if exists biometric_enrolments_one_subject;
alter table public.biometric_enrolments add constraint biometric_enrolments_one_subject
  check ((staff_id is not null) <> (student_id is not null));

create index if not exists idx_biometric_enrolments_student
  on public.biometric_enrolments (school_id, student_id);

/**
 * Re-gated from `staff` to `attendance`.
 *
 * 0085 filed the terminal registry under the staff page, which was right when a
 * terminal only knew teachers. It is wrong now: a PIN may belong to a child,
 * and leaving the map behind the staff grant would mean the clerk who runs the
 * register cannot enrol the children in it — while anybody who may open a
 * salary record can.
 *
 * `staff_attendance_days` and `staff_attendance_punches` are deliberately NOT
 * re-run here. They stay on `staff`, where they belong, and 0085 hand-dropped
 * the update and delete policies on the punches — re-running the generator
 * would silently put them back.
 */
select public.apply_tenant_rls('biometric_devices', 'attendance');
select public.apply_tenant_rls('biometric_enrolments', 'attendance');

/* -------------------------------------------------------------------------- */
/* The day gains what the hardware knows                                      */
/* -------------------------------------------------------------------------- */

alter table public.attendance add column if not exists first_in  timestamptz;
alter table public.attendance add column if not exists last_out  timestamptz;
alter table public.attendance add column if not exists punches   integer not null default 0;

-- Who wrote this row. A register that mixes hand-marked and machine-marked days
-- without saying which is which cannot be argued with when a parent disagrees.
alter table public.attendance add column if not exists source text not null default 'manual';
alter table public.attendance drop constraint if exists attendance_source_check;
alter table public.attendance add constraint attendance_source_check
  check (source in ('manual', 'device'));

/* -------------------------------------------------------------------------- */
/* The punch                                                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_attendance_punches (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  student_id    uuid not null references public.students(id) on delete cascade,

  -- The `attendance` row this punch rolled into. Nullable only because the
  -- trigger fills it during the same insert.
  attendance_id uuid references public.attendance(id) on delete cascade,

  -- The terminal's clock, and ours. 0085's header explains why both: a device
  -- syncing after an outage and a device somebody wound back look identical
  -- unless the gap is kept.
  punched_at    timestamptz not null,
  received_at   timestamptz not null default now(),
  clock_skew_seconds integer,

  punch_type    text not null default 'unknown'
                  check (punch_type in ('in', 'out', 'break_out', 'break_in', 'unknown')),
  verify_mode   text,

  device_id     uuid references public.biometric_devices(id) on delete set null,
  device_serial text,
  device_pin    text,

  source        text not null default 'device' check (source in ('device', 'manual')),
  note          text,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),

  -- A terminal replays its buffer after a network drop. Same child, same
  -- instant, same device is the same event.
  unique (student_id, punched_at, device_serial)
);

create index if not exists idx_student_punches_day
  on public.student_attendance_punches (attendance_id);
create index if not exists idx_student_punches_student
  on public.student_attendance_punches (school_id, student_id, punched_at desc);

select public.apply_tenant_rls('student_attendance_punches', 'attendance');

/**
 * Append-only, enforced — the same argument as 0085.
 *
 * `apply_tenant_rls` writes an update and a delete policy for every table it
 * touches. Both are dropped: the way to correct a punch is to add another.
 */
drop policy if exists student_attendance_punches_update on public.student_attendance_punches;
drop policy if exists student_attendance_punches_delete on public.student_attendance_punches;

/* -------------------------------------------------------------------------- */
/* The day is built from the punches, never written beside them               */
/* -------------------------------------------------------------------------- */

create or replace function public.roll_student_attendance_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_date    date;
  v_row     uuid;
  v_student record;
begin
  -- The device's clock decides which day a punch belongs to, for the reason
  -- 0085 gives: a punch at 23:58 received at 00:03 is yesterday's.
  v_date := (new.punched_at at time zone 'Asia/Kolkata')::date;

  -- The class and session are copied onto the row because `attendance` has
  -- carried them since 0008 and every register query filters on them. Reading
  -- them from the student at punch time is what makes a device-written row
  -- indistinguishable from a hand-marked one to those queries.
  select s.academic_session_id, s.class_name, s.section
    into v_student
    from public.students s
   where s.id = new.student_id;

  insert into public.attendance
    (school_id, academic_session_id, student_id, class_name, section, date, status, source)
  values
    (new.school_id, v_student.academic_session_id, new.student_id,
     v_student.class_name, v_student.section, v_date, 'present', 'device')
  on conflict (student_id, date) do update
    -- A punch overturns an assumed absence and nothing else. See the header:
    -- `leave` and `holiday` are the school's own statements, and `late` is the
    -- only surviving record that somebody was late.
    set status = case when public.attendance.status = 'absent'
                      then 'present' else public.attendance.status end
  returning id into v_row;

  if v_row is null then
    select id into v_row from public.attendance
     where student_id = new.student_id and date = v_date;
  end if;

  new.attendance_id := v_row;

  update public.attendance a
     set first_in = least(coalesce(a.first_in, new.punched_at), new.punched_at),
         last_out = greatest(coalesce(a.last_out, new.punched_at), new.punched_at),
         punches  = a.punches + 1
   where a.id = v_row;

  return new;
end $$;

drop trigger if exists trg_student_punch_rolls_day on public.student_attendance_punches;
create trigger trg_student_punch_rolls_day
  before insert on public.student_attendance_punches
  for each row execute function public.roll_student_attendance_day();

/* -------------------------------------------------------------------------- */
/* Closing the day                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Turn "nobody punched for this child" into "this child was absent".
 *
 * Only a person knows the school day is over — at 09:05 a missing punch is a
 * late bus and at 16:00 it is an absence — so this is called, not triggered.
 *
 * What it deliberately does NOT do:
 *
 *   - It never touches a row that already exists. A day already marked, by hand
 *     or by a punch, is somebody's answer, and closing the day is not a licence
 *     to overwrite it.
 *   - It never writes a future date. `attendance_not_future` would refuse it
 *     anyway; refusing here gives a sentence instead of a constraint name.
 *   - It ignores promoted and inactive students, exactly as the marking screen
 *     does, so a closed day and a marked day count the same roll.
 *
 * Returns the number of absences written, so the caller can say "31 marked
 * absent" rather than "done".
 */
create or replace function public.close_attendance_day(
  p_date        date,
  p_class_name  text default null,
  p_section     text default null
)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_count  integer;
begin
  if v_school is null then
    raise exception 'No school in context';
  end if;
  if p_date > (now() at time zone 'Asia/Kolkata')::date then
    raise exception 'A day cannot be closed before it has happened';
  end if;

  insert into public.attendance
    (school_id, academic_session_id, student_id, class_name, section, date, status, source, marked_by)
  select s.school_id, s.academic_session_id, s.id, s.class_name, s.section,
         p_date, 'absent', 'manual', auth.uid()
    from public.students s
   where s.school_id = v_school
     and s.status = 'active'
     and s.promoted = false
     and (p_class_name is null or s.class_name = p_class_name)
     and (p_section is null or s.section = p_section)
     -- The date the child joined. Closing October must not invent an absence
     -- for a child admitted in November — the same rule the monthly register's
     -- percentage already applies.
     and (s.date_of_admission is null or s.date_of_admission <= p_date)
  on conflict (student_id, date) do nothing;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.close_attendance_day(date, text, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* Reading a whole month without reading a whole month                        */
/* -------------------------------------------------------------------------- */

/**
 * The facts a school-wide attendance report is built from, counted in the
 * database and returned as one object.
 *
 * ── Why this exists rather than a select ───────────────────────────────────
 * PostgREST caps a response at 1000 rows. A month of attendance for a school of
 * any size is several thousand — 141 children over 22 teaching days is already
 * 3,100 — so a report that selected the rows and counted them in TypeScript
 * would silently receive a third of the month and print percentages computed
 * from it. Every figure would be wrong, none of them obviously so, and the page
 * would look exactly as it does when it is right. That is the worst failure a
 * report can have.
 *
 * ── Why it returns COUNTS and not percentages ──────────────────────────────
 * Deliberately. `reports.ts` and `register-data.ts` define what an attendance
 * percentage means — attended over working, late counting as attended — and one
 * product with two definitions of that number is how a school ends up with a
 * class register saying 91% and a board report saying 88%, both defensible and
 * impossible to reconcile in a meeting. So this function counts rows, which is
 * a thing with no opinion in it, and the arithmetic stays in the one place that
 * already prints its own definition on the screen.
 *
 * ── Why `security invoker` ─────────────────────────────────────────────────
 * So RLS applies exactly as it does to the selects it replaces: the tenant
 * boundary, the attendance grant, and a teacher's section narrowing when the
 * IAM flag is on. A `security definer` aggregate would be a hole shaped like a
 * report — the one kind of query that reads everything.
 */
create or replace function public.attendance_month_facts(p_from date, p_to date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    -- Marks per class-section per status.
    'by_class', coalesce((
      select jsonb_agg(jsonb_build_object(
               'class_name', t.class_name, 'section', t.section,
               'status', t.status, 'n', t.n))
        from (select a.class_name, a.section, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to
               group by 1, 2, 3) t
    ), '[]'::jsonb),

    -- Distinct non-holiday dates each class-section actually marked. This is
    -- the working-day count, and it follows the register rather than an ideal
    -- calendar so that a Sunday nobody marked is not an absence.
    'class_days', coalesce((
      select jsonb_agg(jsonb_build_object(
               'class_name', t.class_name, 'section', t.section, 'days', t.days))
        from (select a.class_name, a.section, count(distinct a.date) as days
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
               group by 1, 2) t
    ), '[]'::jsonb),

    -- Per child, for the defaulter list. Holidays excluded here because they
    -- are excluded from the percentage.
    'by_student', coalesce((
      select jsonb_agg(jsonb_build_object(
               'student_id', t.student_id, 'status', t.status, 'n', t.n))
        from (select a.student_id, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
               group by 1, 2) t
    ), '[]'::jsonb),

    -- The trend line: how full the school was on each date.
    'by_date', coalesce((
      select jsonb_agg(jsonb_build_object('date', t.date, 'status', t.status, 'n', t.n))
        from (select a.date, a.status, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to and a.status <> 'holiday'
               group by 1, 2) t
    ), '[]'::jsonb),

    -- How much of the month a machine wrote.
    'by_source', coalesce((
      select jsonb_agg(jsonb_build_object('source', t.source, 'n', t.n))
        from (select a.source, count(*) as n
                from public.attendance a
               where a.date between p_from and p_to
               group by 1) t
    ), '[]'::jsonb),

    -- Staff, which RLS gates on the `staff` page rather than `attendance`: a
    -- caller without that grant simply gets nothing here, which is correct.
    'staff', coalesce((
      select jsonb_agg(jsonb_build_object('status', t.status, 'n', t.n))
        from (select d.status, count(*) as n
                from public.staff_attendance_days d
               where d.date between p_from and p_to
               group by 1) t
    ), '[]'::jsonb)
  )
$$;

grant execute on function public.attendance_month_facts(date, date) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_alice   uuid;
  v_bob     uuid;
  v_staff   uuid;
  v_row     uuid;
  v_n       integer;
  v_status  text;
begin
  insert into public.schools (name, code) values ('zz-probe-0086', 'zzp0086')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, start_date, end_date)
    values (v_school, '2026-27', date '2026-04-01', date '2027-03-31')
    returning id into v_session;

  insert into public.students
    (school_id, academic_session_id, first_name, class_name, section, status, date_of_admission)
  values (v_school, v_session, 'Probe Alice', '6', 'B', 'active', date '2026-04-01')
    returning id into v_alice;
  insert into public.students
    (school_id, academic_session_id, first_name, class_name, section, status, date_of_admission)
  values (v_school, v_session, 'Probe Bob', '6', 'B', 'active', date '2026-04-01')
    returning id into v_bob;

  insert into public.staff (school_id, first_name, status)
    values (v_school, 'Probe Teacher', 'active') returning id into v_staff;

  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0086', 'Main gate');

  -- A PIN maps to a child exactly as it maps to a teacher.
  insert into public.biometric_enrolments (school_id, student_id, device_pin)
    values (v_school, v_alice, '101');

  -- Neither target set is refused.
  begin
    insert into public.biometric_enrolments (school_id, device_pin) values (v_school, '900');
    raise exception '0086: an enrolment with nobody attached was accepted';
  exception when check_violation then null;
  end;

  -- Both targets set is refused.
  begin
    insert into public.biometric_enrolments (school_id, staff_id, student_id, device_pin)
    values (v_school, v_staff, v_bob, '901');
    raise exception '0086: an enrolment claiming two people was accepted';
  exception when check_violation then null;
  end;

  -- One PIN, one person, whichever side they are on.
  begin
    insert into public.biometric_enrolments (school_id, staff_id, device_pin)
    values (v_school, v_staff, '101');
    raise exception '0086: a PIN was claimed by both a teacher and a child';
  exception when unique_violation then null;
  end;

  -- A punch opens the day, and carries the class onto it.
  insert into public.student_attendance_punches
    (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_alice, timestamptz '2026-08-17 08:41+05:30', 'in', 'ZZPROBE0086', '101');

  select id into v_row from public.attendance
   where student_id = v_alice and date = date '2026-08-17';
  if v_row is null then raise exception '0086: a punch did not open a day'; end if;

  if (select class_name from public.attendance where id = v_row) is distinct from '6' then
    raise exception '0086: the day did not inherit the class the register filters on';
  end if;
  if (select source from public.attendance where id = v_row) <> 'device' then
    raise exception '0086: a machine-written day is not marked as one';
  end if;

  -- Second punch: same day, last_out moves, the count rises.
  insert into public.student_attendance_punches
    (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_alice, timestamptz '2026-08-17 14:52+05:30', 'out', 'ZZPROBE0086', '101');

  select punches into v_n from public.attendance where id = v_row;
  if v_n <> 2 then raise exception '0086: the day counted % punches, not 2', v_n; end if;
  if (select first_in from public.attendance where id = v_row)
     <> timestamptz '2026-08-17 08:41+05:30' then
    raise exception '0086: first_in is not the earliest punch';
  end if;
  if (select last_out from public.attendance where id = v_row)
     <> timestamptz '2026-08-17 14:52+05:30' then
    raise exception '0086: last_out is not the latest punch';
  end if;

  -- A replayed buffer must not double-count.
  begin
    insert into public.student_attendance_punches
      (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
    values (v_school, v_alice, timestamptz '2026-08-17 08:41+05:30', 'in', 'ZZPROBE0086', '101');
    raise exception '0086: a replayed punch was accepted twice';
  exception when unique_violation then null;
  end;

  -- A punch just before midnight belongs to the day the DEVICE was in.
  insert into public.student_attendance_punches
    (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_alice, timestamptz '2026-08-16 23:58+05:30', 'in', 'ZZPROBE0086', '101');
  if not exists (select 1 from public.attendance
                  where student_id = v_alice and date = date '2026-08-16') then
    raise exception '0086: a late punch was filed under the wrong day';
  end if;

  -- A punch overturns an assumed absence.
  insert into public.attendance (school_id, academic_session_id, student_id, date, status)
  values (v_school, v_session, v_bob, date '2026-08-15', 'absent');
  insert into public.student_attendance_punches
    (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_bob, timestamptz '2026-08-15 09:12+05:30', 'in', 'ZZPROBE0086', '102');
  if (select status from public.attendance where student_id = v_bob and date = date '2026-08-15')
     <> 'present' then
    raise exception '0086: a punch did not overturn an assumed absence';
  end if;

  -- It does not overturn leave, a holiday, or a late mark.
  insert into public.attendance (school_id, academic_session_id, student_id, date, status)
  values (v_school, v_session, v_bob, date '2026-08-14', 'leave');
  insert into public.student_attendance_punches
    (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_bob, timestamptz '2026-08-14 09:12+05:30', 'in', 'ZZPROBE0086', '102');
  if (select status from public.attendance where student_id = v_bob and date = date '2026-08-14')
     <> 'leave' then
    raise exception '0086: a punch quietly overwrote approved leave';
  end if;

  insert into public.attendance (school_id, academic_session_id, student_id, date, status)
  values (v_school, v_session, v_bob, date '2026-08-13', 'late');
  insert into public.student_attendance_punches
    (school_id, student_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_bob, timestamptz '2026-08-13 09:40+05:30', 'in', 'ZZPROBE0086', '102');
  select status into v_status from public.attendance
   where student_id = v_bob and date = date '2026-08-13';
  if v_status <> 'late' then
    raise exception '0086: a punch erased the only record that somebody was late (got %)', v_status;
  end if;

  -- Append-only: no policy exists to change or remove a claim.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'student_attendance_punches'
       and policyname in ('student_attendance_punches_update', 'student_attendance_punches_delete')
  ) then
    raise exception '0086: student punches can still be edited or deleted';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0086: student biometric attendance verified';
end $$;

/**
 * `close_attendance_day` cannot be exercised by the block above.
 *
 * It reads `current_school_id()` and `auth.uid()`, and a migration has neither
 * — a throwaway school has no profile to be. So it borrows a real one, exactly
 * as 0040 does, and confines itself to a class name no school has by scoping
 * every write to `zz-probe-0086`. Closing a day is a bulk insert across a whole
 * roll; run unscoped against a live tenant it would invent absences for real
 * children, which is why the class filter here is not tidiness but the point.
 */
do $$
declare
  v_school uuid;
  v_actor  uuid;
  v_alpha  uuid;
  v_beta   uuid;
  v_gamma  uuid;
  v_n      integer;
  v_when   date := date '2000-01-03';
begin
  select p.school_id, p.id into v_school, v_actor
    from public.profiles p
    join public.schools s on s.id = p.school_id
   order by p.created_at
   limit 1;

  if v_actor is null then
    raise notice '0086: no profile to act as; skipping close_attendance_day verification';
    return;
  end if;

  perform set_config('request.jwt.claims', json_build_object('sub', v_actor)::text, true);

  if public.current_school_id() is distinct from v_school then
    raise exception '0086: could not establish a school context to verify against';
  end if;

  -- Never marked: the child a close is FOR.
  insert into public.students
    (school_id, first_name, class_name, section, status, date_of_admission)
  values (v_school, 'ZZ Probe Alpha', 'zz-probe-0086', 'X', 'active', date '1999-01-01')
    returning id into v_alpha;

  -- Already answered for: a close must not overwrite it.
  insert into public.students
    (school_id, first_name, class_name, section, status, date_of_admission)
  values (v_school, 'ZZ Probe Beta', 'zz-probe-0086', 'X', 'active', date '1999-01-01')
    returning id into v_beta;
  insert into public.attendance (school_id, student_id, date, status)
  values (v_school, v_beta, v_when, 'leave');

  -- Admitted a year later: closing this day must not invent an absence.
  insert into public.students
    (school_id, first_name, class_name, section, status, date_of_admission)
  values (v_school, 'ZZ Probe Gamma', 'zz-probe-0086', 'X', 'active', date '2001-01-01')
    returning id into v_gamma;

  v_n := public.close_attendance_day(v_when, 'zz-probe-0086');
  if v_n <> 1 then
    raise exception '0086: closing the day wrote % absences, not 1', v_n;
  end if;

  if (select status from public.attendance where student_id = v_alpha and date = v_when)
     is distinct from 'absent' then
    raise exception '0086: the unmarked child was not marked absent';
  end if;
  if (select marked_by from public.attendance where student_id = v_alpha and date = v_when)
     is distinct from v_actor then
    raise exception '0086: a closed day has no author on it';
  end if;
  if (select status from public.attendance where student_id = v_beta and date = v_when)
     <> 'leave' then
    raise exception '0086: closing the day overwrote an answer somebody had given';
  end if;
  if exists (select 1 from public.attendance where student_id = v_gamma and date = v_when) then
    raise exception '0086: closing the day invented an absence for a child who had not joined';
  end if;

  -- Closing it twice is not two absences.
  v_n := public.close_attendance_day(v_when, 'zz-probe-0086');
  if v_n <> 0 then
    raise exception '0086: closing the day again wrote % more rows', v_n;
  end if;

  -- A day that has not happened cannot be closed.
  begin
    perform public.close_attendance_day(
      ((now() at time zone 'Asia/Kolkata')::date + 1), 'zz-probe-0086');
    raise exception '0086: a day was closed before it happened';
  exception when others then
    if sqlerrm not like '%before it has happened%' then raise; end if;
  end;

  delete from public.students where id in (v_alpha, v_beta, v_gamma);

  -- No school in context is a refusal, not an empty run against nothing.
  perform set_config('request.jwt.claims', '', true);
  begin
    perform public.close_attendance_day(v_when, 'zz-probe-0086');
    raise exception '0086: a day was closed with no school in context';
  exception when others then
    if sqlerrm not like '%No school in context%' then raise; end if;
  end;

  raise notice '0086: close_attendance_day verified';
end $$;

notify pgrst, 'reload schema';
