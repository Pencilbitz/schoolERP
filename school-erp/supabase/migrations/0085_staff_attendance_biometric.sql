-- =============================================================================
-- 0085 — Staff attendance, and the eSSL terminals that feed it.
--
-- Two things the school has never had: a record of when staff were present, and
-- any way for the hardware on the wall to say so.
--
-- ── A punch is a claim, and claims are never edited ────────────────────────
-- `staff_attendance_punches` has no update path and no delete path, and that is
-- the design rather than an omission. A punch is a claim about a moment. A
-- correction is a NEW claim that supersedes it, so the original stays readable
-- and the change has an author. An attendance table somebody can edit in place
-- is one nobody can audit — and staff attendance is the table most likely to be
-- quietly adjusted, because pay eventually depends on it.
--
-- ── Why both clocks are kept ───────────────────────────────────────────────
-- The terminal's clock and the server's disagree in two very different
-- situations: an honest one, where a device lost its network for an hour and is
-- syncing now, and a dishonest one, where somebody wound the terminal back to
-- punch in at nine. Storing only the device's trusts the hardware; storing only
-- ours makes an offline terminal useless. Both, plus the gap, lets the day be
-- built from device time while leaving the office something to look at.
--
-- ── Why the device is identified by a secret, not just a serial ────────────
-- eSSL terminals speak ZKTeco's push protocol: they open an HTTP connection to
-- a URL typed into the device and identify themselves with `SN=` in the query
-- string. They cannot send an Authorization header — there is nowhere to put
-- one. A serial number is therefore a NAME, not a credential: it is printed on
-- the box, and anybody who reads it could otherwise post attendance for a
-- school they have never been to.
--
-- So each device carries a secret generated here, which the school puts in the
-- URL it types into the terminal. The serial says who is calling; the secret is
-- what makes the claim worth believing.
--
-- ── Why the day is derived and not entered ─────────────────────────────────
-- `staff_attendance_days` holds one row per person per date, and its first and
-- last punch are maintained by trigger from the punches themselves. Nothing
-- writes a day directly. A day that can be written directly is a day that can
-- disagree with the punches under it, and then there are two answers to "was
-- she here" and no way to tell which is the record.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* The terminals                                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.biometric_devices (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  -- Printed on the device. Unique across the system because the terminal offers
  -- nothing else to route on, and two schools with the same serial would file
  -- each other's staff.
  serial_no     text not null,
  label         text not null,

  -- What the school pastes into the terminal's server URL. See the header: the
  -- serial names the caller, this is what authenticates it.
  secret        text not null default encode(extensions.gen_random_bytes(24), 'hex'),

  is_active     boolean not null default true,
  -- Diagnostics the office can read without opening a log: a terminal that has
  -- not called in since Tuesday is a terminal somebody unplugged.
  last_seen_at  timestamptz,
  last_punch_at timestamptz,
  punch_count   bigint not null default 0,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (serial_no)
);

create index if not exists idx_biometric_devices_school
  on public.biometric_devices (school_id, is_active);

drop trigger if exists trg_biometric_devices_touch on public.biometric_devices;
create trigger trg_biometric_devices_touch before update on public.biometric_devices
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('biometric_devices', 'staff');

/* -------------------------------------------------------------------------- */
/* Who a terminal's user id belongs to                                        */
/* -------------------------------------------------------------------------- */

/**
 * A terminal knows people by a number it calls PIN, enrolled on the device
 * itself. Nothing about that number is meaningful here, so it is mapped rather
 * than assumed: enrolment order on the wall has no reason to match anything in
 * this database, and guessing would file one teacher's morning against another.
 */
create table if not exists public.biometric_enrolments (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  device_pin  text not null,
  created_at  timestamptz not null default now(),

  -- One PIN means one person, per school. The same human may be enrolled on
  -- several terminals under the same PIN, which is why the device is not part
  -- of this key.
  unique (school_id, device_pin)
);

create index if not exists idx_biometric_enrolments_staff
  on public.biometric_enrolments (school_id, staff_id);

select public.apply_tenant_rls('biometric_enrolments', 'staff');

/* -------------------------------------------------------------------------- */
/* The day                                                                    */
/* -------------------------------------------------------------------------- */

