-- =============================================================================
-- 0382 — Duty shifts, and the arithmetic that makes a punch mean something.
--
-- 0085 gave the school terminals and an honest record of when people touched
-- them. What it never gave was anything to compare those times AGAINST, so
-- `present` has meant exactly one thing since: a punch exists. Somebody who
-- scanned their face at 11:40 and somebody who scanned it at 08:50 are the same
-- row, and the only lateness anywhere in the application was a cut-off typed
-- into a report filter — school-wide, unstored, the same number for a teacher
-- and a night watchman, and read by nothing else.
--
-- A shift is the missing half. It says when this person is due in, when they
-- are due out, how much grace sits either side, and how short a day has to be
-- before it stops being a full one.
--
-- ── Why the shift is assigned, not held on `staff` ─────────────────────────
-- A column on `staff` would answer "what shift is she on" and destroy the
-- answer to "what shift was she on in April", which is the question that
-- matters the moment anybody disputes a month. Assignments carry
-- `effective_from`, so a change hands over rather than rewriting the year — the
-- same rule 0291 settled on for transport fares, and for the same reason.
--
-- ── Why a weekday is part of the assignment ────────────────────────────────
-- The most common Indian school roster is not one shift: it is one shift on
-- five days and a shorter one on Saturday. Modelling that as a second shift
-- with `weekday = 6` costs one nullable column and keeps the general case at
-- one row per person. A weekday-specific assignment beats a general one for
-- that date; nothing else about resolution changes.
--
-- ── Why the day carries the numbers rather than a view computing them ──────
-- `late_minutes`, `worked_minutes` and `day_value` are columns on
-- `staff_attendance_days`, maintained by a BEFORE trigger from the punches and
-- the shift in force. A view would recompute today's answer from today's
-- roster, which means correcting a shift silently rewrites last March — and an
-- attendance record that changes when nobody touched it is not a record.
--
-- ── Why `day_value` and not a `half_day` status ────────────────────────────
-- `status` is a small, defensible set, and `present` means the hardware saw
-- them. A half day is not a different sighting; it is a judgement about how
-- much of a duty was served. Putting it in `status` would make the office able
-- to type it, which is precisely what 0085 refused. `day_value` is derived and
-- has no write path.
--
-- Payroll is deliberately NOT wired to `day_value` here. 0172 still counts a
-- whole day lost only where the office marked `absent`. Changing that changes
-- money for every draft cycle in the system and is its own migration.
--
-- ── Known gap, stated rather than hidden ───────────────────────────────────
-- A shift that crosses midnight is not supported. 0085 files a punch under
-- `(punched_at at time zone 'Asia/Kolkata')::date`, so a watchman's 21:00 in
-- and 05:00 out is already two days holding one punch each, and no arithmetic
-- here can rejoin them. `ends_at > starts_at` is enforced so the failure is a
-- refusal at configuration time rather than a nonsense number on a report.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The shift                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.staff_shifts (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  name        text not null,

  -- The school's wall clock. Stored as `time`, read against the date they are
  -- being applied to, in IST — see `derive_staff_attendance_day`.
  starts_at   time not null,
  ends_at     time not null,

  /**
   * Grace, in minutes, either side.
   *
   * `grace_in_minutes` is the well-understood one: nine o'clock assembly, a
   * quarter of an hour before anybody is called late. `grace_out_minutes` is
   * its mirror and is what stops a teacher who left four minutes early from
   * appearing on a report beside one who left at lunchtime.
   */
  grace_in_minutes   integer not null default 0 check (grace_in_minutes between 0 and 240),
  grace_out_minutes  integer not null default 0 check (grace_out_minutes between 0 and 240),

  /**
   * Unpaid break, deducted from the span before it is called worked time.
   *
   * The span from first to last punch counts the lunch hour, which is why 0085
   * refused to total it into anything. Naming the break is what makes the
   * subtraction defensible instead of a guess.
   */
  break_minutes      integer not null default 0 check (break_minutes between 0 and 480),

  /**
   * The three thresholds, every one of them nullable, and null means "do not
   * judge this".
   *
   * A school that fills in nothing but the times gets late marking and no
   * opinion about half days — which is the right default, because a terminal
   * configured for a single daily punch reports first and last as the same
   * event and has no hours to offer. Turning that silence into a half-day
   * deduction is the failure mode this whole module has to avoid.
   */
  min_full_day_minutes      integer check (min_full_day_minutes between 0 and 1440),
  min_half_day_minutes      integer check (min_half_day_minutes between 0 and 1440),
  half_day_after_late_minutes integer check (half_day_after_late_minutes between 0 and 1440),

  /**
   * Days of the week this shift does not work at all. 0 is Sunday, matching
   * `extract(dow …)` so nothing has to translate.
   *
   * A weekly off is not a holiday: the school is open, this person is not due.
   * It suppresses late marking and leaves `day_value` null, because there was
   * no duty to have served a part of.
   */
  weekly_offs smallint[] not null default '{}',

  is_active   boolean not null default true,
  /** The shift a new employee falls under until somebody says otherwise. */
  is_default  boolean not null default false,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (school_id, name),
  constraint staff_shifts_span check (ends_at > starts_at),
  -- Half day cannot demand more time than a full one, which would make every
  -- full day also a half day and the ladder unreadable.
  constraint staff_shifts_thresholds check (
    min_full_day_minutes is null
    or min_half_day_minutes is null
    or min_half_day_minutes <= min_full_day_minutes
  ),
  constraint staff_shifts_weekly_offs check (
    weekly_offs <@ array[0,1,2,3,4,5,6]::smallint[]
  )
);

