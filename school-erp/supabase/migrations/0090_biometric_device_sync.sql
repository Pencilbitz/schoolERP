-- =============================================================================
-- 0090 — The terminal stops being a one-way street.
--
-- 0085 and 0086 built the inbound half: a box on the wall posts punches, and
-- the register writes them down. Everything else about that box is still done
-- by hand on its own keypad. To put a teacher on a terminal somebody stands in
-- front of it and types a name in with arrow keys, once per device, and the
-- ERP never learns whether it worked. To find out whose finger is actually
-- enrolled, somebody walks over and scrolls through a menu.
--
-- That is the gap this closes. Three things move across the wire that never did
-- before: the roll goes OUT to the devices, what the devices hold comes BACK,
-- and the fact that a device is talking at all becomes something the office can
-- see rather than infer.
--
-- ── Why a queue, and not a call ────────────────────────────────────────────
-- Nothing here can open a connection to a terminal. The device sits on the
-- school's LAN behind whatever router the electrician left, it has no listening
-- port worth the name, and it is asleep most of the day. What it does do is
-- poll: every `Delay` seconds it asks `GET /iclock/getrequest` whether there is
-- anything for it.
--
-- So every instruction is a row that waits. `biometric_commands` is that queue.
-- It is not an implementation detail of a push button — it is the only shape
-- the protocol allows, and making it a table rather than a fire-and-forget call
-- is what lets the office see that six people are still waiting to reach the
-- gate terminal because the gate terminal has been unplugged since Tuesday.
--
-- ── Why the command carries what it will do, spelled out ───────────────────
-- `body` holds the exact line the device will be handed. It could have been
-- rebuilt from `kind` and `enrolment_id` at hand-out time, and that would have
-- been worse: the name pushed on Tuesday is then silently the name as of today,
-- and a command that failed cannot be read back to see what was actually sent.
-- A queued instruction is a record of an intention, and an intention that
-- rewrites itself is not one.
--
-- ── Why mapping a PIN pushes by itself ─────────────────────────────────────
-- 0086 argued that closing a day is an action and not a trigger, because only a
-- person knows the day is over. This is the opposite case and gets the opposite
-- answer. There is no judgement in "this person now has PIN 12, and there are
-- three terminals": the moment the mapping exists, every device in the building
-- is wrong until it is told. Waiting for somebody to press Push would mean a
-- teacher whose finger the machine refuses on Monday morning, and no way to
-- tell that from a machine that is broken.
--
-- So the enqueue is a trigger, on both sides of the relationship: mapping a
-- person queues them to every active device, and registering a device queues
-- every mapped person to it. Adding a terminal to a school with 90 staff
-- already enrolled is one form submission.
--
-- ── What a device holds, and what we keep of it ────────────────────────────
-- `biometric_device_users` is the ERP's knowledge of one PIN on one terminal —
-- pushed when we sent it, confirmed when the device said it has it. The two
-- timestamps are separate on purpose. Equal-ish means the terminal agrees with
-- us; a `pushed_at` with no `confirmed_at` behind it is the interesting case,
-- and collapsing them into one "synced" boolean would hide exactly the state
-- somebody needs to see.
--
-- A row survives having no `enrolment_id`, and that is a feature. A PIN the
-- device reports that this ERP has never heard of is the most useful single
-- fact this table can produce: it is either somebody enrolled by hand and never
-- recorded, or it is a finger that opens the gate and belongs to nobody.
--
-- ── On storing the templates ───────────────────────────────────────────────
-- `biometric_credentials.template` holds the actual fingerprint and face data
-- the device sends up. That is a deliberate choice with a real cost, so it is
-- argued rather than assumed.
--
-- Against: this is biometric personal data, the most sensitive category the
-- schema touches, and a school ERP is not a hardened vault.
--
-- For: without it, a terminal that dies takes 400 enrolments with it, and the
-- school re-fingerprints the entire staff and student body — which in practice
-- means they do not, and the register quietly stops being used. It is also the
-- only way one enrolment can reach a second terminal without the person
-- walking to it.
--
-- The compromise is that the template is stored and never leaves the server:
-- `select` on that one column is revoked from `authenticated` below, so it
-- cannot be read by the browser even by mistake, even through `select *` — the
-- query fails instead. Only the service-role client that speaks to the devices
-- can see it. The screens read counts and timestamps, which is all a human
-- needs, and the blob stays where it can do its job without travelling.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* What the terminal tells us about itself                                    */
/* -------------------------------------------------------------------------- */

