-- =============================================================================
-- 0265 — One finger per person. A face as well, if they want one.
--
-- ── The rule a school actually asked for ───────────────────────────────────
-- Somebody may be recognised by their FACE and by their FINGER, and the two
-- together are a convenience worth having: the terminal by the gate reads a
-- face in the rain, the office unit reads a finger when the light is bad, and
-- the phone (0174) covers the driver who never walks past either. What a person
-- may NOT hold is a drawerful of fingers. One finger, enrolled once, is the
-- whole of their fingerprint identity.
--
-- ── Why that is worth enforcing rather than asking for ─────────────────────
-- Nothing on an eSSL terminal stops a second finger. The keypad offers "enrol"
-- to anybody standing in front of it who knows the number, and the usual way a
-- person ends up with four is entirely innocent — the first attempt did not
-- read well, so they tried again with the other hand, and nobody deleted
-- anything. The result is a device holding four templates for one employee: a
-- fuller matching set, a slower 1:N search on every punch, and four things to
-- revoke on the day they leave instead of one.
--
-- The office cannot see any of that from the wall. It arrives here, unasked,
-- over OPERLOG — which is exactly why this belongs in the ingest path rather
-- than in a form somebody has to remember to open.
--
-- ── What this does NOT touch ───────────────────────────────────────────────
-- Faces, palms, veins, iris, photographs. The cap is on `kind = 'fingerprint'`
-- alone, because that is the credential a person can trivially hold ten of. A
-- second face is not something a terminal will enrol without being made to.
--
-- Nor does it touch a school that has not opted in. Like every trigger in 0264,
-- the enforcement reads `biometric_sync_settings` first and returns when there
-- is no row — a school that has never opened the terminals screen does not have
-- fingerprints deleted off its hardware by a migration.
--
-- ── Why the surplus is deleted here as well as on the device ───────────────
-- `biometric_credentials` is a MIRROR of what the hardware holds, so the two
-- have to be moved together or the screen goes on reporting a finger that is
-- being removed. Queueing the delete and dropping our copy in the same
-- transaction is optimistic, and deliberately so: if the terminal refuses the
-- command, its next CHECK re-uploads the template, our copy comes back, and the
-- trigger below fires again on the insert. The disagreement is self-healing in
-- the direction of the device, which is the only direction that can be true.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* The instruction                                                            */
/* -------------------------------------------------------------------------- */

/**
 * `delete_template` joins the list.
 *
 * Dropped and re-added by name rather than edited, exactly as 0096 did — a
 * check constraint has no ALTER, and re-adding under the same name leaves a
 * database that ran neither 0090 nor 0096 with one constraint rather than two.
 */
alter table public.biometric_commands drop constraint if exists biometric_commands_kind_check;
alter table public.biometric_commands add constraint biometric_commands_kind_check
  check (kind in (
    'push_user', 'delete_user', 'query_user', 'query_templates',
    'check', 'info', 'clear_users', 'reboot',
    'push_template', 'delete_template'
  ));


/* -------------------------------------------------------------------------- */
/* The option                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * How many fingers one person may hold, and whether we act on it.
 *
 * The limit is a number rather than a boolean because a school with a hall
 * terminal on a rough sensor has a real reason to allow two — one hand for when
 * the other is carrying something. It defaults to 1, which is the rule as
 * stated, and it is bounded at 10 because that is how many fingers the firmware
 * will store per user anyway.
 *
 * `enforce_fingerprint_limit` is separate from the number so a school can watch
 * before it cuts. Off, the screens still count who is over the limit and the
 * button still works when pressed; nothing is deleted on its own.
 */
alter table public.biometric_sync_settings
  add column if not exists fingerprint_limit smallint not null default 1;

alter table public.biometric_sync_settings
  add column if not exists enforce_fingerprint_limit boolean not null default true;

alter table public.biometric_sync_settings
  drop constraint if exists biometric_sync_settings_fingerprint_limit_check;
alter table public.biometric_sync_settings
  add constraint biometric_sync_settings_fingerprint_limit_check
  check (fingerprint_limit between 1 and 10);

comment on column public.biometric_sync_settings.fingerprint_limit is
  'How many fingerprints one person may hold on a terminal. 1 by design; a face is counted separately and is never capped by this.';
comment on column public.biometric_sync_settings.enforce_fingerprint_limit is
  'On: a surplus finger is queued for deletion the moment a terminal reports it. Off: it is counted and shown, and nothing is removed until somebody presses the button.';


