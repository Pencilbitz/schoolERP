-- =============================================================================
-- 0463 — four functions that would write into somebody else's school
--
-- ── What was open ───────────────────────────────────────────────────────────
-- A `SECURITY DEFINER` function runs as its owner, so RLS does not apply to it,
-- and PostgREST lets any signed-in user call any function `authenticated` may
-- execute with any arguments they care to type. A definer function that takes a
-- school id as a parameter therefore trusts its caller completely.
--
-- G32 (`npm run ci:sharding`, added the same day) counted 58 functions in that
-- shape. Most are configuration READS, where the leak is a neighbouring school's
-- grade scale or letter design. These four WRITE:
--
--   next_document_no       burns a number in another school's document counter
--   next_fee_receipt_no    burns a number in another school's RECEIPT series —
--                          statutory numbering, and a gap in it is a gap the
--                          school has to explain to an auditor
--   record_face_punch      writes a biometric punch into another school's day
--   suppress_mail_address  stops another school's mail to an address
--
-- ── Why only these four ─────────────────────────────────────────────────────
-- Because the rest of the numbering path was ALREADY safe and it is worth
-- writing down why. `next_series_no` — the central minter behind letters,
-- transfer certificates, challans and admission numbers — calls
-- `assert_tenant` itself, which 0287 put there. `next_admission_number`,
-- `next_fee_challan_no`, `next_fee_targeted_no` and `next_tc_no` all delegate to
-- it, so a cross-school call through any of them already raises "That school is
-- not yours" one level down. They appear on G32's list because a text scan
-- cannot see through a delegation; they are not holes.
--
-- `next_letter_no` and `next_biometric_pin` take a school id and are unguarded,
-- but both are `STABLE` and only COUNT. They leak a number, not a write, and
-- they are `language sql` — guarding them means converting them to plpgsql,
-- which is a change to how the planner inlines them. Left, deliberately, and
-- still on G32's list where they can be seen.
--
-- ── Why `assert_tenant` is safe on every legitimate caller ──────────────────
-- It returns silently unless `auth.role()` is exactly `authenticated`. The
-- service role, migrations, psql and triggers inside a definer chain all pass
-- straight through — which covers the biometric webhook that calls
-- `record_face_punch`, the SES webhook behind `suppress_mail_address`, and every
-- server action that uses the admin client. A signed-in user reaches these with
-- their own school and is unaffected. Only a caller naming a school that is not
-- theirs is refused, which is the whole point.
-- =============================================================================

begin;

CREATE OR REPLACE FUNCTION public.next_document_no(p_school_id uuid, p_series text, p_prefix text, p_pad integer DEFAULT 3)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_next int;
begin
  -- 0463 — it is SECURITY DEFINER and it takes a school id, so without this
  -- line any signed-in user could name somebody else's school. See 0287.
  perform public.assert_tenant(p_school_id);

  insert into public.document_counters (school_id, series)
  values (p_school_id, p_series)
  on conflict (school_id, series) do nothing;

  -- The UPDATE takes the row lock, so two callers queue rather than collide.
  update public.document_counters
     set next = next + 1
   where school_id = p_school_id and series = p_series
  returning next - 1 into v_next;

  return p_prefix || lpad(v_next::text, p_pad, '0');
end $function$;