/**
 * Read off the handshake and the INFO reply rather than typed by a school.
 *
 * All nullable, all "as last reported". A device that has never called in
 * shows nothing, which is honest — the alternative is a form asking an office
 * to copy its own firmware version off a menu, wrongly, once.
 */
alter table public.biometric_devices
  add column if not exists device_name        text,
  add column if not exists firmware           text,
  add column if not exists user_count         integer,
  add column if not exists fingerprint_count  integer,
  add column if not exists face_count         integer,
  add column if not exists last_sync_at       timestamptz;

/* -------------------------------------------------------------------------- */
/* The queue                                                                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.biometric_commands (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  device_id   uuid not null references public.biometric_devices(id) on delete cascade,

  /**
   * The number the device echoes back.
   *
   * ZKTeco's wire format is `C:<id>:<body>` and the terminal returns that id
   * verbatim when it reports the result. It has to be a small integer — several
   * firmware builds truncate anything long — so the uuid above cannot be used
   * for it, and this is the column the reply actually joins on.
   */
  cmd_no      bigint generated always as identity,

  kind        text not null check (kind in (
                'push_user', 'delete_user', 'query_user', 'query_templates',
                'check', 'info', 'clear_users', 'reboot')),

  -- Exactly what the device will be handed. See the header: rebuilding this at
  -- hand-out time would make a queued command mean something different from
  -- what was queued.
  body        text not null,

  device_pin  text,
  -- `set null`, not `cascade`: a delete_user command outlives the mapping that
  -- provoked it, and must — un-mapping somebody is precisely when the terminal
  -- still needs telling.
  enrolment_id uuid references public.biometric_enrolments(id) on delete set null,

  status      text not null default 'pending'
                check (status in ('pending', 'sent', 'done', 'failed')),
  attempts    integer not null default 0,
  sent_at     timestamptz,
  replied_at  timestamptz,

  -- eSSL's `Return=`. 0 is success; everything else is the device's own error
  -- number, kept as the device said it rather than translated, because the
  -- meanings differ per firmware and a wrong translation is worse than a code.
  return_code integer,
  reply       text,

  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now()
);

-- The hand-out query: this device, still waiting, oldest first.
create index if not exists idx_biometric_commands_pending
  on public.biometric_commands (device_id, status, cmd_no);

-- The reply lands by cmd_no alone, which is what the device sends back.
create unique index if not exists idx_biometric_commands_no
  on public.biometric_commands (cmd_no);

create index if not exists idx_biometric_commands_enrolment
  on public.biometric_commands (school_id, enrolment_id);

select public.apply_tenant_rls('biometric_commands', 'attendance');

/* -------------------------------------------------------------------------- */
/* One PIN, on one terminal                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.biometric_device_users (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  device_id     uuid not null references public.biometric_devices(id) on delete cascade,

  -- Nullable on purpose. See the header: a PIN the device holds that the ERP
  -- cannot name is the row worth surfacing, not the row worth dropping.
  enrolment_id  uuid references public.biometric_enrolments(id) on delete set null,
  device_pin    text not null,

  -- As the DEVICE reports them, which is not always what we sent. A name that
  -- came back truncated or a card number added on the keypad is a difference
  -- the office should be able to see.
  name_on_device text,
  privilege     integer,
  card_no       text,
  has_password  boolean not null default false,

  -- Maintained by trigger from `biometric_credentials`. Never written by hand,
  -- for 0085's reason: a count that can disagree with the rows under it gives
  -- two answers to "is her finger enrolled".
  fingerprints  integer not null default 0,
  faces         integer not null default 0,
  palms         integer not null default 0,
  photos        integer not null default 0,

  -- When we last sent them, and when the device last confirmed holding them.
  -- Kept apart: pushed with nothing confirmed behind it is the state that means
  -- something is wrong, and one "synced" flag would erase it.
  pushed_at     timestamptz,
  confirmed_at  timestamptz,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (device_id, device_pin)
);

create index if not exists idx_biometric_device_users_school
  on public.biometric_device_users (school_id, device_id);
create index if not exists idx_biometric_device_users_enrolment
  on public.biometric_device_users (school_id, enrolment_id);

drop trigger if exists trg_biometric_device_users_touch on public.biometric_device_users;
create trigger trg_biometric_device_users_touch before update on public.biometric_device_users
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('biometric_device_users', 'attendance');

/* -------------------------------------------------------------------------- */
/* The templates themselves                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.biometric_credentials (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  device_id    uuid not null references public.biometric_devices(id) on delete cascade,
  device_pin   text not null,

  /**
   * Cards and passwords are deliberately NOT here. They are not templates —
   * they are a number and a secret, they live on `biometric_device_users`
   * beside the name, and mixing them in would mean a "credentials" table where
   * most rows are a blob and two kinds are a plain string in a blob column.
   */
  kind         text not null check (kind in ('fingerprint', 'face', 'palm', 'vein', 'iris', 'photo')),

  -- eSSL's FID / No: which finger, which face slot. Zero for kinds with only
  -- one of them, so the unique key below stays simple.
  finger_index integer not null default 0,

  -- The blob. Revoked from `authenticated` at the bottom of this file — see the
  -- header for why it is kept at all and why it never leaves the server.
  template     text,
  size         integer,
  valid        boolean not null default true,
  version      text,

  captured_at  timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  -- Re-sending the same finger is an update, not a second finger. A device
  -- re-uploads its whole store on CHECK, so this is the ordinary path.
  unique (device_id, device_pin, kind, finger_index)
);