create index if not exists idx_staff_shifts_school
  on public.staff_shifts (school_id, is_active);

-- One default per school. A partial unique index rather than a check, because
-- the rule is about the set and not about the row.
create unique index if not exists uq_staff_shifts_default
  on public.staff_shifts (school_id) where is_default;

drop trigger if exists trg_staff_shifts_touch on public.staff_shifts;
create trigger trg_staff_shifts_touch before update on public.staff_shifts
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. Who is on it, and from when                                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.staff_shift_assignments (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  shift_id    uuid not null references public.staff_shifts(id) on delete cascade,

  /**
   * Null means every day this assignment is live for. 0-6 narrows it to one
   * weekday, which is how "and a short Saturday" is said.
   */
  weekday     smallint check (weekday between 0 and 6),

  effective_from date not null,
  /** Null while it is the standing answer. Set when it hands over. */
  effective_to   date,

  note        text,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  constraint staff_shift_assignments_dates
    check (effective_to is null or effective_to >= effective_from)
);

create index if not exists idx_staff_shift_assignments_staff
  on public.staff_shift_assignments (school_id, staff_id, effective_from desc);

/**
 * One standing answer per person per weekday-slot.
 *
 * `weekday` is null for the general case, and a unique index treats two nulls
 * as distinct — which would let a person have two open-ended general
 * assignments and make resolution a coin toss. `coalesce(weekday, -1)` collapses
 * that back to one row.
 */
create unique index if not exists uq_staff_shift_assignments_live
  on public.staff_shift_assignments (staff_id, coalesce(weekday, -1::smallint))
  where effective_to is null;

drop trigger if exists trg_staff_shift_assignments_touch on public.staff_shift_assignments;
create trigger trg_staff_shift_assignments_touch before update on public.staff_shift_assignments
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. What the day now knows about itself                                     */
/* -------------------------------------------------------------------------- */

alter table public.staff_attendance_days
  add column if not exists shift_id       uuid references public.staff_shifts(id) on delete set null,
  -- Kept on the row, not looked up on read: this is what the person was due to
  -- do on THIS date, and it must survive somebody editing the shift in June.
  add column if not exists expected_in    timestamptz,
  add column if not exists expected_out   timestamptz,
  add column if not exists late_minutes   integer,
  add column if not exists early_minutes  integer,
  /** First to last, less the break. Null when there is one punch or none. */
  add column if not exists worked_minutes integer,
  add column if not exists is_weekly_off  boolean not null default false,
  /**
   * How much of a working day this came to: 1, 0.5 or 0.
   *
   * Null means the question does not apply — a holiday, a weekly off, or a day
   * with no shift to judge against. Null is NOT zero, and every reader has to
   * treat it as the absence of an opinion rather than a bad day.
   */
  add column if not exists day_value      numeric(3,2)
    check (day_value is null or day_value in (0, 0.5, 1));