create table if not exists public.staff_attendance_days (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,
  date        date not null,

  -- Maintained by trigger from the punches. Never written by hand.
  first_in    timestamptz,
  last_out    timestamptz,
  punches     integer not null default 0,

  /**
   * present  — the terminal saw them
   * absent   — marked by the office; no punch exists
   * leave    — approved absence
   * holiday  — the school was shut
   *
   * `present` is never set by hand: it is what having a punch MEANS. The others
   * are the office's own statement about a day the hardware said nothing about.
   */
  status      text not null default 'present'
                check (status in ('present', 'absent', 'leave', 'holiday')),
  remark      text,
  marked_by   uuid references public.profiles(id) on delete set null,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (staff_id, date)
);

create index if not exists idx_staff_attendance_days_school
  on public.staff_attendance_days (school_id, date);

drop trigger if exists trg_staff_attendance_days_touch on public.staff_attendance_days;
create trigger trg_staff_attendance_days_touch before update on public.staff_attendance_days
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('staff_attendance_days', 'staff');

/* -------------------------------------------------------------------------- */
/* The punch                                                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.staff_attendance_punches (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  staff_id      uuid not null references public.staff(id) on delete cascade,
  day_id        uuid references public.staff_attendance_days(id) on delete cascade,

  -- The terminal's clock, and ours. See the header: they disagree honestly and
  -- dishonestly, and only keeping both tells the two apart.
  punched_at    timestamptz not null,
  received_at   timestamptz not null default now(),
  clock_skew_seconds integer,

  /**
   * What eSSL reports in its status column, kept as the school's words rather
   * than the device's integer. A terminal set up for a single daily punch
   * reports everything as 0, which is why `unknown` exists and why the day is
   * built from first and last rather than from pairing ins to outs.
   */
  punch_type    text not null default 'unknown'
                  check (punch_type in ('in', 'out', 'break_out', 'break_in', 'unknown')),

  -- How the device says it recognised them: fingerprint, face, card, password.
  verify_mode   text,

  device_id     uuid references public.biometric_devices(id) on delete set null,
  device_serial text,
  device_pin    text,

  /** `device` for a terminal, `manual` for a correction keyed by the office. */
  source        text not null default 'device' check (source in ('device', 'manual')),
  note          text,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),

  -- A terminal re-sends its buffer after a network drop, and the same punch
  -- arrives twice. Same person, same instant, same device is the same event.
  unique (staff_id, punched_at, device_serial)
);

create index if not exists idx_staff_punches_day on public.staff_attendance_punches (day_id);
create index if not exists idx_staff_punches_staff
  on public.staff_attendance_punches (school_id, staff_id, punched_at desc);

select public.apply_tenant_rls('staff_attendance_punches', 'staff');

/**
 * Append-only, enforced.
 *
 * `apply_tenant_rls` writes an update and a delete policy like it does for
 * every table. Both are dropped here: a punch is a claim, and the way to
 * correct one is to add another. This is the difference between a record and a
 * spreadsheet.
 */
drop policy if exists staff_attendance_punches_update on public.staff_attendance_punches;
drop policy if exists staff_attendance_punches_delete on public.staff_attendance_punches;

/* -------------------------------------------------------------------------- */
/* The day is built from the punches, never written beside them               */
/* -------------------------------------------------------------------------- */

create or replace function public.roll_staff_attendance_day()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_date date;
  v_day  uuid;
begin
  -- The device's clock decides which day a punch belongs to. A punch at 23:58
  -- received at 00:03 is yesterday's, and using our own clock would move a
  -- night watchman's whole month.
  v_date := (new.punched_at at time zone 'Asia/Kolkata')::date;

  insert into public.staff_attendance_days (school_id, staff_id, date, status)
  values (new.school_id, new.staff_id, v_date, 'present')
  on conflict (staff_id, date) do update
    -- A punch overrides an absence: the hardware saw them, whatever the office
    -- had assumed. It does NOT override leave or a holiday, which are
    -- statements the school stands behind and may want to question rather than
    -- have quietly rewritten.
    set status = case when public.staff_attendance_days.status = 'absent'
                      then 'present' else public.staff_attendance_days.status end
  returning id into v_day;

  if v_day is null then
    select id into v_day from public.staff_attendance_days
     where staff_id = new.staff_id and date = v_date;
  end if;

  new.day_id := v_day;

  update public.staff_attendance_days d
     set first_in = least(coalesce(d.first_in, new.punched_at), new.punched_at),
         last_out = greatest(coalesce(d.last_out, new.punched_at), new.punched_at),
         punches  = d.punches + 1
   where d.id = v_day;

  return new;