create index if not exists idx_biometric_credentials_pin
  on public.biometric_credentials (school_id, device_id, device_pin);

drop trigger if exists trg_biometric_credentials_touch on public.biometric_credentials;
create trigger trg_biometric_credentials_touch before update on public.biometric_credentials
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('biometric_credentials', 'attendance');

/**
 * The one column the browser may never read.
 *
 * A revoke rather than a convention, because a convention is one `select('*')`
 * away from being untrue. With this in place such a query fails loudly instead
 * of quietly shipping fingerprint data into a page's payload — which is the
 * behaviour worth having, even though it means every reader of this table must
 * name its columns.
 *
 * It has to be done in this order. Postgres will not let a column-level revoke
 * cut a hole in a table-level `select`: the table grant keeps winning and the
 * revoke silently changes nothing, which is the worst of both outcomes — a
 * migration that looks like it protected something. So the table grant goes
 * first and the columns that ARE readable are handed back by name. `template`
 * is simply not on that list, and `anon` gets nothing at all.
 */
revoke select on public.biometric_credentials from authenticated, anon;
grant select (
  id, school_id, device_id, device_pin, kind, finger_index,
  size, valid, version, captured_at, updated_at
) on public.biometric_credentials to authenticated;

/* -------------------------------------------------------------------------- */
/* Queuing a person onto a terminal                                           */
/* -------------------------------------------------------------------------- */

/**
 * Put one mapped person on one device, or on all of them.
 *
 * The name is looked up here rather than passed in, because the caller that
 * matters is a trigger and a trigger has only the enrolment row. Both sides of
 * the mapping are handled — 0086 made `biometric_enrolments` point at a teacher
 * or a child — and the device is told the same thing either way, since a
 * terminal has one flat user list and no idea the distinction exists.
 */
