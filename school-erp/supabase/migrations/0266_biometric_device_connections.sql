-- =============================================================================
-- 0266 — When each terminal was actually up.
--
-- ── What `last_seen_at` cannot answer ──────────────────────────────────────
-- 0085 gave every device a single timestamp, and the screens have been reading
-- the fleet's health out of it ever since: recent means connected, a few
-- minutes means idle, a day means dead. That is enough to answer "is it up
-- NOW", and it is the only question a single column can answer.
--
-- It is not the question a school asks when the register is wrong. That one is
-- always about the past — the gate was down on Tuesday morning, and half a
-- class has no first punch. `last_seen_at` is overwritten every ten seconds, so
-- by Wednesday there is nothing left to look at: the terminal is up, it has
-- always been up as far as the database is concerned, and the missing morning
-- has no explanation anybody can point at.
--
-- ── One row per stretch of being online ────────────────────────────────────
-- So a terminal's life is recorded as sessions. A session opens when a device
-- that had gone quiet calls in again, and closes at the LAST heartbeat before
-- the silence — not at the moment somebody noticed, which would date every
-- outage to whenever the next poll happened to arrive.
--
-- That inference is the honest one available. These devices cannot say
-- goodbye: there is no disconnect in the protocol, a terminal that is unplugged
-- simply stops speaking, and the only evidence of when it went is the last
-- thing it said. `offline_at` is therefore always "we know it was alive up to
-- here", which is what the screen shows.
--
-- ── Why a trigger and not a call from the route ────────────────────────────
-- `last_seen_at` is written in exactly one place — `resolveDevice`, on every
-- request a device makes — and a trigger on that column costs no extra round
-- trip on a path that runs every ten seconds per terminal. It also cannot be
-- forgotten: any future code that touches `last_seen_at` records the session
-- without having to know this table exists.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* A stretch of being online                                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.biometric_device_connections (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  device_id    uuid not null references public.biometric_devices(id) on delete cascade,

  /** The first heartbeat of this stretch. */
  online_at    timestamptz not null,

  /**
   * The LAST heartbeat of this stretch, updated on every poll.
   *
   * Kept separate from `offline_at` because while a session is open these mean
   * different things: this one is "still alive as of", and that one is "this
   * ended". Collapsing them would make an open session indistinguishable from
   * one that closed a second ago.
   */
  last_seen_at timestamptz not null,

  /**
   * Null while the terminal is still talking.
   *
   * Set to `last_seen_at` when the silence is noticed — see the header. It is
   * deliberately not "when we noticed", which would credit a terminal with
   * hours of uptime it spent unplugged.
   */
  offline_at   timestamptz,

  /**
   * How the stretch ended, once it has.
   *
   *   silence      — it stopped speaking. The ordinary case, inferred.
   *   switched_off — somebody deactivated it here. Not a fault.
   *
   * The distinction matters on screen: one is a fault to chase and the other is
   * a decision somebody made, and an uptime figure that counts them the same
   * punishes a school for switching off a terminal it was not using.
   */
  ended_by     text check (ended_by in ('silence', 'switched_off')),

  /** Heartbeats in this stretch. A rough measure of how chatty the link was. */
  polls        integer not null default 1,

  created_at   timestamptz not null default now()
);

-- The screen's query: this device, newest first.
create index if not exists idx_biometric_connections_device
  on public.biometric_device_connections (device_id, online_at desc);

-- Finding the open session, which is what every heartbeat does.
create unique index if not exists idx_biometric_connections_open
  on public.biometric_device_connections (device_id) where offline_at is null;

select public.apply_tenant_rls('biometric_device_connections', 'attendance');

comment on table public.biometric_device_connections is
  'One row per stretch of a terminal being online. `offline_at` is the last heartbeat before the silence, not the moment it was noticed — these devices cannot say goodbye.';


/* -------------------------------------------------------------------------- */
/* The gap that ends a session                                                */
/* -------------------------------------------------------------------------- */

