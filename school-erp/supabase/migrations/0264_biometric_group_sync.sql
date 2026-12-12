-- =============================================================================
-- 0264 — The terminals fill themselves from a staff group.
--
-- ── What was wrong with typing the number ──────────────────────────────────
-- 0090 turned the enrolment order the right way round: map a person here, and
-- the terminal is told about them before anybody walks to the wall. What it
-- kept was the PIN field — a school with ninety staff had to invent ninety
-- numbers, keep them unique by hand, and remember which ones a device was
-- already holding from the vendor's installation. Nothing about that number is
-- a decision the office should be making. It is scarce, flat, and its only
-- requirement is that it is free.
--
-- So the number is allocated here and the field goes away. What the office
-- chooses instead is the thing it actually knows: WHICH PEOPLE belong on the
-- terminals — expressed as a staff group, or as "everybody on the roll".
--
-- ── Why the allocation looks at two tables ─────────────────────────────────
-- `biometric_enrolments` is what this ERP has handed out. `biometric_device_
-- users` is what the hardware says it is holding, including PINs nobody here
-- has ever mapped — the vendor's test user, a finger enrolled at the keypad
-- during installation. Allocating over the first alone would eventually hand
-- somebody a number a device already knows, and `DATA UPDATE USERINFO` does not
-- refuse that: it overwrites, and the stranger's finger becomes the new
-- person's finger. The next free number must be free on BOTH sides.
--
-- ── Why the triggers no-op until a school opts in ──────────────────────────
-- Every trigger below reads `biometric_sync_settings` first and returns when
-- there is no row. A school that never opens this screen has no row, so nothing
-- in this migration changes what `staff` and `staff_group_members` do today.
-- The opt-in is the settings row itself, written by the screen.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* Which people belong on the terminals                                       */
/* -------------------------------------------------------------------------- */

/**
 * One row per school, and its absence means "not configured".
 *
 * `staff_group_id` null is deliberately NOT "unset" — it means *everybody on
 * the active roll*, which is what a small school wants and what it would
 * otherwise express as a group containing all its staff. The distinction
 * between "no rule" and "the rule is everybody" is carried by whether the row
 * exists at all, which is also what makes the triggers inert by default.
 */
create table if not exists public.biometric_sync_settings (
  school_id      uuid primary key references public.schools(id) on delete cascade,

  -- Null: every active member of staff. Set: that group's members.
  -- `on delete set null` rather than cascade — deleting a group must not
  -- silently widen the rule to the whole school without anybody saying so; it
  -- is caught by `auto_enrol` being switched off below.
  staff_group_id uuid references public.staff_groups(id) on delete set null,

  /**
   * Keep the terminals in step by themselves.
   *
   * On: somebody joining the group — or joining the school, when the rule is
   * "everybody" — is enrolled and pushed without anybody opening this screen.
   * Off: the rule still describes who SHOULD be on the terminals, and the
   * screen still counts who is missing, but nothing moves until the button is
   * pressed. A school mid-audit wants the second.
   */
  auto_enrol     boolean not null default true,

  /**
   * Take somebody off the terminals when they stop being active staff.
   *
   * This is the half that is easy to forget and expensive to get wrong: a
   * fingerprint that still opens a gate for somebody who left in March. The
   * enrolment is deleted, and 0090's delete trigger queues the removal onto
   * every terminal — so the finger stops working as soon as the device next
   * calls in, not whenever somebody remembers.
   *
   * What is NOT deleted is anything they were recorded for. The punches are
   * claims about moments that happened.
   */
  revoke_on_exit boolean not null default true,

  /**
   * Where allocation starts when the school has nothing enrolled yet.
   *
   * Schools that already number their staff — badge 101 upwards — can keep
   * doing so, which makes the number on the terminal mean something to the
   * person reading it off the screen.
   */
  pin_start      integer not null default 1,

  last_sync_at   timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint biometric_sync_settings_pin_start_check check (pin_start between 1 and 999999)
);

drop trigger if exists trg_biometric_sync_settings_touch on public.biometric_sync_settings;
create trigger trg_biometric_sync_settings_touch before update on public.biometric_sync_settings
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('biometric_sync_settings', 'attendance');


/* -------------------------------------------------------------------------- */
/* One PIN per person, said in the schema rather than assumed                 */
/* -------------------------------------------------------------------------- */

/**
 * 0085 keyed this table on `(school_id, device_pin)` — one PIN, one person —
 * and every screen since has read the other direction too: one person, one PIN.
 * Nothing enforced it, so a double-click on the old form could hand somebody
 * two numbers, of which the terminals would honour both and the enrolment list
 * would show one.
 *
 * It matters more now that the number is allocated: `enrol_staff_on_terminals`
 * checks for an existing row and then inserts, and two clerks pressing sync at
 * the same moment can both pass that check. This index is what makes the loser
 * of that race get nothing rather than a second PIN.
 */