/* -------------------------------------------------------------------------- */
/* 4. The arithmetic                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Fill the derived half of a day, from the punches on it and the shift in force.
 *
 * A BEFORE trigger writing to NEW rather than an UPDATE against the table, for
 * two reasons: an UPDATE would re-enter this trigger and need a recursion
 * guard, and a BEFORE trigger cannot be bypassed by whichever of the three
 * writers — the punch roller, the office marking an absence, the resync below —
 * happens to touch the row.
 *
 * SECURITY DEFINER because the punch path runs as the device webhook, which
 * holds no grant on `staff_shifts`. The school is taken from the row being
 * written and every read is filtered by it — a definer function that trusted a
 * staff id alone would read another tenant's roster, which is the hole 0287
 * closed on the fee side and that every module since has had to be told about.
 */
create or replace function public.derive_staff_attendance_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_shift  public.staff_shifts%rowtype;
  v_dow    smallint := extract(dow from new.date)::smallint;
  v_span   integer;
  v_value  numeric(3,2);
begin
  select s.*
    into v_shift
    from public.staff_shift_assignments a
    join public.staff_shifts s
      on s.id = a.shift_id
     and s.school_id = a.school_id
   where a.school_id = new.school_id
     and a.staff_id  = new.staff_id
     and a.effective_from <= new.date
     and (a.effective_to is null or a.effective_to >= new.date)
     and (a.weekday is null or a.weekday = v_dow)
     and s.is_active
   -- A weekday-specific assignment beats the general one; among equals, the
   -- one that started most recently is the one in force.
   order by (a.weekday is not null) desc, a.effective_from desc
   limit 1;

  new.shift_id      := v_shift.id;
  new.expected_in   := null;
  new.expected_out  := null;
  new.late_minutes  := null;
  new.early_minutes := null;
  new.is_weekly_off := false;

  -- The span is worth having whether or not a shift exists — it is the one
  -- figure the office reads off the screen — but it is only *worked* time once
  -- a break has been named, and only meaningful with two distinct punches. A
  -- single-punch terminal reports first = last, and calling that a zero-hour
  -- day is how somebody who worked gets marked as having not.
  if new.first_in is not null and new.last_out is not null and new.last_out > new.first_in then
    v_span := (extract(epoch from (new.last_out - new.first_in)) / 60)::integer;
    new.worked_minutes := greatest(v_span - coalesce(v_shift.break_minutes, 0), 0);
  else
    new.worked_minutes := null;
  end if;

  if v_shift.id is null then
    -- No roster for this person on this date. Everything above stays null, and
    -- the day says only what 0085 always said: whether anybody saw them.
    new.day_value := case new.status
                       when 'present' then 1
                       when 'absent'  then 0
                       else null
                     end;
    return new;
  end if;

  new.is_weekly_off := v_dow = any (v_shift.weekly_offs);
  new.expected_in   := (new.date + v_shift.starts_at) at time zone 'Asia/Kolkata';
  new.expected_out  := (new.date + v_shift.ends_at)   at time zone 'Asia/Kolkata';

  if new.is_weekly_off then
    -- The school is open and this person is not due. Somebody may well have
    -- punched — cover duty, an exam Saturday — and that punch stays on the
    -- record. What it is not is a late arrival against a shift they do not work.
    new.expected_in  := null;
    new.expected_out := null;
    new.day_value    := null;
    return new;
  end if;

  if new.first_in is not null then
    new.late_minutes := greatest(
      0,
      (extract(epoch from (new.first_in - new.expected_in)) / 60)::integer
        - v_shift.grace_in_minutes
    );
  end if;

  -- Only against a genuine second punch. With first = last the "departure" is
  -- the arrival, and every single-punch school would read as leaving at dawn.
  if new.last_out is not null and new.first_in is not null and new.last_out > new.first_in then
    new.early_minutes := greatest(
      0,
      (extract(epoch from (new.expected_out - new.last_out)) / 60)::integer
        - v_shift.grace_out_minutes
    );
  end if;

  if new.status in ('leave', 'holiday') then
    new.day_value := null;
    return new;
  end if;

  if new.status = 'absent' then
    new.day_value := 0;
    return new;
  end if;

  -- Present. A full day until something the school configured says otherwise.
  v_value := 1;

  if v_shift.half_day_after_late_minutes is not null
     and coalesce(new.late_minutes, 0) > v_shift.half_day_after_late_minutes then
    v_value := 0.5;
  end if;

  if new.worked_minutes is not null then
    if v_shift.min_half_day_minutes is not null
       and new.worked_minutes < v_shift.min_half_day_minutes then
      v_value := 0;
    elsif v_shift.min_full_day_minutes is not null
       and new.worked_minutes < v_shift.min_full_day_minutes then
      v_value := least(v_value, 0.5);
    end if;
  end if;

  new.day_value := v_value;
  return new;