/**
 * How long a terminal may go quiet before it counts as having disconnected.
 *
 * The same five minutes the screens already use to decide `online` versus
 * `idle`, and deliberately so: a device that shows as idle should have a
 * closed session behind it, or the badge and the history would disagree about
 * the same terminal at the same moment.
 *
 * It is derived from the device's own poll interval rather than fixed, because
 * a terminal told to call in once an hour is not disconnected at minute six.
 * Thirty missed polls, floored at five minutes so a chatty device on a poor
 * link does not shred its history into hundreds of one-minute sessions.
 */
create or replace function public.biometric_offline_gap(p_poll_seconds integer)
returns interval language sql immutable set search_path = '' as $$
  select greatest(make_interval(secs => coalesce(p_poll_seconds, 10) * 30), interval '5 minutes');
$$;


/**
 * Every heartbeat, turned into a session.
 *
 * Three cases, and the middle one is the whole point:
 *
 *   no open session      — it has come online. Open one.
 *   open, gap is small   — still up. Extend it.
 *   open, gap is large   — it was away and is back. Close the old session at
 *                          its own last heartbeat, and open a new one now.
 *
 * The third case is what puts a real outage on the screen with the right start
 * and end times, discovered on the terminal's return rather than by anything
 * watching the clock. Nothing here polls or schedules: a session for a device
 * that never comes back stays open, and the screen reads that as "offline
 * since its last heartbeat", which is exactly what is known.
 */
create or replace function public.biometric_device_heartbeat()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_open public.biometric_device_connections%rowtype;
  v_gap  interval := public.biometric_offline_gap(new.poll_seconds);
begin
  -- Only a heartbeat moving forward. Every other update to this row — a label
  -- corrected, a poll interval changed — must not touch the history.
  if new.last_seen_at is null or new.last_seen_at is not distinct from old.last_seen_at then
    return new;
  end if;

  select * into v_open from public.biometric_device_connections
   where device_id = new.id and offline_at is null;

  if not found then
    insert into public.biometric_device_connections
      (school_id, device_id, online_at, last_seen_at)
    values (new.school_id, new.id, new.last_seen_at, new.last_seen_at);
    return new;
  end if;

  if new.last_seen_at - v_open.last_seen_at > v_gap then
    -- Closed at ITS last heartbeat, not at now. See the header.
    update public.biometric_device_connections
       set offline_at = v_open.last_seen_at, ended_by = 'silence'
     where id = v_open.id;

    insert into public.biometric_device_connections
      (school_id, device_id, online_at, last_seen_at)
    values (new.school_id, new.id, new.last_seen_at, new.last_seen_at);
    return new;
  end if;

  update public.biometric_device_connections
     set last_seen_at = new.last_seen_at, polls = v_open.polls + 1
   where id = v_open.id;

  return new;
end $$;

drop trigger if exists trg_biometric_device_heartbeat on public.biometric_devices;
create trigger trg_biometric_device_heartbeat
  after update of last_seen_at on public.biometric_devices
  for each row execute function public.biometric_device_heartbeat();


/**
 * Switching a terminal off closes its session, and says so.
 *
 * Without this the stretch stays open until somebody plugs the device back in,
 * and the screen would report a terminal nobody has switched on since March as
 * having been online the whole time. `switched_off` rather than `silence`
 * because it is not a fault — see the column's own note.
 */
create or replace function public.biometric_device_switched_off()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.is_active and not new.is_active then
    update public.biometric_device_connections
       set offline_at = last_seen_at, ended_by = 'switched_off'
     where device_id = new.id and offline_at is null;
  end if;

  return new;
end $$;

drop trigger if exists trg_biometric_device_switched_off on public.biometric_devices;
create trigger trg_biometric_device_switched_off
  after update of is_active on public.biometric_devices
  for each row execute function public.biometric_device_switched_off();