create or replace function public.enqueue_biometric_user(
  p_enrolment uuid,
  p_device    uuid default null,
  p_actor     uuid default null
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_enrol  public.biometric_enrolments%rowtype;
  v_name   text;
  v_device record;
  v_count  integer := 0;
begin
  select * into v_enrol from public.biometric_enrolments where id = p_enrolment;
  if not found then return 0; end if;

  /**
   * The tenant guard, and why it lives inside a helper nobody is meant to call.
   *
   * Postgres grants EXECUTE on a new function to PUBLIC. This one is SECURITY
   * DEFINER because triggers need it to be, which together means PostgREST will
   * happily expose it to any signed-in user — who could then hand it an
   * enrolment id from another school and queue pushes onto that school's
   * terminals. Revoking the grant is not available: the wrapper RPCs below are
   * SECURITY INVOKER on purpose and would lose the right to call it.
   *
   * So the check is here, phrased as "if there is a school in context at all,
   * it must be this one". A signed-in user always has one, so they are pinned
   * to their own. The trigger paths that matter — a service-role client, a
   * migration, `postgres` — have none, and are unaffected.
   */
  if public.current_school_id() is not null
     and v_enrol.school_id <> public.current_school_id() then
    raise exception 'That PIN belongs to another school' using errcode = '42501';
  end if;

  if v_enrol.staff_id is not null then
    select btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))
      into v_name from public.staff where id = v_enrol.staff_id;
  else
    select btrim(coalesce(first_name, '') || ' ' || coalesce(last_name, ''))
      into v_name from public.students where id = v_enrol.student_id;
  end if;

  /**
   * The terminal's name field is short and its display is 8-bit. A name longer
   * than the device can hold comes back cut at a byte boundary, mid-character
   * for anything not ASCII. Cutting it here means the cut is at least
   * deliberate and the same on every device.
   *
   * The fallback matters more than it looks: a person with no name on file
   * would otherwise be pushed as an empty string, and several firmwares reject
   * that silently — one person, on one terminal, mysteriously not enrolled.
   */
  v_name := left(coalesce(nullif(btrim(coalesce(v_name, '')), ''), 'PIN ' || v_enrol.device_pin), 24);

  for v_device in
    select d.id from public.biometric_devices d
     where d.school_id = v_enrol.school_id
       and d.is_active
       and (p_device is null or d.id = p_device)
  loop
    insert into public.biometric_commands
      (school_id, device_id, kind, body, device_pin, enrolment_id, created_by)
    values (
      v_enrol.school_id, v_device.id, 'push_user',
      -- ZKTeco's USERINFO line. `Pri=0` is an ordinary user, `Verify=-1` means
      -- "whatever the device is set to" rather than forcing a method the
      -- hardware may not have.
      'DATA UPDATE USERINFO PIN=' || v_enrol.device_pin ||
        E'\tName=' || v_name ||
        E'\tPri=0' ||
        E'\tPasswd=' ||
        E'\tCard=' ||
        E'\tGrp=1' ||
        E'\tTZ=0000000000000000' ||
        E'\tVerify=-1',
      v_enrol.device_pin, v_enrol.id, p_actor
    );

    -- Our side of the belief, recorded now. `confirmed_at` stays null until the
    -- device says so, which is the whole point of keeping the two apart.
    insert into public.biometric_device_users
      (school_id, device_id, enrolment_id, device_pin, name_on_device, pushed_at)
    values (v_enrol.school_id, v_device.id, v_enrol.id, v_enrol.device_pin, v_name, now())
    on conflict (device_id, device_pin) do update
      set enrolment_id    = excluded.enrolment_id,
          name_on_device  = excluded.name_on_device,
          pushed_at       = now();

    v_count := v_count + 1;
  end loop;

  return v_count;
end $$;

/**
 * Tell every active terminal to forget a PIN.
 *
 * Separate from the function above because it must work when the enrolment is
 * already gone — it is called from an `after delete` trigger, where looking the
 * row up would find nothing.
 */
