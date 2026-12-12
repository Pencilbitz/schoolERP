-- =============================================================================
-- 0045 — Approval before a parent may fill the application
--
-- Some schools want to look at an enquiry before letting the family go further;
-- others want the parent to run straight on and fill everything in one sitting.
-- Both are legitimate, so this is a school's own decision rather than a shape
-- baked into the flow:
--
--   approval OFF   the parent moves from enquiry to application themselves and
--                  fills in the rest. Nobody waits on anybody.
--
--   approval ON    the enquiry stops at Enquiry. The school approves, which
--                  moves it to Application and issues the family a login. Only
--                  then can they fill the detail.
--
-- The login is TEMPORARY, and now says so. It exists to complete one
-- application, not to be a standing account on the school's systems — a
-- credential handed out at enquiry time and never revisited is a password sat
-- in a parent's inbox for years, guarding a record containing a child's date of
-- birth and address. `expires_at` is what makes "temporary" true rather than
-- merely intended.
--
-- Rebased on 0038, not 0037: 0038 rewrote `portal_sign_in` so its refusals
-- RETURN rather than raise, which is what lets the failed-attempt counter
-- survive. Editing 0037's copy would have silently reverted that — the same
-- drift trap 0043 documents.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The school's choice
-- -----------------------------------------------------------------------------
alter table public.admission_settings
  add column if not exists portal_requires_approval boolean not null default false;

comment on column public.admission_settings.portal_requires_approval is
  'On: an online enquiry waits for staff to approve it before the family can '
  'fill the application, and approval is what issues their login. Off: the '
  'parent carries straight on from enquiry to application.';

-- How long an issued login stays usable. Held as a setting rather than a
-- constant because "temporary" means a fortnight to a school admitting all
-- year and three days to one running a one-week window.
alter table public.admission_settings
  add column if not exists portal_login_days int not null default 30;

alter table public.admission_settings
  drop constraint if exists admission_settings_login_days_check;
alter table public.admission_settings
  add constraint admission_settings_login_days_check
    check (portal_login_days between 1 and 365);


-- -----------------------------------------------------------------------------
-- 2. The login is temporary, and the database is what enforces it
--
-- Null means no expiry, which is what every credential issued before today has.
-- Backfilling them to an expiry would sign out families mid-application to
-- enforce a rule that did not exist when they were let in.
-- -----------------------------------------------------------------------------
alter table public.admission_portal_credentials
  add column if not exists expires_at timestamptz;

comment on column public.admission_portal_credentials.expires_at is
  'When this login stops working. Null means it does not expire — the state of '
  'every credential issued before 0045.';

-- Approval is recorded on the credential rather than as a fifth enquiry stage.
-- `admission_enquiries.status` is constrained to four values with a
-- forward-only trigger; "approved for portal access" is not a place a record
-- sits, it is a fact about whether one family may sign in.
alter table public.admission_portal_credentials
  add column if not exists approved_at timestamptz,
  add column if not exists approved_by uuid references public.profiles(id) on delete set null;


-- -----------------------------------------------------------------------------
-- 3. Sign-in refuses an expired login
--
-- Refused with the SAME sentence as a wrong passcode. An expired credential is
-- a real account, and saying so distinguishes "this reference exists" from
-- "this reference does not" for anybody trying references in bulk. The parent
-- whose login has genuinely lapsed rings the office either way.
--
-- Reproduced whole from 0038 rather than patched, because a `create or replace`
-- has to state the entire body — and the lockout behaviour that migration
-- exists to protect is inside it.
-- -----------------------------------------------------------------------------
create or replace function public.portal_sign_in(
  p_school_id uuid,
  p_login_id  text,
  p_secret    text,
  p_ip_hash   text default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  -- One sentence for every way of failing to sign in. Deliberately.
  c_refused constant text :=
    'That reference and passcode do not match. Check both, or ask the school office.';
  v_cred  record;
  v_token text;
  v_ok    boolean := false;
begin
  if not exists (select 1 from public.portal_config(p_school_id)) then
    return jsonb_build_object(
      'ok', false,
      'message', 'This admission form is not available at the moment.'
    );
  end if;

  select * into v_cred
    from public.admission_portal_credentials c
   where c.school_id = p_school_id
     and upper(btrim(c.login_id)) = upper(btrim(coalesce(p_login_id, '')))
     and c.revoked_at is null;

  if v_cred.id is not null
     and (v_cred.locked_until is null or v_cred.locked_until < now())
     and (v_cred.expires_at is null or v_cred.expires_at > now())
     and v_cred.secret_hash = crypt(coalesce(p_secret, ''), v_cred.secret_hash) then
    v_ok := true;
  end if;

  if not v_ok then
    -- This update survives because what follows is a return and not a raise.
    -- That single difference is the whole of 0038.
    if v_cred.id is not null then
      update public.admission_portal_credentials
         set failed_attempts = failed_attempts + 1,
             locked_until = case
               when failed_attempts + 1 >= 5 then now() + interval '15 minutes'
               else locked_until
             end
       where id = v_cred.id;
    end if;

    return jsonb_build_object('ok', false, 'message', c_refused);
  end if;

  update public.admission_portal_credentials
     set failed_attempts = 0, locked_until = null, last_used_at = now()
   where id = v_cred.id;

  v_token := encode(gen_random_bytes(32), 'hex');

  insert into public.admission_portal_sessions
    (school_id, enquiry_id, token_hash, expires_at, ip_hash)
  values
    (p_school_id, v_cred.enquiry_id,
     encode(digest(v_token, 'sha256'), 'hex'),
     now() + interval '12 hours', p_ip_hash);

  return jsonb_build_object('ok', true, 'token', v_token);
end $$;

comment on function public.portal_sign_in(uuid, text, text, text) is
  'Exchanges a reference and passcode for a session token. RETURNS its refusals '
  'rather than raising them, so the failed-attempt counter survives — see 0038. '
  'Wrong passcode, unknown reference, locked and EXPIRED are one sentence.';

grant execute on function public.portal_sign_in(uuid, text, text, text) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 4. What the public form is allowed to tell an anonymous visitor
--
-- `portal_config` is what the public page reads before anybody has signed in,
-- so the parent's next step has to be answerable from it: fill the application
-- now, or wait to be approved.
-- -----------------------------------------------------------------------------
create or replace function public.portal_requires_approval(p_school_id uuid)
returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select s.portal_requires_approval
       from public.admission_settings s
      where s.school_id = p_school_id),
    false)
$$;

comment on function public.portal_requires_approval(uuid) is
  'Whether this school gates the application behind staff approval. Readable '
  'anonymously because the public form has to tell a parent what happens next.';

grant execute on function public.portal_requires_approval(uuid) to anon, authenticated;