end $$;

drop trigger if exists trg_staff_day_derive on public.staff_attendance_days;
create trigger trg_staff_day_derive
  before insert or update on public.staff_attendance_days
  for each row execute function public.derive_staff_attendance_day();

/**
 * Recompute a span of days after the roster changed.
 *
 * The derived columns are a snapshot of a decision, so they do not follow a
 * shift edit on their own — which is the point. When the change was a
 * CORRECTION rather than a handover, the office needs a way to say so, and this
 * is it: a no-op update that fires the trigger above.
 *
 * Deliberately bounded by dates the caller names. "Recompute everything" is how
 * a mistyped shift quietly rewrites four years.
 */
create or replace function public.resync_staff_shift_days(
  p_from  date,
  p_to    date,
  p_staff uuid default null
) returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_rows integer;
begin
  if p_to < p_from then
    raise exception 'The end date is before the start date.'
      using hint = 'Pick a range that runs forwards.';
  end if;

  -- `security invoker`, so RLS decides which school's days are in reach. The
  -- update names a column it sets to itself: the point is the trigger, not the
  -- value.
  update public.staff_attendance_days
     set updated_at = now()
   where date between p_from and p_to
     and (p_staff is null or staff_id = p_staff);

  get diagnostics v_rows = row_count;
  return v_rows;
end $$;