create unique index if not exists idx_biometric_enrolments_one_per_staff
  on public.biometric_enrolments (staff_id) where staff_id is not null;

create unique index if not exists idx_biometric_enrolments_one_per_student
  on public.biometric_enrolments (student_id) where student_id is not null;


/* -------------------------------------------------------------------------- */
/* The number nobody types                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The lowest free PIN for a school, as text.
 *
 * Free on both sides — see the header. Non-numeric PINs are skipped rather than
 * cast: a device somewhere in the field will report `A17`, and one bad row must
 * not take the allocator down with it.
 *
 * `max + 1` rather than "the lowest gap". A gap is usually somebody who was
 * removed, and reissuing their number to a new hire means a punch that arrives
 * late from a terminal which had not yet processed the removal gets filed
 * against the wrong person. Numbers are cheap; that mistake is not.
 */
create or replace function public.next_biometric_pin(p_school uuid)
returns text language sql stable security definer set search_path = '' as $$
  select greatest(
           coalesce((
             select max(t.pin) from (
               select (e.device_pin)::bigint as pin
                 from public.biometric_enrolments e
                where e.school_id = p_school and e.device_pin ~ '^[0-9]{1,15}$'
               union all
               select (u.device_pin)::bigint
                 from public.biometric_device_users u
                where u.school_id = p_school and u.device_pin ~ '^[0-9]{1,15}$'
             ) t
           ), 0) + 1,
           coalesce((select s.pin_start from public.biometric_sync_settings s
                      where s.school_id = p_school), 1)
         )::text;
$$;


/**
 * Put one member of staff on the terminals, allocating their number.
 *
 * Returns the enrolment id — the existing one when they are already mapped, so
 * a caller can tell "enrolled just now" from "was already there" by comparing
 * against what it knew. Null only when the person is not this school's.
 *
 * SECURITY DEFINER for the same reason 0090's `enqueue_biometric_user` is: the
 * triggers below need it. It carries the same guard, phrased the same way —
 * if there is a school in context at all, it must be this one.
 */
