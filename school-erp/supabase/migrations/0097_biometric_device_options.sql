-- =============================================================================
-- 0097 — The settings a terminal is handed, and the three things it can be told
--        to do that are not routine.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- Every operating setting an eSSL terminal runs on is decided in the handshake,
-- and 0090 wrote all of them as constants in a TypeScript file. Two consequences
-- and one outright bug:
--
--   * A school on a slow link cannot lengthen the poll interval, and a school
--     that wants near-instant marking cannot shorten it. The numbers were
--     picked for a lab.
--   * A school that does NOT want its terminals uploading fingerprint templates
--     to this server has no way to say so. That is a reasonable thing to want
--     and there was no switch for it.
--   * `TimeZone=8` was sent to every device. Eight is China. These are schools
--     in India, and firmware that honours the field would have moved its clock
--     two and a half hours — which, because the day a punch belongs to is
--     decided by the DEVICE clock, would file a whole afternoon under the wrong
--     date.
--
-- The timezone is now null by default and simply not sent, which leaves the
-- terminal on whatever it was set to at the wall. That is the honest default:
-- India is +5.5 and a good deal of this firmware only accepts whole hours, so
-- there is no correct number to send — and a wrong one is worse than none.
-- `clock_skew_seconds` on every punch is what surfaces a device whose clock has
-- drifted, and 0090 already keeps it.
--
-- ── Why the settings live on the device row ────────────────────────────────
-- Not a settings table, and not per school. Two terminals in one building are
-- routinely on different networks — the gate on a mobile dongle, the office on
-- fibre — and the poll interval that keeps one alive floods the other. The unit
-- that carries the setting has to be the unit that has the problem.
--
-- ── Why three commands and not a general console ───────────────────────────
-- 0090 deliberately refused to expose `CLEAR DATA` and `REBOOT` beside "Sync",
-- and said they deserved their own confirmation and their own argument. This is
-- that argument.
--
-- They are separated from the routine commands by their own function, so the
-- grant is separate and the audit line is unambiguous. Wiping a terminal is now
-- also RECOVERABLE in a way it was not before 0096: the names go back with a
-- push and the fingerprints go back with a restore. That is what makes it
-- defensible to offer at all — but the terminal's unsent punches do NOT come
-- back, and the screen has to say so.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* What each terminal is told to do                                           */
/* -------------------------------------------------------------------------- */

alter table public.biometric_devices
  /**
   * Seconds between polls. This is the single number that decides how quickly
   * anything queued here reaches the wall, and how much traffic the school's
   * link carries all day. Bounded rather than free: zero is a device that never
   * collects its work, and one is a device hammering a shared connection.
   */
  add column if not exists poll_seconds integer not null default 10,

  /** Seconds to wait after a failed call. Longer than the poll, by nature. */
  add column if not exists error_delay_seconds integer not null default 30,

  /** Push each punch as it happens, rather than only in batches. */
  add column if not exists realtime boolean not null default true,

  /**
   * Whether this terminal may upload its users and biometric templates.
   *
   * On by default, because it is the whole point of 0090. Off is for a school
   * that has decided fingerprint templates should not leave the device — a
   * legitimate position, and one that previously had no expression. Turning it
   * off does not delete what has already been received; it stops more arriving.
   */
  add column if not exists accept_user_sync boolean not null default true,

  /**
   * Hours to push to the device's clock, or null to leave it alone.
   *
   * Null is the default and the right answer for almost everybody — see the
   * header. `numeric(3,1)` rather than integer so a school whose firmware does
   * accept 5.5 can say so.
   */
  add column if not exists timezone_offset numeric(3,1),

  /** Minutes between batched uploads, for a device not running realtime. */
  add column if not exists transaction_interval integer not null default 1;

/**
 * The bounds, as constraints rather than as form validation.
 *
 * A value out of range here is not a typo to be corrected in the browser — it
 * is a terminal that stops reporting, discovered days later. The database is
 * the only place that holds for every writer.
 */
alter table public.biometric_devices drop constraint if exists biometric_devices_poll_check;
alter table public.biometric_devices add constraint biometric_devices_poll_check
  check (poll_seconds between 1 and 3600);

alter table public.biometric_devices drop constraint if exists biometric_devices_error_delay_check;
alter table public.biometric_devices add constraint biometric_devices_error_delay_check
  check (error_delay_seconds between 5 and 3600);

alter table public.biometric_devices drop constraint if exists biometric_devices_interval_check;
alter table public.biometric_devices add constraint biometric_devices_interval_check
  check (transaction_interval between 1 and 1440);

alter table public.biometric_devices drop constraint if exists biometric_devices_timezone_check;
alter table public.biometric_devices add constraint biometric_devices_timezone_check
  check (timezone_offset is null or timezone_offset between -12 and 14);

/* -------------------------------------------------------------------------- */
/* The commands that are not routine                                          */
/* -------------------------------------------------------------------------- */

alter table public.biometric_commands drop constraint if exists biometric_commands_kind_check;
alter table public.biometric_commands add constraint biometric_commands_kind_check
  check (kind in (
    'push_user', 'delete_user', 'query_user', 'query_templates',
    'check', 'info', 'clear_users', 'reboot',
    'push_template', 'set_clock'
  ));

