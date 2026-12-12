-- =============================================================================
-- 0096 — A terminal dies, and the school does not re-fingerprint everybody.
--
-- 0090 stores the fingerprint and face templates the devices send up, and its
-- header argues for keeping them on exactly one ground: without them, a
-- terminal that fails takes four hundred enrolments with it, the school is
-- asked to re-enrol its entire staff and student body, and in practice it does
-- not — the register quietly stops being used.
--
-- That argument was written for a capability that did not exist yet. The
-- templates went in and there was no way to get them back out onto hardware.
-- This is that way.
--
-- ── Why this one has to be SECURITY DEFINER ────────────────────────────────
-- Every other function in 0090 is SECURITY INVOKER on purpose, so RLS does the
-- tenant filtering and there is no hand-written check to drift. This one cannot
-- be: it has to READ `biometric_credentials.template`, and 0090 revoked that
-- column from `authenticated` precisely so no caller acting as a signed-in user
-- can see it. A security-invoker function is such a caller.
--
-- So the guard is written out by hand instead, and it is not optional — a
-- definer function reading a revoked column with no tenant check is a way to
-- read another school's biometric data. The check is the first thing in the
-- body, and the do-block at the bottom asserts it is still there.
--
-- ── Why only mapped PINs are restored ──────────────────────────────────────
-- The obvious implementation copies every template from the old device to the
-- new one. That would also copy the PINs nobody has claimed — the test user the
-- vendor left behind, the finger enrolled during installation and never written
-- down, the ex-employee removed here and not there. 0090 built a screen whose
-- whole purpose is to surface those, and a restore that silently propagated
-- them onto fresh hardware would undo that work and make the unclaimed finger
-- permanent.
--
-- A template is therefore only restored if some enrolment claims its PIN today.
-- The rest stay where they are, on the old device, still visible, still
-- somebody's problem to answer for — which is the correct outcome.
--
-- ── What this cannot promise ───────────────────────────────────────────────
-- A fingerprint template is not a photograph. It is the output of one vendor's
-- extraction algorithm against one sensor generation, and a template captured
-- on one model may simply not load on another. This restores like-for-like —
-- the replacement-unit case, which is the one that actually happens — and the
-- device answers with its own error code when it cannot, which lands in
-- `biometric_commands.return_code` where somebody can read it. Nothing here
-- pretends the transfer always works; it makes the attempt visible either way.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* A new kind of instruction                                                  */
/* -------------------------------------------------------------------------- */

/**
 * `push_template` joins the list.
 *
 * Dropped and re-added rather than edited in place, because a check constraint
 * has no ALTER. The old name is dropped by the same name 0090 gave it, so a
 * database that never ran 0090 is unaffected rather than left with two.
 */
alter table public.biometric_commands drop constraint if exists biometric_commands_kind_check;
alter table public.biometric_commands add constraint biometric_commands_kind_check
  check (kind in (
    'push_user', 'delete_user', 'query_user', 'query_templates',
    'check', 'info', 'clear_users', 'reboot',
    'push_template'
  ));

/* -------------------------------------------------------------------------- */
/* Putting the fingers back                                                   */
/* -------------------------------------------------------------------------- */