end $$;

drop trigger if exists trg_staff_punch_rolls_day on public.staff_attendance_punches;
create trigger trg_staff_punch_rolls_day
  before insert on public.staff_attendance_punches
  for each row execute function public.roll_staff_attendance_day();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_staff  uuid;
  v_secret text;
  v_day    uuid;
  v_rows   int;
begin
  insert into public.schools (name, code) values ('zz-probe-0085', 'zzp0085')
    returning id into v_school;
  insert into public.staff (school_id, first_name, status)
    values (v_school, 'Probe Teacher', 'active') returning id into v_staff;

  insert into public.biometric_devices (school_id, serial_no, label)
  values (v_school, 'ZZPROBE0085', 'Front gate') returning secret into v_secret;

  if v_secret is null or length(v_secret) < 32 then
    raise exception '0085: a device was created without a usable secret';
  end if;

  insert into public.biometric_enrolments (school_id, staff_id, device_pin)
  values (v_school, v_staff, '1');

  -- Morning punch: the day appears on its own.
  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_staff, timestamptz '2026-08-18 09:02+05:30', 'in', 'ZZPROBE0085', '1');

  select id into v_day from public.staff_attendance_days
   where staff_id = v_staff and date = date '2026-08-18';
  if v_day is null then raise exception '0085: a punch did not open a day'; end if;

  -- Evening punch: same day, last_out moves, count rises.
  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_staff, timestamptz '2026-08-18 17:31+05:30', 'out', 'ZZPROBE0085', '1');

  select punches into v_rows from public.staff_attendance_days where id = v_day;
  if v_rows <> 2 then raise exception '0085: the day counted % punches, not 2', v_rows; end if;

  if (select first_in from public.staff_attendance_days where id = v_day)
     <> timestamptz '2026-08-18 09:02+05:30' then
    raise exception '0085: first_in is not the earliest punch';
  end if;
  if (select last_out from public.staff_attendance_days where id = v_day)
     <> timestamptz '2026-08-18 17:31+05:30' then
    raise exception '0085: last_out is not the latest punch';
  end if;

  -- A terminal replaying its buffer must not double-count.
  begin
    insert into public.staff_attendance_punches
      (school_id, staff_id, punched_at, punch_type, device_serial, device_pin)
    values (v_school, v_staff, timestamptz '2026-08-18 09:02+05:30', 'in', 'ZZPROBE0085', '1');
    raise exception '0085: a replayed punch was accepted twice';
  exception when unique_violation then
    null;
  end;

  -- A punch just before midnight belongs to the day the DEVICE was in.
  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_staff, timestamptz '2026-08-19 23:58+05:30', 'in', 'ZZPROBE0085', '1');
  if not exists (
    select 1 from public.staff_attendance_days
     where staff_id = v_staff and date = date '2026-08-19'
  ) then
    raise exception '0085: a late punch was filed under the wrong day';
  end if;

  -- A punch rescues a day the office had written off as absent.
  insert into public.staff_attendance_days (school_id, staff_id, date, status)
  values (v_school, v_staff, date '2026-08-20', 'absent');
  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_staff, timestamptz '2026-08-20 09:10+05:30', 'in', 'ZZPROBE0085', '1');
  if (select status from public.staff_attendance_days
       where staff_id = v_staff and date = date '2026-08-20') <> 'present' then
    raise exception '0085: a punch did not overturn an assumed absence';
  end if;

  -- But it does not overturn approved leave.
  insert into public.staff_attendance_days (school_id, staff_id, date, status)
  values (v_school, v_staff, date '2026-08-21', 'leave');
  insert into public.staff_attendance_punches
    (school_id, staff_id, punched_at, punch_type, device_serial, device_pin)
  values (v_school, v_staff, timestamptz '2026-08-21 09:10+05:30', 'in', 'ZZPROBE0085', '1');
  if (select status from public.staff_attendance_days
       where staff_id = v_staff and date = date '2026-08-21') <> 'leave' then
    raise exception '0085: a punch quietly overwrote approved leave';
  end if;

  -- Append-only: no policy exists to change or remove a claim.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'staff_attendance_punches'
       and policyname in ('staff_attendance_punches_update', 'staff_attendance_punches_delete')
  ) then
    raise exception '0085: punches can still be edited or deleted';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0085: staff attendance and eSSL device registry verified';
end $$;

notify pgrst, 'reload schema';