/**
 * Reboot a terminal, set its clock, or erase it.
 *
 * ── Why these are not in `queue_biometric_command` ─────────────────────────
 * That function is the safe pair — ask a device to describe itself, ask it to
 * re-upload. Nothing it can do is destructive and nothing needs a second
 * thought. These three are different in kind: one interrupts service, one moves
 * the clock that decides which DAY a punch belongs to, and one erases every
 * fingerprint on the unit. Keeping them behind their own function means the
 * grant, the audit line and the reasoning are all separable — and that a future
 * change to the safe path cannot widen this one by accident.
 *
 * ── Why the clock command carries no time ──────────────────────────────────
 * 0090's header says `body` is exactly what the device will be handed, stored
 * rather than rebuilt, so a queued instruction cannot quietly change meaning.
 * `set_clock` is the one deliberate exception and the reason is the same
 * principle read the other way: a timestamp written now and delivered when the
 * terminal next polls would be wrong by exactly however long it waited — which
 * on an unplugged device could be days. The body is a marker, and the route
 * stamps the real time at hand-out. An instruction whose whole content is "now"
 * has to be resolved at "now".
 */
create or replace function public.queue_biometric_admin_command(p_device uuid, p_kind text)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  v_device public.biometric_devices%rowtype;
  v_body   text;
  v_no     bigint;
begin
  -- `security invoker`, so this select is filtered by the same policy as the
  -- screen: a device belonging to another school is simply not found.
  select * into v_device from public.biometric_devices where id = p_device;
  if not found then
    raise exception 'That terminal is not one of this school''s' using errcode = '42501';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have edit rights on attendance' using errcode = '42501';
  end if;

  v_body := case p_kind
              when 'reboot' then 'REBOOT'
              -- Resolved at hand-out. See the header.
              when 'set_clock' then 'SET OPTION DateTime=@now'
              -- Erases users, templates and any punches the device has not yet
              -- sent. The first two are recoverable from here since 0096; the
              -- third is not, which is what the confirmation has to say.
              when 'clear_users' then 'CLEAR DATA'
              else null
            end;

  if v_body is null then
    raise exception 'Unknown terminal command %', p_kind;
  end if;

  insert into public.biometric_commands (school_id, device_id, kind, body, created_by)
  values (v_device.school_id, v_device.id, p_kind, v_body, auth.uid())
  returning cmd_no into v_no;

  return v_no;
end $$;

grant execute on function public.queue_biometric_admin_command(uuid, text) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_device uuid;
  v_body   text;
begin
  insert into public.schools (name, code) values ('zz-probe-0097', 'zzp0097')
    returning id into v_school;
  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0097', 'Gate') returning id into v_device;

  -- The defaults are the ones 0090 hardcoded, so an existing school's terminals
  -- behave exactly as they did before this migration.
  if (select poll_seconds from public.biometric_devices where id = v_device) <> 10
     or (select error_delay_seconds from public.biometric_devices where id = v_device) <> 30
     or (select realtime from public.biometric_devices where id = v_device) is not true
     or (select accept_user_sync from public.biometric_devices where id = v_device) is not true then
    raise exception '0097: the defaults do not match the behaviour they replace';
  end if;

  -- And the timezone is not pushed unless somebody asks for it.
  if (select timezone_offset from public.biometric_devices where id = v_device) is not null then
    raise exception '0097: a timezone is being sent to devices by default';
  end if;

  -- A poll interval that would silence a terminal is refused by the database,
  -- not merely by a form.
  begin
    update public.biometric_devices set poll_seconds = 0 where id = v_device;
    raise exception '0097: a terminal could be set to never poll';
  exception when check_violation then null;
  end;

  begin
    update public.biometric_devices set timezone_offset = 99 where id = v_device;
    raise exception '0097: an impossible timezone was accepted';
  exception when check_violation then null;
  end;

  -- A half-hour offset is accepted, because India is one.
  update public.biometric_devices set timezone_offset = 5.5 where id = v_device;

  if not exists (
    select 1 from pg_proc where proname = 'queue_biometric_admin_command'
     and pronamespace = 'public'::regnamespace
  ) then
    raise exception '0097: the admin commands are missing';
  end if;

  select prosrc into v_body from pg_proc
   where proname = 'queue_biometric_admin_command' and pronamespace = 'public'::regnamespace;

  -- The safe pair must NOT have grown the destructive verbs.
  select prosrc into v_body from pg_proc
   where proname = 'queue_biometric_command' and pronamespace = 'public'::regnamespace;
  if v_body like '%CLEAR DATA%' or v_body like '%REBOOT%' then
    raise exception '0097: the safe command path can now erase a terminal';
  end if;

  if not has_function_privilege('authenticated', 'public.queue_biometric_admin_command(uuid, text)', 'execute') then
    raise exception '0097: the admin commands are not callable from the app';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0097: per-terminal options and the guarded admin commands verified';
end $$;

notify pgrst, 'reload schema';