/* -------------------------------------------------------------------------- */
/* What is already known                                                      */
/* -------------------------------------------------------------------------- */

/**
 * One session per terminal that has ever called in, so the screen is not blank
 * on the day this ships.
 *
 * `online_at` is set to the same instant as `last_seen_at` rather than guessed
 * backwards: how long it had been up before this migration ran is not knowable,
 * and inventing a start time would put a fabricated uptime figure on a screen
 * whose entire purpose is to be believed. A one-second session that says "up as
 * of here" is honest; a fortnight of green that never happened is not.
 */
insert into public.biometric_device_connections (school_id, device_id, online_at, last_seen_at, offline_at, ended_by)
select d.school_id, d.id, d.last_seen_at, d.last_seen_at,
       case when d.is_active then null else d.last_seen_at end,
       case when d.is_active then null else 'switched_off' end
  from public.biometric_devices d
 where d.last_seen_at is not null
   and not exists (
     select 1 from public.biometric_device_connections c where c.device_id = d.id
   );


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_device uuid;
  v_n      integer;
  v_open   public.biometric_device_connections%rowtype;
  v_first  timestamptz := now() - interval '3 hours';
begin
  insert into public.schools (name, code) values ('zz-probe-0266', 'zzp0266')
    returning id into v_school;
  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0266A', 'Probe gate') returning id into v_device;

  -- First heartbeat opens a session.
  update public.biometric_devices set last_seen_at = v_first where id = v_device;
  select count(*) into v_n from public.biometric_device_connections where device_id = v_device;
  if v_n <> 1 then raise exception '0266: first heartbeat did not open a session (%)', v_n; end if;

  -- A heartbeat inside the gap extends it rather than opening another.
  update public.biometric_devices set last_seen_at = v_first + interval '20 seconds'
   where id = v_device;
  select count(*) into v_n from public.biometric_device_connections where device_id = v_device;
  if v_n <> 1 then raise exception '0266: a nearby heartbeat opened a second session'; end if;

  select * into v_open from public.biometric_device_connections
   where device_id = v_device and offline_at is null;
  if v_open.polls <> 2 then raise exception '0266: polls not counted (%)', v_open.polls; end if;

  -- A heartbeat after a long silence closes the old stretch AT ITS OWN LAST
  -- HEARTBEAT — the property the whole table exists for — and opens a new one.
  update public.biometric_devices set last_seen_at = v_first + interval '2 hours'
   where id = v_device;

  select count(*) into v_n from public.biometric_device_connections where device_id = v_device;
  if v_n <> 2 then raise exception '0266: the outage did not split the session (%)', v_n; end if;

  select count(*) into v_n from public.biometric_device_connections
   where device_id = v_device
     and offline_at = v_first + interval '20 seconds'
     and ended_by = 'silence';
  if v_n <> 1 then
    raise exception '0266: the closed session did not end at its last heartbeat';
  end if;

  -- Switching it off closes the open stretch, and says it was not a fault.
  update public.biometric_devices set is_active = false where id = v_device;
  select count(*) into v_n from public.biometric_device_connections
   where device_id = v_device and offline_at is null;
  if v_n <> 0 then raise exception '0266: switching off left a session open'; end if;

  select count(*) into v_n from public.biometric_device_connections
   where device_id = v_device and ended_by = 'switched_off';
  if v_n <> 1 then raise exception '0266: switching off was recorded as a fault'; end if;

  -- A device told to call in hourly is not disconnected six minutes later.
  if public.biometric_offline_gap(3600) <= interval '5 minutes' then
    raise exception '0266: the gap does not scale with a slow poll interval';
  end if;
  if public.biometric_offline_gap(1) <> interval '5 minutes' then
    raise exception '0266: the gap is not floored at five minutes';
  end if;

  perform public.purge_school(v_school);

  raise notice '0266 verified: sessions open, extend, and close at the last heartbeat before the silence.';
end $$;