/* -------------------------------------------------------------------------- */
/* Trimming                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Take one person on one terminal down to the limit.
 *
 * ── Which finger stays ─────────────────────────────────────────────────────
 * The one captured FIRST. That is the finger the person has been punching with
 * since they enrolled, and it is the one their muscle memory reaches for; a
 * rule that kept the newest would silently retire a working finger every time
 * somebody re-enrolled at the keypad. Ties — every template in a single OPERLOG
 * upload carries the same timestamp — fall to the finger index, so a batch is
 * trimmed the same way twice.
 *
 * ── Why `p_force` exists ───────────────────────────────────────────────────
 * The trigger honours the school's `enforce_fingerprint_limit` switch. The
 * button on the screen does not, because pressing a button labelled "remove the
 * extra fingers" IS the decision, and refusing it on the grounds that automatic
 * enforcement is switched off would be answering a question nobody asked.
 *
 * Security definer: it is called from a trigger that fires on writes made by
 * the ingest route under the service role, and from the invoker-facing function
 * below. Both need it to reach the queue regardless of who is at the other end,
 * and every row it touches is scoped by the `p_school` it was handed.
 */
create or replace function public.trim_surplus_fingerprints(
  p_school uuid,
  p_device uuid,
  p_pin    text,
  p_force  boolean default false
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit   smallint;
  v_enforce boolean;
  v_removed integer := 0;
begin
  select s.fingerprint_limit, s.enforce_fingerprint_limit
    into v_limit, v_enforce
    from public.biometric_sync_settings s
   where s.school_id = p_school;

  /**
   * No settings row means the school has never opted into any of this, and a
   * migration that started deleting fingerprints off unconfigured hardware
   * would be the worst possible way to introduce a policy. See 0264's header —
   * the row's absence is the opt-out, and it is honoured here too.
   */
  if v_limit is null then
    return 0;
  end if;
  if not coalesce(v_enforce, true) and not p_force then
    return 0;
  end if;

  with ranked as (
    select c.id,
           c.finger_index,
           row_number() over (order by c.captured_at, c.finger_index, c.id) as position
      from public.biometric_credentials c
     where c.school_id = p_school
       and c.device_id = p_device
       and c.device_pin = p_pin
       and c.kind = 'fingerprint'
       -- A template the device has flagged bad is not one of their fingers. It
       -- is also not counted by 0090's roll-up, and the two have to agree or
       -- the screen would show one finger and this would remove it.
       and c.valid
  ),
  surplus as (
    select id, finger_index from ranked where position > v_limit
  ),
  /**
   * A data-modifying CTE, which Postgres runs exactly once whether or not
   * anything references it. The queue insert and the local delete therefore
   * happen against the same snapshot of `surplus` — which is the point, because
   * computing the surplus twice around a delete would queue removals for
   * fingers that had already gone.
   */
  queued as (
    insert into public.biometric_commands
      (school_id, device_id, kind, body, device_pin, enrolment_id, created_by)
    select p_school,
           p_device,
           'delete_template',
           -- The firmware's own spelling. `FID` is the finger slot, and the
           -- command is silently harmless against a slot already empty.
           'DATA DELETE FINGERTMP PIN=' || p_pin || E'\tFID=' || s.finger_index,
           p_pin,
           (select e.id from public.biometric_enrolments e
             where e.school_id = p_school and e.device_pin = p_pin),
           (select auth.uid())
      from surplus s
    returning 1
  )
  delete from public.biometric_credentials c
   using surplus s
   where c.id = s.id;

  get diagnostics v_removed = row_count;
  return v_removed;
end;
$$;

revoke all on function public.trim_surplus_fingerprints(uuid, uuid, text, boolean) from public;

/**
 * The trigger, on the way in.
 *
 * A surplus finger does not arrive through a form — it arrives over OPERLOG
 * from a device somebody enrolled at, minutes or days after the fact. Catching
 * it at the insert is what makes the rule true without anybody watching for it.
 *
 * `after` rather than `before`, and per row: the whole batch is visible by the
 * time an after-row trigger fires, so the first invocation of a three-finger
 * upload trims all of it and the two behind it find nothing left to do.
 *
 * Security definer so the trigger can reach `trim_surplus_fingerprints`
 * whatever the writer's grants are — the ingest route writes as the service
 * role, but a restore or a hand correction may not.
 */
create or replace function public.enforce_one_fingerprint()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.kind = 'fingerprint' and new.valid then
    perform public.trim_surplus_fingerprints(
      new.school_id, new.device_id, new.device_pin
    );
  end if;
  return null;
end;
$$;

/**
 * Insert and update only. The trim itself deletes, and a trigger that also
 * fired on delete would re-enter its own work for no gain — the surplus is
 * already gone by then.
 */
drop trigger if exists trg_enforce_one_fingerprint on public.biometric_credentials;
create trigger trg_enforce_one_fingerprint
  after insert or update of kind, valid on public.biometric_credentials
  for each row execute function public.enforce_one_fingerprint();


/* -------------------------------------------------------------------------- */
/* The button                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Bring the whole school — or one terminal — down to the limit.
 *
 * This is what clears a backlog: every school running these devices before
 * today has people holding three fingers, and no trigger will ever see those,
 * because they arrived before there was a trigger. They are trimmed when
 * somebody presses this, or on the next full CHECK from the terminal that holds
 * them, whichever comes first.
 *
 * Security definer with the grant checked by hand, rather than invoker: the
 * work is done by a definer function that RLS does not constrain, so the tenant
 * scope has to be stated here — `current_school_id()` — and the permission has
 * to be asked for rather than inferred from a policy that is not in the path.
 */
create or replace function public.enforce_fingerprint_limit(p_device uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_school uuid := public.current_school_id();
  v_limit  smallint;
  v_total  integer := 0;
  r        record;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have permission to change the terminals'
      using errcode = '42501';
  end if;

  select s.fingerprint_limit into v_limit
    from public.biometric_sync_settings s where s.school_id = v_school;
  -- Unconfigured schools are left alone here too, and the screen never offers
  -- the button to one: it lives inside the rule card, which does not exist
  -- until the rule does.
  if v_limit is null then
    return 0;
  end if;

  if p_device is not null and not exists (
    select 1 from public.biometric_devices d
     where d.id = p_device and d.school_id = v_school
  ) then
    raise exception 'That terminal is not one of this school''s' using errcode = '42501';
  end if;

  for r in
    select c.device_id, c.device_pin
      from public.biometric_credentials c
     where c.school_id = v_school
       and c.kind = 'fingerprint'
       and c.valid
       and (p_device is null or c.device_id = p_device)
     group by c.device_id, c.device_pin
    having count(*) > v_limit
  loop
    v_total := v_total + public.trim_surplus_fingerprints(
      v_school, r.device_id, r.device_pin, true
    );
  end loop;

  return v_total;
end;
$$;

grant execute on function public.enforce_fingerprint_limit(uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* Who is over the limit, for the screens                                     */
/* -------------------------------------------------------------------------- */

/**
 * One row per person holding more fingers than they are allowed, anywhere.
 *
 * Read by the terminals screen so it can say "three fingers, two too many"
 * against a name, which is the sentence that makes somebody press the button.
 * Counted as the MAXIMUM across terminals rather than the sum, for the reason
 * `EnrolmentRow` gives: the same two fingers on three devices is two fingers.
 *
 * A view rather than a function so PostgREST can filter it, and `security_
 * invoker` so it is the caller's RLS on `biometric_credentials` that scopes it
 * rather than the view owner's — a view without that setting is a hole in
 * exactly the shape of the table behind it.
 */
create or replace view public.biometric_finger_surplus
with (security_invoker = true) as
  select c.school_id,
         c.device_pin,
         max(c.per_device)                          as fingerprints,
         max(c.per_device) - min(s.fingerprint_limit) as surplus
    from (
      select school_id, device_id, device_pin, count(*) as per_device
        from public.biometric_credentials
       where kind = 'fingerprint' and valid
       group by school_id, device_id, device_pin
    ) c
    join public.biometric_sync_settings s on s.school_id = c.school_id
   group by c.school_id, c.device_pin
  having max(c.per_device) > min(s.fingerprint_limit);

grant select on public.biometric_finger_surplus to authenticated;


/* -------------------------------------------------------------------------- */
/* Does it work                                                               */
/* -------------------------------------------------------------------------- */

/**
 * What this proves: a second finger is removed and its removal queued to the
 * terminal, a face alongside the finger is left completely alone, the school
 * that never opted in is untouched, a school that opted out of enforcement
 * keeps both fingers until the button is pressed, and the button then trims a
 * backlog the trigger never saw.
 *
 * What it cannot prove is that an eSSL terminal honours the line we queued.
 * That runs over HTTP against real hardware and is `ci:biometric`.
 */
do $$
declare
  v_school uuid;
  v_staff  uuid;
  v_gate   uuid;
  v_n      integer;
begin
  insert into public.schools (name, code) values ('zz-probe-0265', 'zzp0265')
    returning id into v_school;

  insert into public.staff (school_id, first_name, last_name, status)
    values (v_school, 'Probe', 'Finger', 'active') returning id into v_staff;

  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0265A', 'Front gate') returning id into v_gate;

  insert into public.biometric_enrolments (school_id, staff_id, device_pin)
    values (v_school, v_staff, '1');

  -- ── No settings row: nothing may be removed ─────────────────────────────
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, captured_at)
  values
    (v_school, v_gate, '1', 'fingerprint', 0, 'aaa', now() - interval '2 days'),
    (v_school, v_gate, '1', 'fingerprint', 1, 'bbb', now() - interval '1 day');

  select count(*) into v_n from public.biometric_credentials
   where school_id = v_school and kind = 'fingerprint';
  if v_n <> 2 then
    raise exception '0265: a school with no rule had a finger removed (% left)', v_n;
  end if;

  -- ── Opted in, enforcement off: still nothing removed ────────────────────
  insert into public.biometric_sync_settings
    (school_id, enforce_fingerprint_limit) values (v_school, false);

  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, captured_at)
  values (v_school, v_gate, '1', 'fingerprint', 2, 'ccc', now());

  select count(*) into v_n from public.biometric_credentials
   where school_id = v_school and kind = 'fingerprint';
  if v_n <> 3 then
    raise exception '0265: enforcement is off and % finger(s) survived, expected 3', v_n;
  end if;

  -- And the surplus is visible while it is tolerated, which is the whole point
  -- of being able to watch before cutting.
  select surplus into v_n from public.biometric_finger_surplus
   where school_id = v_school and device_pin = '1';
  if coalesce(v_n, 0) <> 2 then
    raise exception '0265: expected 2 surplus fingers reported, got %', v_n;
  end if;

  -- ── The button trims the backlog ────────────────────────────────────────
  -- `enforce_fingerprint_limit` is the caller-facing wrapper and asks
  -- `can_access`, which has no answer without a session. The work it delegates
  -- is what is being proved, so the helper is called here directly.
  v_n := public.trim_surplus_fingerprints(v_school, v_gate, '1', true);
  if v_n <> 2 then
    raise exception '0265: the sweep removed % finger(s), expected 2', v_n;
  end if;

  select count(*) into v_n from public.biometric_credentials
   where school_id = v_school and kind = 'fingerprint';
  if v_n <> 1 then
    raise exception '0265: % finger(s) left after the sweep, expected 1', v_n;
  end if;

  -- The oldest one stayed — the finger they have been punching with.
  select finger_index into v_n from public.biometric_credentials
   where school_id = v_school and kind = 'fingerprint';
  if v_n <> 0 then
    raise exception '0265: the sweep kept finger %, expected the first one', v_n;
  end if;

  -- Both removals were queued to the terminal, not merely forgotten here.
  select count(*) into v_n from public.biometric_commands
   where school_id = v_school and kind = 'delete_template';
  if v_n <> 2 then
    raise exception '0265: % removal(s) queued to the device, expected 2', v_n;
  end if;

  -- ── Enforcement on: the next finger is trimmed on arrival ───────────────
  update public.biometric_sync_settings
     set enforce_fingerprint_limit = true where school_id = v_school;

  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, captured_at)
  values (v_school, v_gate, '1', 'fingerprint', 5, 'ddd', now());

  select count(*) into v_n from public.biometric_credentials
   where school_id = v_school and kind = 'fingerprint';
  if v_n <> 1 then
    raise exception '0265: a second finger survived the trigger (% held)', v_n;
  end if;

  -- ── A face is not a finger ──────────────────────────────────────────────
  insert into public.biometric_credentials
    (school_id, device_id, device_pin, kind, finger_index, template, captured_at)
  values (v_school, v_gate, '1', 'face', 50, 'eee', now());

  select count(*) into v_n from public.biometric_credentials
   where school_id = v_school and device_pin = '1' and kind = 'face';
  if v_n <> 1 then
    raise exception '0265: the face was removed alongside the fingers';
  end if;

  -- And 0090's roll-up agrees: one finger, one face, both usable.
  select fingerprints into v_n from public.biometric_device_users
   where device_id = v_gate and device_pin = '1';
  if v_n <> 1 then
    raise exception '0265: the device row reports % fingerprint(s), expected 1', v_n;
  end if;
  select faces into v_n from public.biometric_device_users
   where device_id = v_gate and device_pin = '1';
  if v_n <> 1 then
    raise exception '0265: the device row reports % face(s), expected 1', v_n;
  end if;

  -- `purge_school` rather than a delete: this school has rows in tables that
  -- refuse a plain delete, and 0128 exists for exactly this.
  perform public.purge_school(v_school);

  raise notice '0265 verified: one finger per person, the face is untouched, and an unconfigured school is left alone.';
end $$;