create or replace function public.enqueue_biometric_removal(
  p_school uuid,
  p_pin    text,
  p_device uuid default null
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_count integer;
begin
  -- Same guard as `enqueue_biometric_user`, and for the same reason — more
  -- urgently here, because this one takes a school id and a small integer
  -- rather than a uuid nobody could guess.
  if public.current_school_id() is not null
     and p_school <> public.current_school_id() then
    raise exception 'That terminal belongs to another school' using errcode = '42501';
  end if;

  insert into public.biometric_commands (school_id, device_id, kind, body, device_pin)
  select p_school, d.id, 'delete_user',
         'DATA DELETE USERINFO PIN=' || p_pin, p_pin
    from public.biometric_devices d
   where d.school_id = p_school
     and d.is_active
     and (p_device is null or d.id = p_device);

  get diagnostics v_count = row_count;

  -- Our belief goes with it. The device may still hold the user until it polls,
  -- but claiming otherwise here would leave a row nobody ever cleans up if the
  -- terminal is never plugged in again.
  delete from public.biometric_device_users u
   where u.school_id = p_school
     and u.device_pin = p_pin
     and (p_device is null or u.device_id = p_device);

  return v_count;
end $$;

/* -------------------------------------------------------------------------- */
/* Both sides of the mapping queue themselves                                 */
/* -------------------------------------------------------------------------- */

/**
 * Mapping a PIN puts that person on every terminal.
 *
 * See the header for why this is a trigger and closing a day is not: there is
 * no judgement here. The moment the mapping exists, every device in the
 * building is out of date, and the only question is whether the office finds
 * out now or when somebody's finger is refused.
 */
create or replace function public.biometric_enrolment_reaches_devices()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    perform public.enqueue_biometric_removal(old.school_id, old.device_pin);
    return old;
  end if;

  /**
   * A PIN that moved is two instructions, not one. Without the removal the
   * terminal keeps a ghost enrolled under the old number — still a valid finger
   * on the door, now belonging to nobody the ERP will recognise, filing punches
   * that get dropped as unmapped.
   */
  if tg_op = 'UPDATE' and old.device_pin is distinct from new.device_pin then
    perform public.enqueue_biometric_removal(old.school_id, old.device_pin);
  end if;

  perform public.enqueue_biometric_user(new.id);
  return new;
end $$;

drop trigger if exists trg_biometric_enrolment_reaches_devices on public.biometric_enrolments;
create trigger trg_biometric_enrolment_reaches_devices
  after insert or update or delete on public.biometric_enrolments
  for each row execute function public.biometric_enrolment_reaches_devices();

/**
 * A terminal that has just been registered is handed the whole roll.
 *
 * The symmetric half. Adding the third device to a school with ninety staff
 * enrolled is one form submission, not ninety trips to the wall — and switching
 * a terminal back on re-pushes, because a device that was off has been missing
 * every mapping made since.
 */
create or replace function public.biometric_device_gets_the_roll()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_enrolment uuid;
begin
  if not new.is_active then return new; end if;
  if tg_op = 'UPDATE' and old.is_active then return new; end if;

  for v_enrolment in
    select id from public.biometric_enrolments where school_id = new.school_id
  loop
    perform public.enqueue_biometric_user(v_enrolment, new.id);
  end loop;

  return new;
end $$;

drop trigger if exists trg_biometric_device_gets_the_roll on public.biometric_devices;
create trigger trg_biometric_device_gets_the_roll
  after insert or update of is_active on public.biometric_devices
  for each row execute function public.biometric_device_gets_the_roll();

/* -------------------------------------------------------------------------- */
/* What the device holds is counted, never typed                              */
/* -------------------------------------------------------------------------- */

/**
 * A template arriving updates the count beside the name.
 *
 * The counts live on `biometric_device_users` so a screen can read one row per
 * person per device instead of aggregating templates it is not allowed to
 * select. Maintained here for 0085's reason: a number that can be written
 * independently of the rows it counts will eventually disagree with them.
 */
create or replace function public.roll_biometric_credentials()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_device uuid;
  v_pin    text;
  v_school uuid;
begin
  if tg_op = 'DELETE' then
    v_device := old.device_id; v_pin := old.device_pin; v_school := old.school_id;
  else
    v_device := new.device_id; v_pin := new.device_pin; v_school := new.school_id;
  end if;

  /**
   * A template can arrive for a PIN nobody pushed — somebody enrolled a finger
   * on the keypad. The row is created rather than the template dropped: that
   * unclaimed PIN is exactly what the office needs to see.
   *
   * Only ever on the way IN. A delete must not create the row it is counting
   * down, and the case that proves it is not the obvious one: removing a device
   * or a school cascades into this table, and an `after delete` trigger that
   * inserts would try to re-add a row pointing at a parent that is mid-delete.
   * The cascade fails, and the school cannot be removed at all.
   */
  if tg_op <> 'DELETE' then
    insert into public.biometric_device_users (school_id, device_id, device_pin, enrolment_id)
    values (v_school, v_device, v_pin,
            (select e.id from public.biometric_enrolments e
              where e.school_id = v_school and e.device_pin = v_pin))
    on conflict (device_id, device_pin) do nothing;
  end if;

  update public.biometric_device_users u
     set fingerprints = c.fingerprints,
         faces        = c.faces,
         palms        = c.palms,
         photos       = c.photos,
         confirmed_at = now()
    from (
      select count(*) filter (where kind = 'fingerprint' and valid) as fingerprints,
             count(*) filter (where kind = 'face' and valid)        as faces,
             count(*) filter (where kind in ('palm', 'vein', 'iris') and valid) as palms,
             count(*) filter (where kind = 'photo')                 as photos
        from public.biometric_credentials
       where device_id = v_device and device_pin = v_pin
    ) c
   where u.device_id = v_device and u.device_pin = v_pin;

  return null;
end $$;

drop trigger if exists trg_roll_biometric_credentials on public.biometric_credentials;
create trigger trg_roll_biometric_credentials
  after insert or update or delete on public.biometric_credentials
  for each row execute function public.roll_biometric_credentials();


/* -------------------------------------------------------------------------- */
/* What the office can ask a terminal to do                                   */
/* -------------------------------------------------------------------------- */

/**
 * Queue a whole-device instruction.
 *
 * ── Why `security invoker`, like `close_attendance_day` ────────────────────
 * The select below is then subject to RLS, so a device id belonging to another
 * school is simply not found — no hand-written tenant check that can drift from
 * the policy it is duplicating. The `can_access` line on top of that is for the
 * message: the insert policy would refuse a view-only user anyway, but it would
 * refuse them with a constraint, and somebody has to be told they need edit
 * rights rather than that the terminal is broken.
 *
 * ── Why only the two harmless verbs ────────────────────────────────────────
 * The protocol also carries `CLEAR DATA` and `REBOOT`. Wiping every fingerprint
 * off a wall-mounted terminal from a web page is not a button that should exist
 * beside "Sync" — it deserves its own confirmation, its own audit line and its
 * own argument. `biometric_commands.kind` allows them so that design has
 * somewhere to land; this function does not.
 */
create or replace function public.queue_biometric_command(p_device uuid, p_kind text)
returns bigint language plpgsql security invoker set search_path = '' as $$
declare
  v_device public.biometric_devices%rowtype;
  v_body   text;
  v_no     bigint;
begin
  select * into v_device from public.biometric_devices where id = p_device;
  if not found then
    raise exception 'That terminal is not one of this school''s' using errcode = '42501';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have edit rights on attendance' using errcode = '42501';
  end if;

  v_body := case p_kind
              -- The device re-uploads everything it holds: users, fingerprints,
              -- faces. This is what "sync now" actually means on this hardware.
              when 'check' then 'CHECK'
              -- The device describes itself — firmware, counts, capacity.
              when 'info'  then 'INFO'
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

grant execute on function public.queue_biometric_command(uuid, text) to authenticated;

/**
 * Send the whole roll to a terminal, or to all of them.
 *
 * The triggers already do this the moment a mapping or a device is created, so
 * this exists for the cases they cannot see: a name corrected in the staff
 * record after the push, a terminal reset by the vendor and handed back empty,
 * a command queue somebody cleared. Re-pushing is safe by construction —
 * `DATA UPDATE USERINFO` writes the same user — so the button is allowed to be
 * blunt.
 *
 * Returns the number of commands queued, so the screen can say "182 queued"
 * rather than "done".
 */
create or replace function public.push_biometric_roll(p_device uuid default null)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_enrol  uuid;
  v_count  integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have edit rights on attendance' using errcode = '42501';
  end if;
  if p_device is not null
     and not exists (select 1 from public.biometric_devices where id = p_device) then
    raise exception 'That terminal is not one of this school''s' using errcode = '42501';
  end if;

  -- Under `security invoker` this read is filtered by the same policy as the
  -- screen, so the loop can only ever cover people the caller may see.
  for v_enrol in
    select id from public.biometric_enrolments where school_id = v_school
  loop
    v_count := v_count + public.enqueue_biometric_user(v_enrol, p_device, auth.uid());
  end loop;

  return v_count;
end $$;

grant execute on function public.push_biometric_roll(uuid) to authenticated;

/**
 * One person: send them again, and ask what the terminals actually hold.
 *
 * The two halves answer different questions and both are needed. The push fixes
 * "she is not on the device"; the queries answer "the ERP says she has no
 * fingerprint — is that true, or did we just never hear about it?" A screen that
 * could only push would keep re-sending a user who was already there while the
 * missing template stayed invisible.
 */
create or replace function public.resync_biometric_person(p_enrolment uuid)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  v_enrol  public.biometric_enrolments%rowtype;
  v_count  integer := 0;
begin
  select * into v_enrol from public.biometric_enrolments where id = p_enrolment;
  if not found then
    raise exception 'That PIN is not one of this school''s' using errcode = '42501';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have edit rights on attendance' using errcode = '42501';
  end if;

  v_count := public.enqueue_biometric_user(p_enrolment, null, auth.uid());

  insert into public.biometric_commands
    (school_id, device_id, kind, body, device_pin, enrolment_id, created_by)
  select v_enrol.school_id, d.id, q.kind, q.body || v_enrol.device_pin,
         v_enrol.device_pin, v_enrol.id, auth.uid()
    from public.biometric_devices d
   cross join (values
                 ('query_user',      'DATA QUERY USERINFO PIN='),
                 -- `FINGERTMP` is the older spelling and the one every eSSL in
                 -- the field understands. Firmware that has moved on answers
                 -- with an error code, which is recorded rather than hidden.
                 ('query_templates', 'DATA QUERY FINGERTMP PIN=')
               ) as q(kind, body)
   where d.school_id = v_enrol.school_id and d.is_active;

  return v_count;
end $$;

grant execute on function public.resync_biometric_person(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

/**
 * What this can and cannot prove.
 *
 * It proves the triggers fire and the queue fills, which is the half that lives
 * in SQL. It cannot prove the half that matters most — that a real terminal's
 * poll is answered in a format its firmware accepts, and that an OPERLOG line
 * off a real device parses into these rows. That path runs over HTTP with no
 * session, through the admin client, and is exercised by `ci:biometric`
 * against a running server. A do-block that passes while that path is broken is
 * a failure mode this repo has already had.
 */
do $$
declare
  v_school  uuid;
  v_staff   uuid;
  v_student uuid;
  v_gate    uuid;
  v_office  uuid;
  v_enrol   uuid;
  v_n       integer;
  v_body    text;
begin
  insert into public.schools (name, code) values ('zz-probe-0090', 'zzp0090')
    returning id into v_school;
  insert into public.staff (school_id, first_name, last_name, status)
    values (v_school, 'Probe', 'Teacher', 'active') returning id into v_staff;
  insert into public.students (school_id, first_name, admission_no, status)
    values (v_school, 'Probe Child', 'ZZP0090-1', 'active') returning id into v_student;

  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0090A', 'Front gate') returning id into v_gate;

  ---------------------------------------------------------------------------
  -- Mapping a PIN queues that person to the device that already exists.
  ---------------------------------------------------------------------------
  insert into public.biometric_enrolments (school_id, staff_id, device_pin)
    values (v_school, v_staff, '12') returning id into v_enrol;

  select count(*) into v_n from public.biometric_commands
   where device_id = v_gate and kind = 'push_user' and device_pin = '12';
  if v_n <> 1 then
    raise exception '0090: mapping a PIN queued % pushes to the gate, not 1', v_n;
  end if;

  -- The queued line carries the name, not just the id, so what was sent stays
  -- readable after the person is renamed.
  select body into v_body from public.biometric_commands
   where device_id = v_gate and device_pin = '12' and kind = 'push_user';
  if v_body not like '%Name=Probe Teacher%' or v_body not like 'DATA UPDATE USERINFO PIN=12%' then
    raise exception '0090: the queued push does not carry a usable USERINFO line: %', v_body;
  end if;

  -- And our side of the belief exists, pushed but not yet confirmed.
  if not exists (
    select 1 from public.biometric_device_users
     where device_id = v_gate and device_pin = '12'
       and pushed_at is not null and confirmed_at is null
  ) then
    raise exception '0090: a pushed person was not recorded as pushed-and-unconfirmed';
  end if;

  ---------------------------------------------------------------------------
  -- A NEW device is handed the roll that already exists.
  ---------------------------------------------------------------------------
  insert into public.biometric_enrolments (school_id, student_id, device_pin)
    values (v_school, v_student, '13');

  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0090B', 'Office') returning id into v_office;

  select count(*) into v_n from public.biometric_commands
   where device_id = v_office and kind = 'push_user';
  if v_n <> 2 then
    raise exception '0090: a new terminal was queued % of the 2 people on the roll', v_n;
  end if;

  -- A child is pushed exactly like a teacher: the terminal has one user list.
  if not exists (
    select 1 from public.biometric_commands
     where device_id = v_office and device_pin = '13' and body like '%Name=Probe Child%'
  ) then
    raise exception '0090: a student enrolment did not reach a new terminal';
  end if;

  ---------------------------------------------------------------------------
  -- Moving a PIN removes the old number as well as adding the new one.
  ---------------------------------------------------------------------------
  update public.biometric_enrolments set device_pin = '14' where id = v_enrol;

  if not exists (
    select 1 from public.biometric_commands
     where device_id = v_gate and kind = 'delete_user' and device_pin = '12'
  ) then
    raise exception '0090: moving a PIN left a ghost enrolled under the old number';
  end if;
  if not exists (
    select 1 from public.biometric_commands
     where device_id = v_gate and kind = 'push_user' and device_pin = '14'
  ) then
    raise exception '0090: moving a PIN did not queue the new number';
  end if;
  if exists (select 1 from public.biometric_device_users
              where device_id = v_gate and device_pin = '12') then
    raise exception '0090: our belief about the old PIN survived the move';
  end if;

  ---------------------------------------------------------------------------
  -- A template arriving counts itself, and re-arriving does not double-count.
  ---------------------------------------------------------------------------
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, size)
  values (v_school, v_gate, '14', 'fingerprint', 0, 'AAAA', 4);
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, size)
  values (v_school, v_gate, '14', 'fingerprint', 1, 'BBBB', 4);
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, size)
  values (v_school, v_gate, '14', 'face', 0, 'CCCC', 4);

  select fingerprints into v_n from public.biometric_device_users
   where device_id = v_gate and device_pin = '14';
  if v_n <> 2 then raise exception '0090: two fingers counted as %', v_n; end if;

  select faces into v_n from public.biometric_device_users
   where device_id = v_gate and device_pin = '14';
  if v_n <> 1 then raise exception '0090: one face counted as %', v_n; end if;

  -- The device re-uploads its whole store on CHECK. The same finger arriving
  -- again is the same finger.
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, size)
  values (v_school, v_gate, '14', 'fingerprint', 0, 'AAAA-again', 10)
  on conflict (device_id, device_pin, kind, finger_index)
    do update set template = excluded.template, size = excluded.size;

  select fingerprints into v_n from public.biometric_device_users
   where device_id = v_gate and device_pin = '14';
  if v_n <> 2 then raise exception '0090: a re-sent finger counted as a new one (%)', v_n; end if;

  -- And the device is now confirmed to hold them, which it was not before.
  if (select confirmed_at from public.biometric_device_users
       where device_id = v_gate and device_pin = '14') is null then
    raise exception '0090: templates arrived without confirming the device holds the person';
  end if;

  ---------------------------------------------------------------------------
  -- A PIN the ERP has never heard of still gets a row.
  ---------------------------------------------------------------------------
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template)
  values (v_school, v_gate, '999', 'fingerprint', 0, 'DDDD');

  if not exists (
    select 1 from public.biometric_device_users
     where device_id = v_gate and device_pin = '999' and enrolment_id is null
          and fingerprints = 1
  ) then
    raise exception '0090: an unclaimed PIN on the device was dropped instead of surfaced';
  end if;

  ---------------------------------------------------------------------------
  -- Un-mapping tells the terminals, and the command outlives the mapping.
  ---------------------------------------------------------------------------
  delete from public.biometric_enrolments where id = v_enrol;

  if not exists (
    select 1 from public.biometric_commands
     where device_id = v_gate and kind = 'delete_user' and device_pin = '14'
  ) then
    raise exception '0090: un-mapping a PIN did not tell the terminals';
  end if;

  -- `on delete set null`, not cascade: the instruction to forget somebody must
  -- survive forgetting them here.
  select count(*) into v_n from public.biometric_commands
   where device_id = v_gate and kind = 'push_user' and device_pin = '14';
  if v_n <> 1 then
    raise exception '0090: the push history vanished with the mapping (% rows)', v_n;
  end if;

  ---------------------------------------------------------------------------
  -- Switching a terminal off stops it being queued; switching it on catches up.
  ---------------------------------------------------------------------------
  update public.biometric_devices set is_active = false where id = v_office;
  delete from public.biometric_commands where device_id = v_office;

  insert into public.biometric_enrolments (school_id, staff_id, device_pin)
    values (v_school, v_staff, '20');

  if exists (select 1 from public.biometric_commands where device_id = v_office) then
    raise exception '0090: a switched-off terminal was queued work';
  end if;

  update public.biometric_devices set is_active = true where id = v_office;

  select count(*) into v_n from public.biometric_commands
   where device_id = v_office and kind = 'push_user';
  if v_n < 2 then
    raise exception '0090: switching a terminal back on did not catch it up (% queued)', v_n;
  end if;

  ---------------------------------------------------------------------------
  -- The template blob cannot be read by a signed-in browser.
  ---------------------------------------------------------------------------
  if has_column_privilege('authenticated', 'public.biometric_credentials', 'template', 'select') then
    raise exception '0090: fingerprint templates are readable by authenticated clients';
  end if;
  if not has_column_privilege('authenticated', 'public.biometric_credentials', 'kind', 'select') then
    raise exception '0090: the revoke took the whole table, not just the blob';
  end if;

  ---------------------------------------------------------------------------
  -- The definer helpers refuse to work across schools.
  --
  -- Asserted against the catalogue rather than by behaviour: proving it needs a
  -- signed-in JWT, and `current_school_id()` is null in a migration. What can be
  -- proved here is that the guard was not dropped in an edit — which is the way
  -- this particular hole would reopen.
  ---------------------------------------------------------------------------
  for v_body in
    select prosrc from pg_proc
     where proname in ('enqueue_biometric_user', 'enqueue_biometric_removal')
       and pronamespace = 'public'::regnamespace
  loop
    if v_body not like '%current_school_id()%' then
      raise exception '0090: a definer helper lost its cross-school guard';
    end if;
  end loop;

  ---------------------------------------------------------------------------
  -- The three things a screen calls exist and are callable by a signed-in user.
  ---------------------------------------------------------------------------
  if not has_function_privilege('authenticated', 'public.queue_biometric_command(uuid, text)', 'execute')
     or not has_function_privilege('authenticated', 'public.push_biometric_roll(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.resync_biometric_person(uuid)', 'execute') then
    raise exception '0090: the terminal actions are not callable from the app';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0090: device sync — queue, push, template roll-up and blob shielding verified';
end $$;

notify pgrst, 'reload schema';