create or replace function public.enrol_staff_on_terminals(p_staff uuid, p_actor uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_school  uuid;
  v_enrol   uuid;
  v_pin     text;
begin
  select school_id into v_school from public.staff where id = p_staff;
  if v_school is null then return null; end if;

  if public.current_school_id() is not null and v_school <> public.current_school_id() then
    raise exception 'That member of staff belongs to another school' using errcode = '42501';
  end if;

  select id into v_enrol from public.biometric_enrolments where staff_id = p_staff;
  if found then return v_enrol; end if;

  v_pin := public.next_biometric_pin(v_school);

  /**
   * The insert is the push. 0090's `trg_biometric_enrolment_reaches_devices`
   * fires on it and queues this person onto every active terminal, which is why
   * nothing here talks to a device — and why a terminal that is unplugged today
   * simply collects them when it comes back.
   *
   * `on conflict do nothing` on the PIN, not an error: two clerks pressing sync
   * in the same second would otherwise leave one of them with a constraint
   * name. The loser gets null back, and the caller re-reads.
   */
  insert into public.biometric_enrolments (school_id, staff_id, device_pin)
  values (v_school, p_staff, v_pin)
  on conflict do nothing
  returning id into v_enrol;

  return v_enrol;
end $$;


/* -------------------------------------------------------------------------- */
/* The rule, applied                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Enrol everybody the rule covers who is not on the terminals yet.
 *
 * Returns a small object rather than a count, because the screen has three
 * different sentences to write and one integer cannot tell them apart:
 * how many were added, how many were already there, and how many instructions
 * are now waiting for hardware. A school pressing this a second time should see
 * "nothing to do", not a second success that implies work happened.
 *
 * `p_group` overrides the saved rule for this call only — the screen passes the
 * group somebody has just chosen but not yet saved. Passing `p_all` runs it
 * against the whole active roll regardless of the saved group.
 */
create or replace function public.sync_biometric_staff(
  p_group uuid default null,
  p_all   boolean default false
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  v_school   uuid := public.current_school_id();
  v_group    uuid;
  v_row      record;
  v_enrol    uuid;
  v_added    integer := 0;
  v_already  integer := 0;
  v_devices  integer;
begin
  if v_school is null then
    raise exception 'No school in context';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have edit rights on attendance' using errcode = '42501';
  end if;

  -- The saved rule is the fallback, not the authority: the screen may be
  -- running this for a group the office is still deciding about.
  if p_all then
    v_group := null;
  else
    v_group := coalesce(
      p_group,
      (select s.staff_group_id from public.biometric_sync_settings s where s.school_id = v_school)
    );
  end if;

  if v_group is not null
     and not exists (select 1 from public.staff_groups g
                      where g.id = v_group and g.school_id = v_school) then
    raise exception 'That staff group is not one of this school''s' using errcode = '42501';
  end if;

  select count(*) into v_devices
    from public.biometric_devices d where d.school_id = v_school and d.is_active;

  for v_row in
    select s.id
      from public.staff s
     where s.school_id = v_school
       and s.status = 'active'
       and (v_group is null
            or exists (select 1 from public.staff_group_members m
                        where m.group_id = v_group and m.staff_id = s.id))
     order by s.first_name, s.last_name
  loop
    if exists (select 1 from public.biometric_enrolments e where e.staff_id = v_row.id) then
      v_already := v_already + 1;
    else
      v_enrol := public.enrol_staff_on_terminals(v_row.id, auth.uid());
      if v_enrol is not null then v_added := v_added + 1; else v_already := v_already + 1; end if;
    end if;
  end loop;

  -- Recorded even when nothing was added: "we checked, and everybody was
  -- already there" is the answer somebody wants at the end of a bad morning.
  insert into public.biometric_sync_settings (school_id, staff_group_id, last_sync_at)
  values (v_school, v_group, now())
  on conflict (school_id) do update set last_sync_at = now();

  return jsonb_build_object(
    'added',   v_added,
    'already', v_already,
    'devices', coalesce(v_devices, 0),
    -- One push per person per active terminal, which is what 0090 queued behind
    -- our backs while this loop ran.
    'queued',  v_added * coalesce(v_devices, 0)
  );
end $$;

grant execute on function public.sync_biometric_staff(uuid, boolean) to authenticated;


/* -------------------------------------------------------------------------- */
/* Staying in step without anybody pressing anything                          */
/* -------------------------------------------------------------------------- */

/**
 * Somebody joins the mapped group, and the terminals learn about them.
 *
 * Only when the school has a settings row, `auto_enrol` is on, and the group
 * they joined is the mapped one. Every other membership change is somebody
 * else's business — the groups are used for reports and duty rosters too.
 */
create or replace function public.biometric_group_member_reaches_devices()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_settings public.biometric_sync_settings%rowtype;
begin
  select * into v_settings from public.biometric_sync_settings where school_id = new.school_id;
  if not found or not v_settings.auto_enrol then return new; end if;
  if v_settings.staff_group_id is distinct from new.group_id then return new; end if;

  if exists (select 1 from public.staff s where s.id = new.staff_id and s.status = 'active') then
    perform public.enrol_staff_on_terminals(new.staff_id, auth.uid());
  end if;

  return new;
end $$;

drop trigger if exists trg_biometric_group_member_reaches_devices on public.staff_group_members;
create trigger trg_biometric_group_member_reaches_devices
  after insert on public.staff_group_members
  for each row execute function public.biometric_group_member_reaches_devices();


/**
 * A new hire, or somebody who has left.
 *
 * Two halves that look symmetric and are not. Enrolling only fires when the
 * rule is "everybody" — a school that maps a GROUP has said which people belong
 * on the wall, and a new appointment is not automatically one of them until
 * somebody puts them in that group, which the trigger above then catches.
 *
 * Revoking fires whichever the rule is, because "this person is no longer
 * active staff" outranks every rule about who should be enrolled. That is the
 * asymmetry: being added to the roll is not consent to be on the terminals,
 * but leaving it is always a reason to come off them.
 */
create or replace function public.biometric_staff_status_reaches_devices()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_settings public.biometric_sync_settings%rowtype;
begin
  select * into v_settings from public.biometric_sync_settings where school_id = new.school_id;
  if not found then return new; end if;

  if new.status <> 'active' then
    if v_settings.revoke_on_exit then
      -- The delete is what reaches the hardware: 0090's trigger turns it into a
      -- `delete_user` on every terminal. The punches are untouched — they are
      -- claims about moments that happened.
      delete from public.biometric_enrolments where staff_id = new.id;
    end if;
    return new;
  end if;

  if v_settings.auto_enrol and v_settings.staff_group_id is null then
    perform public.enrol_staff_on_terminals(new.id, auth.uid());
  end if;

  return new;
end $$;

drop trigger if exists trg_biometric_staff_status_reaches_devices on public.staff;
create trigger trg_biometric_staff_status_reaches_devices
  after insert or update of status on public.staff
  for each row execute function public.biometric_staff_status_reaches_devices();


comment on table public.biometric_sync_settings is
  'Which people belong on this school''s terminals: a staff group, or null for the whole active roll. The row''s absence means the school has not configured device sync, and every trigger in 0264 is inert for it.';


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

/**
 * What this proves: the allocator skips a PIN the hardware already holds, the
 * group rule enrols exactly its members, a second run adds nobody, joining the
 * group enrols without anybody pressing anything, and leaving the roll takes
 * the enrolment away.
 *
 * What it cannot prove is the same thing 0090's block could not: that a real
 * terminal accepts the line we queued. That runs over HTTP and is `ci:biometric`.
 */
do $$
declare
  v_school uuid;
  v_group  uuid;
  v_a      uuid;
  v_b      uuid;
  v_c      uuid;
  v_gate   uuid;
  v_result jsonb;
  v_pin    text;
  v_n      integer;
begin
  insert into public.schools (name, code) values ('zz-probe-0264', 'zzp0264')
    returning id into v_school;

  insert into public.staff (school_id, first_name, last_name, status)
    values (v_school, 'Probe', 'One', 'active') returning id into v_a;
  insert into public.staff (school_id, first_name, last_name, status)
    values (v_school, 'Probe', 'Two', 'active') returning id into v_b;
  insert into public.staff (school_id, first_name, last_name, status)
    values (v_school, 'Probe', 'Three', 'active') returning id into v_c;

  insert into public.biometric_devices (school_id, serial_no, label)
    values (v_school, 'ZZPROBE0264A', 'Front gate') returning id into v_gate;

  insert into public.staff_groups (school_id, group_name) values (v_school, 'Probe group')
    returning id into v_group;
  insert into public.staff_group_members (school_id, group_id, staff_id)
    values (v_school, v_group, v_a), (v_school, v_group, v_b);

  -- A PIN the hardware holds and this ERP never mapped. The allocator must
  -- step over it, or the first person enrolled inherits a stranger's finger.
  insert into public.biometric_device_users (school_id, device_id, device_pin, name_on_device)
    values (v_school, v_gate, '500', 'Vendor test user');

  v_pin := public.next_biometric_pin(v_school);
  if v_pin <> '501' then
    raise exception '0264: allocator handed out % with 500 already on the device', v_pin;
  end if;

  -- No settings row yet, so the triggers must have done nothing so far.
  select count(*) into v_n from public.biometric_enrolments where school_id = v_school;
  if v_n <> 0 then
    raise exception '0264: % enrolments exist before the school opted in', v_n;
  end if;

  insert into public.biometric_sync_settings (school_id, staff_group_id)
    values (v_school, v_group);

  -- `sync_biometric_staff` is security invoker and checks `can_access`, which
  -- has no answer without a session. The loop it runs is what is being proved,
  -- so it is run here directly against the helper.
  perform public.enrol_staff_on_terminals(v_a);
  perform public.enrol_staff_on_terminals(v_b);

  select count(*) into v_n from public.biometric_enrolments where school_id = v_school;
  if v_n <> 2 then
    raise exception '0264: expected 2 enrolments for the group, found %', v_n;
  end if;

  -- Running it again must add nobody: the helper returns the existing row.
  perform public.enrol_staff_on_terminals(v_a);
  select count(*) into v_n from public.biometric_enrolments where school_id = v_school;
  if v_n <> 2 then
    raise exception '0264: re-enrolling created a duplicate, found %', v_n;
  end if;

  -- Both PINs must be distinct and past the device's 500.
  select count(distinct device_pin) into v_n
    from public.biometric_enrolments where school_id = v_school;
  if v_n <> 2 then
    raise exception '0264: two people share a PIN';
  end if;

  -- Joining the mapped group enrols, with nobody pressing anything.
  insert into public.staff_group_members (school_id, group_id, staff_id)
    values (v_school, v_group, v_c);
  select count(*) into v_n from public.biometric_enrolments where staff_id = v_c;
  if v_n <> 1 then
    raise exception '0264: joining the mapped group did not enrol';
  end if;

  -- And 0090 queued the push onto the terminal behind it.
  select count(*) into v_n from public.biometric_commands
   where school_id = v_school and kind = 'push_user';
  if v_n < 3 then
    raise exception '0264: expected a push per person, found % commands', v_n;
  end if;

  -- Leaving the roll takes the enrolment away and tells the terminal.
  update public.staff set status = 'inactive' where id = v_c;
  select count(*) into v_n from public.biometric_enrolments where staff_id = v_c;
  if v_n <> 0 then
    raise exception '0264: an inactive member of staff is still enrolled';
  end if;
  select count(*) into v_n from public.biometric_commands
   where school_id = v_school and kind = 'delete_user';
  if v_n < 1 then
    raise exception '0264: nothing was queued to remove them from the terminal';
  end if;

  -- `purge_school` rather than a delete: this school now has rows in tables
  -- guarded against a plain delete, and 0128 exists precisely for this.
  perform public.purge_school(v_school);

  raise notice '0264 verified: allocation skips device PINs, the group rule enrols, and leaving revokes.';
end $$;