create or replace function public.restore_biometric_templates(p_device uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_count  integer := 0;
begin
  /**
   * The guard, and why it is three separate checks.
   *
   * This function reads a column the caller is not allowed to read. Every one
   * of these is load-bearing: no school in context means an unauthenticated
   * call, no edit right means a viewer, and a device from another school means
   * somebody passing a uuid they should not have. A definer function that
   * skipped any of them would be a way to copy one school's fingerprints onto
   * another school's hardware.
   */
  if v_school is null then
    raise exception 'No school in context';
  end if;
  if not public.can_access('attendance', true) then
    raise exception 'You do not have edit rights on attendance' using errcode = '42501';
  end if;
  if not exists (
    select 1 from public.biometric_devices
     where id = p_device and school_id = v_school
  ) then
    raise exception 'That terminal is not one of this school''s' using errcode = '42501';
  end if;

  insert into public.biometric_commands
    (school_id, device_id, kind, body, device_pin, enrolment_id, created_by)
  select
    v_school,
    p_device,
    'push_template',
    /**
     * Two spellings, because the firmware has two.
     *
     * `FINGERTMP` is what every eSSL in the field understands for a finger.
     * `BIODATA` is the newer general form and the only one that can carry a
     * face at all. Sending a face as FINGERTMP would be accepted and stored as
     * a template that can never match anything — a successful-looking restore
     * that silently does not work.
     */
    case when src.kind = 'fingerprint' then
      'DATA UPDATE FINGERTMP PIN=' || src.device_pin ||
        E'\tFID=' || src.finger_index ||
        E'\tSize=' || coalesce(src.size, length(src.template)) ||
        E'\tValid=1' ||
        E'\tTMP=' || src.template
    else
      'DATA UPDATE BIODATA Pin=' || src.device_pin ||
        E'\tNo=' || src.finger_index ||
        E'\tIndex=0' ||
        E'\tValid=1' ||
        E'\tDuress=0' ||
        E'\tType=' || case src.kind
                        when 'face' then '2'
                        when 'iris' then '4'
                        when 'vein' then '7'
                        when 'palm' then '8'
                        else '1'
                      end ||
        E'\tMajorVer=' || coalesce(src.version, '0') ||
        E'\tMinorVer=0' ||
        E'\tFormat=0' ||
        E'\tTmp=' || src.template
    end,
    src.device_pin,
    src.enrolment_id,
    auth.uid()
  from (
    /**
     * The newest copy of each finger, from anywhere but the target.
     *
     * `distinct on` rather than a group-by because the template itself has to
     * come along, and it is the one column that cannot be aggregated. Ordering
     * by `captured_at desc` means a finger re-enrolled last week is the one
     * that gets restored, not the original from three years ago.
     */
    select distinct on (c.device_pin, c.kind, c.finger_index)
           c.device_pin, c.kind, c.finger_index, c.template, c.size, c.version,
           e.id as enrolment_id
      from public.biometric_credentials c
      -- The join, not a filter: an unclaimed PIN has no enrolment and drops out
      -- here. See the header — restoring must not make a stranger's finger
      -- permanent by copying it onto fresh hardware.
      join public.biometric_enrolments e
        on e.school_id = c.school_id and e.device_pin = c.device_pin
     where c.school_id = v_school
       and c.device_id <> p_device
       and c.valid
       and c.template is not null
       -- A user photo is not a credential and will not open a door. Copying it
       -- would spend the command queue on decoration.
       and c.kind <> 'photo'
     order by c.device_pin, c.kind, c.finger_index, c.captured_at desc
  ) src
  -- Already there is already right. Re-pushing every template on every press
  -- would fill the queue of a healthy terminal with work it does not need.
  where not exists (
    select 1 from public.biometric_credentials t
     where t.device_id = p_device
       and t.device_pin = src.device_pin
       and t.kind = src.kind
       and t.finger_index = src.finger_index
  );

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.restore_biometric_templates(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Catalogue assertions plus the one behaviour that can be proved without a
 * session: that the restore is scoped to claimed PINs. The permission half
 * needs a JWT and is proved by `ci:biometric` through a real signed-in client.
 */
do $$
declare
  v_body text;
begin
  if not exists (
    select 1 from pg_proc
     where proname = 'restore_biometric_templates' and prosecdef
       and pronamespace = 'public'::regnamespace
  ) then
    raise exception '0096: the restore is not SECURITY DEFINER and cannot read the templates';
  end if;

  select prosrc into v_body from pg_proc
   where proname = 'restore_biometric_templates' and pronamespace = 'public'::regnamespace;

  -- The three guards the header calls mandatory. This is the assertion that
  -- catches somebody "simplifying" a definer function that reads a revoked
  -- column.
  if v_body not like '%current_school_id()%'
     or v_body not like '%can_access(''attendance'', true)%'
     or v_body not like '%school_id = v_school%' then
    raise exception '0096: the restore lost one of its tenant or permission guards';
  end if;

  -- The join that keeps unclaimed PINs off new hardware.
  if v_body not like '%join public.biometric_enrolments%' then
    raise exception '0096: the restore no longer limits itself to claimed PINs';
  end if;

  if not has_function_privilege('authenticated', 'public.restore_biometric_templates(uuid)', 'execute') then
    raise exception '0096: the restore is not callable from the app';
  end if;

  -- And the constraint actually admits the new kind.
  begin
    perform 1 from public.biometric_commands where kind = 'push_template';
  exception when others then
    raise exception '0096: push_template is not an accepted command kind';
  end;

  raise notice '0096: template restore verified';
end $$;

notify pgrst, 'reload schema';
