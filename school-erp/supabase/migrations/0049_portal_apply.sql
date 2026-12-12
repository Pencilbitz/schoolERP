-- =============================================================================
-- 0049 — A family that applies online leaves with their login
--
-- Until now the only way a parent could get into the portal was for somebody in
-- the office to open the enquiry and press "Issue login", then read the
-- passcode down the phone. That is right for a school that reviews every
-- enquiry first. For a school that does not, it is a step nobody needs: the
-- family submitted the form thirty seconds ago and is still looking at the
-- screen.
--
-- `admission_settings.portal_requires_approval` (0045) is the switch, and this
-- is the half that reads it:
--
--   approval required  →  the reference, and "we will send your login"
--   approval not required  →  the reference AND the login, on the spot
--
-- ── Why a wrapper rather than an edit to `portal_submit_enquiry` ────────────
-- Restating a ninety-line function to append ten is how 0043's drift happened.
-- This calls the existing one untouched, which also means the submission rules
-- — the class check, the duplicate fold, the rate limit — keep exactly one
-- home. A plpgsql call runs in the caller's transaction, so an application and
-- its credential are still written together or not at all.
--
-- ── Why only on a genuinely new record ──────────────────────────────────────
-- `portal_submit_enquiry` folds a repeat submission onto the existing enquiry
-- and hands back its reference. Issuing a login on that path would mean anybody
-- who knows a family's phone number and their child's name — a classmate's
-- parent knows both — could resubmit the form and be handed a working login to
-- that family's application. So the credential is issued only for a row created
-- by this very call.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The issuing body, with no opinion about who is asking
--
-- Split out of `portal_issue_credential` so that the passcode alphabet, the
-- reissue-replaces rule and the expiry window keep one home while two very
-- different callers reach them: a member of staff pressing a button, and a
-- parent who has just submitted a form and is not signed in to anything.
--
-- Granted to nobody. It is reachable only from the definer functions below,
-- which is what makes it safe for it to ask no questions.
-- -----------------------------------------------------------------------------
create or replace function public.portal_issue_credential_raw(
  p_enquiry_id uuid,
  p_school_id  uuid,
  p_issued_by  uuid default null
)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  v_alpha    constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_enquiry  record;
  v_bytes    bytea;
  v_passcode text;
  v_days     int;
begin
  select e.id, e.enquiry_no, e.student_name, e.phone, e.email
    into v_enquiry
    from public.admission_enquiries e
   where e.id = p_enquiry_id and e.school_id = p_school_id;

  if v_enquiry.id is null then
    raise exception 'That application was not found.';
  end if;
  if v_enquiry.enquiry_no is null then
    raise exception 'This application has no reference number yet.';
  end if;

  -- Computed at issue rather than read at sign-in: a school shortening the
  -- window from 30 days to 7 should not retroactively lock out a family who
  -- were told they had a month.
  select coalesce(s.portal_login_days, 30) into v_days
    from public.admission_settings s
   where s.school_id = p_school_id;
  v_days := coalesce(v_days, 30);

  v_bytes := gen_random_bytes(8);
  select string_agg(substr(v_alpha, 1 + (get_byte(v_bytes, i) % length(v_alpha)), 1), '')
    into v_passcode
    from generate_series(0, 7) as i;

  -- Reissuing replaces, so an old passcode never keeps working alongside a new
  -- one. Every live session for the applicant goes with it.
  delete from public.admission_portal_credentials where enquiry_id = p_enquiry_id;
  update public.admission_portal_sessions
     set revoked_at = now()
   where enquiry_id = p_enquiry_id and revoked_at is null;

  insert into public.admission_portal_credentials
    (school_id, enquiry_id, login_id, secret_hash, issued_by, expires_at,
     approved_at, approved_by)
  values
    (p_school_id, p_enquiry_id, v_enquiry.enquiry_no,
     crypt(v_passcode, gen_salt('bf', 10)), p_issued_by,
     now() + make_interval(days => v_days),
     now(), p_issued_by);

  -- The only time this value exists outside the caller's screen. It is not
  -- logged, not audited and not returned again.
  return jsonb_build_object(
    'login_id', v_enquiry.enquiry_no,
    'passcode', v_passcode,
    'student_name', v_enquiry.student_name,
    'phone', v_enquiry.phone,
    'email', v_enquiry.email,
    'expires_on', (now() + make_interval(days => v_days))::date
  );
end $$;

comment on function public.portal_issue_credential_raw(uuid, uuid, uuid) is
  'Issues an applicant login and returns the passcode once. Asks no permission '
  'questions, which is why it is granted to nobody — the callers below are the '
  'ones that decide who may do this.';

-- Postgres grants EXECUTE to PUBLIC by default, and anon inherits it. This is
-- the line that matters.
revoke all on function public.portal_issue_credential_raw(uuid, uuid, uuid) from public;


-- -----------------------------------------------------------------------------
-- 2. The staff door, now a permission check and a delegation
--
-- Same signature, same return, same behaviour as 0046 — the body it used to
-- carry has moved above it, so `portal_approve_enquiry` needs no change.
-- -----------------------------------------------------------------------------
create or replace function public.portal_issue_credential(p_enquiry_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  v_school uuid := public.current_school_id();
begin
  if v_school is null then
    raise exception 'Not signed in to a school.';
  end if;
  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to issue admission logins.';
  end if;

  return public.portal_issue_credential_raw(p_enquiry_id, v_school, auth.uid());
end $$;

comment on function public.portal_issue_credential(uuid) is
  'Issues or reissues an applicant login for a member of staff. Returns the '
  'passcode exactly once; it is never audited, because an audit row is a place '
  'a secret would live forever.';

grant execute on function public.portal_issue_credential(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. The public door: apply, and be let in if the school does not review first
-- -----------------------------------------------------------------------------
create or replace function public.portal_apply(
  p_school_id uuid,
  p_payload   jsonb,
  p_ip_hash   text default null
)
returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_result   jsonb;
  v_reference text;
  v_requires bool;
  v_id       uuid;
  v_login    jsonb := null;
begin
  -- Every rule about whether this application may exist at all lives in there,
  -- and it raises the sentences the parent reads.
  v_result := public.portal_submit_enquiry(p_school_id, p_payload, p_ip_hash);
  v_reference := v_result->>'reference';

  select coalesce(s.portal_requires_approval, false) into v_requires
    from public.admission_settings s
   where s.school_id = p_school_id;
  v_requires := coalesce(v_requires, false);

  -- Only for a record this call created. A folded duplicate is somebody else's
  -- application as far as this is concerned.
  if not v_requires and coalesce((v_result->>'duplicate')::bool, false) = false then
    select e.id into v_id
      from public.admission_enquiries e
     where e.school_id = p_school_id and e.enquiry_no = v_reference;

    if v_id is not null
       and not exists (
         select 1 from public.admission_portal_credentials c where c.enquiry_id = v_id
       ) then
      v_login := public.portal_issue_credential_raw(v_id, p_school_id, null);
    end if;
  end if;

  return v_result || jsonb_build_object(
    'requires_approval', v_requires,
    -- Null when the school reviews first, when this was a repeat submission, or
    -- when a login already exists. The screen says which.
    'login', v_login
  );
end $$;

comment on function public.portal_apply(uuid, jsonb, text) is
  'Submits a public application and, unless the school reviews enquiries first, '
  'issues the family their login in the same transaction. Wraps '
  'portal_submit_enquiry rather than restating it.';

grant execute on function public.portal_apply(uuid, jsonb, text) to anon, authenticated;
