-- =============================================================================
-- 0046 — Approving an enquiry is what lets the family fill the application
--
-- 0045 added the columns; this is what writes them. Approval is one act with
-- three parts, and they belong in one transaction because a school that has
-- approved somebody and failed to issue their login has told a parent to go
-- ahead through a door that is still shut:
--
--   the enquiry moves to Application
--   a login is issued, expiring after the school's own `portal_login_days`
--   who approved it, and when, is recorded
--
-- Two things this deliberately does NOT do.
--
-- It does not send the SMS or the email. Nothing in this codebase can send
-- anything yet — `school_integrations` stores an SMS and an email credential
-- and no code path dispatches a message — so the passcode comes back to the
-- caller's screen exactly as `portal_issue_credential` already returns it, and
-- staff pass it on. Writing a `notify` call here that silently does nothing
-- would be worse than the manual step: the school would believe the parent had
-- been told.
--
-- It does not add a stage. `admission_enquiries.status` is four values with a
-- forward-only trigger, and "approved" is not a fifth place a record sits — it
-- is a fact about whether one family may sign in. So it lives on the
-- credential, and the stage move is the ordinary enquiry → application one any
-- member of staff could have made by hand.
--
-- Rebased on 0037's `portal_issue_credential`, which nothing since has
-- rewritten — checked rather than assumed, because a `create or replace` of a
-- function a later migration already edited is the drift trap 0043 documents.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Issuing a login now honours the school's expiry
--
-- The whole body is restated, because `create or replace` demands it. The only
-- changes are `expires_at`, computed from `admission_settings.portal_login_days`
-- at the moment of issue, and the approval columns.
--
-- Computed at issue rather than read at sign-in on purpose: a school shortening
-- the window from 30 days to 7 should not retroactively lock out a family who
-- were told they had a month. The rule that applied when the promise was made
-- is the rule that holds.
-- -----------------------------------------------------------------------------
create or replace function public.portal_issue_credential(p_enquiry_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  v_alpha    constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_school   uuid := public.current_school_id();
  v_enquiry  record;
  v_bytes    bytea;
  v_passcode text;
  v_days     int;
begin
  if v_school is null then
    raise exception 'Not signed in to a school.';
  end if;
  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to issue admission logins.';
  end if;

  select e.id, e.enquiry_no, e.student_name, e.phone, e.email
    into v_enquiry
    from public.admission_enquiries e
   where e.id = p_enquiry_id and e.school_id = v_school;

  if v_enquiry.id is null then
    raise exception 'That application was not found.';
  end if;
  if v_enquiry.enquiry_no is null then
    raise exception 'This application has no reference number yet.';
  end if;

  select coalesce(s.portal_login_days, 30) into v_days
    from public.admission_settings s
   where s.school_id = v_school;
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
    (v_school, p_enquiry_id, v_enquiry.enquiry_no,
     crypt(v_passcode, gen_salt('bf', 10)), auth.uid(),
     now() + make_interval(days => v_days),
     now(), auth.uid());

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

comment on function public.portal_issue_credential(uuid) is
  'Issues or reissues an applicant login, expiring after the school''s '
  'portal_login_days. Returns the passcode exactly once; it is never audited, '
  'because an audit row is a place a secret would live forever.';

grant execute on function public.portal_issue_credential(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. Approve: move the enquiry on, and issue the login, together
--
-- One function rather than two calls from the application, because half of this
-- is a bad state to be in. Approved-but-no-login leaves the family unable to
-- act on a decision that has been made; login-but-not-moved leaves them able to
-- sign in to a record the office still considers unreviewed.
--
-- Idempotent about the stage: approving a record already at Application (a
-- reissue, say) issues a fresh login without trying to move it backwards, which
-- the forward-only trigger would refuse anyway.
-- -----------------------------------------------------------------------------
create or replace function public.portal_approve_enquiry(p_enquiry_id uuid)
returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  v_school  uuid := public.current_school_id();
  v_status  text;
begin
  if v_school is null then
    raise exception 'Not signed in to a school.';
  end if;
  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to approve admissions.';
  end if;

  select e.status into v_status
    from public.admission_enquiries e
   where e.id = p_enquiry_id and e.school_id = v_school;

  if v_status is null then
    raise exception 'That application was not found.';
  end if;

  if v_status = 'enquiry' then
    update public.admission_enquiries
       set status = 'application'
     where id = p_enquiry_id and school_id = v_school;
  end if;

  -- Re-uses the issuing function rather than repeating its body, so the expiry
  -- rule and the passcode alphabet have one home.
  return public.portal_issue_credential(p_enquiry_id);
end $$;

comment on function public.portal_approve_enquiry(uuid) is
  'Approves an enquiry: moves it to Application and issues the family a login, '
  'in one transaction. Half of this is a worse state than neither half.';

grant execute on function public.portal_approve_enquiry(uuid) to authenticated;