CREATE OR REPLACE FUNCTION public.next_fee_receipt_no(p_school_id uuid, p_class_id uuid, p_fee_type uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_sequence uuid;
  v_next     int;
  v_prefix   text;
  v_pad      int;
begin
  -- 0463 — it is SECURITY DEFINER and it takes a school id, so without this
  -- line any signed-in user could name somebody else's school. See 0287.
  perform public.assert_tenant(p_school_id);

  select t.sequence_id
    into v_sequence
    from public.document_templates t
   where t.id = public.receipt_template_for(p_school_id, p_class_id, p_fee_type);

  if v_sequence is null then
    select s.id into v_sequence
      from public.fee_number_sequences s
     where s.school_id = p_school_id
       and s.is_default
       -- An archived run stops being the default (0126 clears the flag), but a
       -- school restored from an older dump could still have both set.
       and s.archived_at is null
     limit 1;
  end if;

  -- Every school running before 0059 numbers from `admission_settings` and has
  -- no sequences at all. If this returned null the fee counter would stop.
  if v_sequence is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  -- `update … returning` holds the row lock for the duration, so two clerks
  -- pressing Collect at the same moment take two different numbers.
  update public.fee_number_sequences
     set next_number = next_number + 1, updated_at = now()
   where id = v_sequence and school_id = p_school_id
   returning next_number - 1, prefix, padding
        into v_next, v_prefix, v_pad;

  if v_next is null then
    return public.next_admission_number(p_school_id, 'receipt');
  end if;

  return v_prefix || lpad(v_next::text, v_pad, '0');
end $function$;

CREATE OR REPLACE FUNCTION public.record_face_punch(p_school uuid, p_staff uuid, p_result text, p_score numeric DEFAULT NULL::numeric, p_liveness boolean DEFAULT NULL::boolean, p_faces_found smallint DEFAULT NULL::smallint, p_selfie_path text DEFAULT NULL::text, p_captured_at timestamp with time zone DEFAULT now(), p_latitude numeric DEFAULT NULL::numeric, p_longitude numeric DEFAULT NULL::numeric, p_device_hash text DEFAULT NULL::text, p_device_label text DEFAULT NULL::text, p_punch_type text DEFAULT 'unknown'::text)
 RETURNS face_verifications
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_settings public.face_settings;
  v_enrol    public.face_enrolments;
  v_result   public.face_check_result := p_result::public.face_check_result;
  v_matched  boolean;
  v_punch    uuid;
  v_row      public.face_verifications;
begin
  -- 0463 — it is SECURITY DEFINER and it takes a school id, so without this
  -- line any signed-in user could name somebody else's school. See 0287.
  perform public.assert_tenant(p_school);

  select * into v_settings from public.face_settings where school_id = p_school;
  if v_settings.school_id is null or not v_settings.is_enabled then
    raise exception 'Face attendance is not switched on for this school'
      using errcode = 'P0001';
  end if;

  select * into v_enrol from public.face_enrolments
   where school_id = p_school and staff_id = p_staff and status = 'approved';

  -- An unenrolled person is recorded as such rather than refused silently: the
  -- log is how somebody finds out their enrolment was never approved.
  if v_enrol.id is null then
    v_result := 'not_enrolled';
  end if;

  /**
   * The decision is made HERE, against the stored threshold — never taken from
   * the caller. The route may report a score; whether that score passes is not
   * the route's to say.
   */
  v_matched := v_result = 'match'
               and p_score is not null
               and p_score >= v_settings.match_threshold
               and (not v_settings.require_liveness or coalesce(p_liveness, false));

  if v_result = 'match' and not v_matched then
    v_result := case
      when v_settings.require_liveness and not coalesce(p_liveness, false) then 'liveness_failed'
      else 'no_match'
    end;
  end if;

  if v_matched then
    insert into public.staff_attendance_punches
      (school_id, staff_id, punched_at, punch_type, verify_mode,
       device_serial, source, note)
    values
      (p_school, p_staff, p_captured_at, coalesce(p_punch_type, 'unknown'), 'face',
       coalesce(p_device_hash, 'mobile'), 'mobile_face', 'Face attendance')
    on conflict (staff_id, punched_at, device_serial) do nothing
    returning id into v_punch;

    -- A retry finds the punch already there; the verification still records
    -- that a check happened, pointing at the punch that exists.
    if v_punch is null then
      select id into v_punch from public.staff_attendance_punches
       where staff_id = p_staff and punched_at = p_captured_at
         and device_serial = coalesce(p_device_hash, 'mobile');
    end if;
  end if;

  insert into public.face_verifications
    (school_id, staff_id, enrolment_id, punch_id, result, matched, score,
     threshold_used, liveness_passed, faces_found, selfie_path, captured_at,
     latitude, longitude, device_hash, device_label)
  values
    (p_school, p_staff, v_enrol.id, v_punch, v_result, v_matched, p_score,
     v_settings.match_threshold, p_liveness, p_faces_found, p_selfie_path,
     p_captured_at, p_latitude, p_longitude, p_device_hash, p_device_label)
  returning * into v_row;

  return v_row;
end;
$function$;

CREATE OR REPLACE FUNCTION public.suppress_mail_address(p_address text, p_reason text, p_school uuid DEFAULT NULL::uuid, p_detail text DEFAULT NULL::text)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_address text;
  v_id      uuid;
begin
  -- 0463 — it is SECURITY DEFINER and it takes a school id, so without this
  -- line any signed-in user could name somebody else's school. See 0287.
  perform public.assert_tenant(p_school);

  v_address := lower(btrim(coalesce(p_address, '')));

  if v_address = '' or position('@' in v_address) = 0 then
    return null;                       -- not an address; nothing to remember
  end if;

  if p_reason not in ('hard_bounce', 'complaint', 'manual') then
    return null;
  end if;

  -- A complaint is scoped to the school that was complained about; a hard
  -- bounce is not, whatever the caller passed. Enforced here rather than at
  -- the call site so there is one place the rule can be read.
  if p_reason = 'hard_bounce' then
    p_school := null;
  end if;

  insert into public.mail_suppressions (school_id, address, reason, detail)
  values (p_school, v_address, p_reason, left(p_detail, 500))
  on conflict (address, school_id) do update
    set occurrences  = public.mail_suppressions.occurrences + 1,
        last_seen_at = now(),
        -- The newest explanation wins. An address that soft-bounced its way to
        -- a hard bounce should end up saying so.
        reason       = excluded.reason,
        detail       = coalesce(excluded.detail, public.mail_suppressions.detail)
  returning id into v_id;

  return v_id;
end;
$function$;

commit;