grant execute on function public.resync_staff_shift_days(date, date, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. RLS                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * No `iam.scope_map` rows, for the same reason `transport_staff_assignments`
 * has none: a shift has no class and no section to narrow by. This school, plus
 * the `staff` page grant, is the whole rule — and it is the grant
 * `staff_attendance_days` itself already sits behind, so nobody gains a reader.
 */
select public.apply_tenant_rls('staff_shifts', 'staff');
select public.apply_tenant_rls('staff_shift_assignments', 'staff');

notify pgrst, 'reload schema';

/* -------------------------------------------------------------------------- */
/* 6. Backfill                                                                */
/* -------------------------------------------------------------------------- */

/**
 * Every day already on file, run through the trigger once.
 *
 * No school has a shift yet, so this sets `day_value` from `status` and leaves
 * the rest null — which is the honest answer for a record made before anybody
 * said what the duty was. It matters because the alternative is a column that
 * is null for the whole history and populated from today, and a report that
 * silently starts its arithmetic at the date of a deployment.
 */
update public.staff_attendance_days set updated_at = updated_at;

/* -------------------------------------------------------------------------- */
/* 7. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_staff  uuid;
  v_shift  uuid;
  v_date   date;
  v_day    public.staff_attendance_days%rowtype;
  v_caught boolean := false;
begin
  if to_regclass('public.staff_shifts') is null
     or to_regclass('public.staff_shift_assignments') is null then
    raise exception '0382: the shift tables were not created';
  end if;

  -- A Wednesday, far enough back that no live record is being stood on.
  v_date := date '2001-01-03';

  select s.school_id, s.id into v_school, v_staff
    from public.staff s
   order by s.created_at
   limit 1;

  if v_school is null then
    raise notice '0382: no school has staff; structure checked only';
    return;
  end if;

  insert into public.staff_shifts
    (school_id, name, starts_at, ends_at, grace_in_minutes, grace_out_minutes,
     break_minutes, min_full_day_minutes, min_half_day_minutes,
     half_day_after_late_minutes, weekly_offs)
  values
    (v_school, 'zz-0382-probe', time '09:00', time '16:00', 15, 10,
     45, 360, 180, 60, array[0]::smallint[])
  returning id into v_shift;

  -- A shift that ends before it starts is a night shift, which this does not
  -- model. It must be refused rather than silently produce negative spans.
  begin
    insert into public.staff_shifts (school_id, name, starts_at, ends_at)
    values (v_school, 'zz-0382-probe-night', time '21:00', time '05:00');
  exception when check_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0382: a shift was allowed to end before it started';
  end if;

  insert into public.staff_shift_assignments
    (school_id, staff_id, shift_id, effective_from, note)
  values (v_school, v_staff, v_shift, v_date - 1, 'zz-0382-probe');

  -- A second open-ended general assignment must be refused: resolution would
  -- otherwise be a coin toss between two rows.
  v_caught := false;
  begin
    insert into public.staff_shift_assignments
      (school_id, staff_id, shift_id, effective_from, note)
    values (v_school, v_staff, v_shift, v_date, 'zz-0382-probe');
  exception when unique_violation then
    v_caught := true;
  end;
  if not v_caught then
    raise exception '0382: a staff member was given two standing shifts at once';
  end if;

  /* -- In at 09:40, out at 16:02 on a 09:00-16:00 shift with 15/10 grace. --- */
  insert into public.staff_attendance_days
    (school_id, staff_id, date, status, first_in, last_out, punches)
  values
    (v_school, v_staff, v_date, 'present',
     (v_date + time '09:40') at time zone 'Asia/Kolkata',
     (v_date + time '16:02') at time zone 'Asia/Kolkata', 2);

  select * into v_day from public.staff_attendance_days
   where staff_id = v_staff and date = v_date;

  if v_day.shift_id is distinct from v_shift then
    raise exception '0382: the day did not resolve its shift';
  end if;
  -- 40 minutes past nine, less 15 of grace.
  if v_day.late_minutes is distinct from 25 then
    raise exception '0382: late is % minutes, expected 25', v_day.late_minutes;
  end if;
  -- Out after the shift ended; early-going must be zero, never negative.
  if v_day.early_minutes is distinct from 0 then
    raise exception '0382: early is % minutes, expected 0', v_day.early_minutes;
  end if;
  -- 382 minutes on the clock, less a 45-minute break.
  if v_day.worked_minutes is distinct from 337 then
    raise exception '0382: worked is % minutes, expected 337', v_day.worked_minutes;
  end if;
  -- 337 is under the 360 a full day asks for, and over the 180 a half day does.
  if v_day.day_value is distinct from 0.5 then
    raise exception '0382: day_value is %, expected 0.5', v_day.day_value;
  end if;

  /* -- One punch, and nothing to judge. ------------------------------------ */
  update public.staff_attendance_days
     set first_in = (v_date + time '09:05') at time zone 'Asia/Kolkata',
         last_out = (v_date + time '09:05') at time zone 'Asia/Kolkata',
         punches  = 1
   where staff_id = v_staff and date = v_date;

  select * into v_day from public.staff_attendance_days
   where staff_id = v_staff and date = v_date;

  if v_day.worked_minutes is not null then
    raise exception '0382: a single punch produced % worked minutes', v_day.worked_minutes;
  end if;
  -- This is the one that matters. A terminal set up for one daily punch must
  -- not deduct half a day from everybody it sees.
  if v_day.day_value is distinct from 1 then
    raise exception '0382: a single-punch day was valued at %, expected 1', v_day.day_value;
  end if;
  if v_day.late_minutes is distinct from 0 then
    raise exception '0382: in at 09:05 with 15 minutes grace was called % late', v_day.late_minutes;
  end if;

  /* -- A weekly off. ------------------------------------------------------- */
  update public.staff_attendance_days
     set date = v_date + 4   -- the Sunday
   where staff_id = v_staff and date = v_date;

  select * into v_day from public.staff_attendance_days
   where staff_id = v_staff and date = v_date + 4;

  if not v_day.is_weekly_off then
    raise exception '0382: Sunday was not recognised as a weekly off';
  end if;
  if v_day.day_value is not null then
    raise exception '0382: a weekly off was valued at %, expected null', v_day.day_value;
  end if;

  /* -- Leave and holiday state an opinion about nothing. ------------------- */
  update public.staff_attendance_days
     set date = v_date + 1, status = 'leave'
   where staff_id = v_staff and date = v_date + 4;

  select * into v_day from public.staff_attendance_days
   where staff_id = v_staff and date = v_date + 1;

  if v_day.day_value is not null then
    raise exception '0382: a leave day was valued at %, expected null', v_day.day_value;
  end if;

  delete from public.staff_attendance_days where staff_id = v_staff and date between v_date - 1 and v_date + 5;
  delete from public.staff_shift_assignments where note = 'zz-0382-probe';
  delete from public.staff_shifts where name like 'zz-0382-probe%';
end $$;
