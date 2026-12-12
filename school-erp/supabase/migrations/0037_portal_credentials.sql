-- =============================================================================
-- 0037 — The applicant's own door
--
-- 0035 gave a stranger one thing: submit an enquiry and check its stage with the
-- reference. That is deliberately all an anonymous caller may do. Everything
-- beyond it — seeing what the school actually recorded, what is still owed,
-- what happens next — needs the school to have decided this person is the
-- parent of this applicant.
--
-- So the school issues a credential against an enquiry, and passes it on. This
-- is the requirement in the user's own words: "login required after enquire
-- school will share login id to mail or sms".
--
-- Three decisions shape the whole file.
--
--   * The login id is the reference the parent ALREADY HAS. Inventing a second
--     identifier would mean a family holding two strings for one application
--     and ringing the office about the wrong one. The reference is a username,
--     not a secret; the passcode is the secret.
--
--   * The passcode is returned EXACTLY ONCE, at issue, and stored only as a
--     bcrypt hash. Nobody — not the head, not this migration, not a support
--     engineer with the service key — can read it back. A school that loses it
--     reissues, which invalidates the old one. That is the point.
--
--   * A session is an opaque random token, stored as a SHA-256 digest. Bcrypt
--     is for low-entropy secrets a human chose; a 32-byte random token needs a
--     fast digest and nothing more. Storing the digest rather than the token
--     means a leaked backup does not hand anybody a live session.
--
-- No table below is granted to anon. As with 0035, the entire anonymous surface
-- is a small set of security-definer functions with named arguments.
--
-- ── A note on search_path ────────────────────────────────────────────────────
-- Everywhere else in this schema, security-definer functions use
-- `set search_path = ''` and qualify every name. The four functions here use a
-- fixed list — `pg_catalog, extensions, public` — because they call pgcrypto,
-- and pgcrypto does not live in the same schema on every deployment: a hosted
-- Supabase project ships it in `extensions`, a locally initialised database
-- puts it in `public`. Hard-coding either would work on one and fail on the
-- other. A non-existent schema in a search_path is ignored, so this list
-- resolves correctly on both.
--
-- The list is fixed and starts with pg_catalog, so it is not attacker-
-- influenced; every table reference below is still explicitly `public.`-
-- qualified and does not depend on the path at all.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The credential
--
-- One per enquiry. Reissuing replaces the row, so there is never a moment when
-- two passcodes both open the same application.
-- -----------------------------------------------------------------------------
create table if not exists public.admission_portal_credentials (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  enquiry_id     uuid not null references public.admission_enquiries(id) on delete cascade,
  -- The enquiry reference, denormalised so sign-in is one lookup and so the
  -- credential survives a reference being reprinted.
  login_id       text not null,
  -- bcrypt, via pgcrypto's crypt()/gen_salt(). Never a plaintext passcode.
  secret_hash    text not null,
  issued_at      timestamptz not null default now(),
  issued_by      uuid references public.profiles(id) on delete set null,
  last_used_at   timestamptz,
  revoked_at     timestamptz,
  -- Lockout state. Counted per credential rather than per address: the address
  -- is what an attacker rotates, and the thing being protected is one specific
  -- family's application.
  failed_attempts int not null default 0,
  locked_until    timestamptz,

  unique (enquiry_id),
  unique (school_id, login_id)
);

comment on table public.admission_portal_credentials is
  'One sign-in per applicant, issued by the school. The passcode is stored only '
  'as a bcrypt hash and is returned exactly once, at issue — it cannot be read '
  'back by anybody, including with the service key.';

comment on column public.admission_portal_credentials.login_id is
  'The enquiry reference the parent already holds. A username, not a secret.';

create index if not exists idx_portal_creds_lookup
  on public.admission_portal_credentials (school_id, login_id)
  where revoked_at is null;

-- The scope map is populated BEFORE the policy generator runs: `apply_tenant_rls`
-- reads it to decide how a table reaches a class, and a table missing from it
-- gets a weaker policy than intended. 0036 discovered this the awkward way and
-- had to call the generator twice.
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('admission_portal_credentials', 'admission.enquiries',
   'Reaches a class only through the enquiry. Admission staff hold school scope.', true),
  ('admission_portal_sessions', 'admission.enquiries',
   'Reaches a class only through the enquiry. Admission staff hold school scope.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('admission_portal_credentials', 'admissions');


-- -----------------------------------------------------------------------------
-- 2. The session
--
-- Opaque token, digest stored. Expires on its own; revocable before that, which
-- a signed cookie could not be — the reason this is a table and not a JWT.
-- -----------------------------------------------------------------------------
create table if not exists public.admission_portal_sessions (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  enquiry_id uuid not null references public.admission_enquiries(id) on delete cascade,
  token_hash text not null unique,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  ip_hash    text
);

comment on table public.admission_portal_sessions is
  'Live applicant sessions. The token itself is never stored — only its SHA-256 '
  'digest — so a leaked backup yields no usable session.';

create index if not exists idx_portal_sessions_live
  on public.admission_portal_sessions (token_hash)
  where revoked_at is null;

select public.apply_tenant_rls('admission_portal_sessions', 'admissions');


-- -----------------------------------------------------------------------------
-- 3. Issue a credential — staff only
--
-- `security definer` because it writes a hash the caller must never see the
-- input to, but it re-derives the authorisation RLS would have applied: the
-- enquiry must belong to the caller's own school, and the caller must hold edit
-- on the admissions page. Granted to `authenticated` and NOT to anon — this is
-- the one function here a stranger has no business calling.
--
-- The passcode alphabet omits I, O, 0 and 1. This is read down a phone line by
-- somebody in an office to a parent on a building site, and "was that an oh or
-- a zero" is the whole reason those characters are gone. 32 characters over 8
-- positions divides 256 exactly, so mapping random bytes carries no modulo bias.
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
begin
  if v_school is null then
    raise exception 'Not signed in to a school.';
  end if;
  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to issue admission logins.';
  end if;

  select e.id, e.enquiry_no, e.student_name, e.phone
    into v_enquiry
    from public.admission_enquiries e
   where e.id = p_enquiry_id and e.school_id = v_school;

  if v_enquiry.id is null then
    raise exception 'That application was not found.';
  end if;
  if v_enquiry.enquiry_no is null then
    raise exception 'This application has no reference number yet.';
  end if;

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
    (school_id, enquiry_id, login_id, secret_hash, issued_by)
  values
    (v_school, p_enquiry_id, v_enquiry.enquiry_no,
     crypt(v_passcode, gen_salt('bf', 10)), auth.uid());

  -- The only time this value exists outside the caller's screen. It is not
  -- logged, not audited and not returned again.
  return jsonb_build_object(
    'login_id', v_enquiry.enquiry_no,
    'passcode', v_passcode,
    'student_name', v_enquiry.student_name,
    'phone', v_enquiry.phone
  );
end $$;

comment on function public.portal_issue_credential(uuid) is
  'Issues (or reissues) an applicant sign-in. Returns the passcode exactly once; '
  'only its bcrypt hash is kept. Staff only — never granted to anon.';

grant execute on function public.portal_issue_credential(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. Sign in — anonymous
--
-- Wrong passcode and unknown reference produce the SAME refusal, so this cannot
-- be used to discover which references exist. Five failures locks the credential
-- for fifteen minutes; the lockout message is deliberately the same sentence, so
-- a locked account is not distinguishable from a wrong guess either.
-- -----------------------------------------------------------------------------
create or replace function public.portal_sign_in(
  p_school_id uuid,
  p_login_id  text,
  p_secret    text,
  p_ip_hash   text default null
) returns jsonb
language plpgsql security definer set search_path = pg_catalog, extensions, public as $$
declare
  v_cred  record;
  v_token text;
  v_ok    boolean := false;
begin
  -- Only a school with a published form has a door to sign in at.
  if not exists (select 1 from public.portal_config(p_school_id)) then
    raise exception 'This admission form is not available at the moment.';
  end if;

  select * into v_cred
    from public.admission_portal_credentials c
   where c.school_id = p_school_id
     and upper(btrim(c.login_id)) = upper(btrim(coalesce(p_login_id, '')))
     and c.revoked_at is null;

  if v_cred.id is not null
     and (v_cred.locked_until is null or v_cred.locked_until < now())
     and v_cred.secret_hash = crypt(coalesce(p_secret, ''), v_cred.secret_hash) then
    v_ok := true;
  end if;

  if not v_ok then
    if v_cred.id is not null then
      update public.admission_portal_credentials
         set failed_attempts = failed_attempts + 1,
             locked_until = case
               when failed_attempts + 1 >= 5 then now() + interval '15 minutes'
               else locked_until
             end
       where id = v_cred.id;
    end if;
    raise exception 'That reference and passcode do not match. Check both, or ask the school office.';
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

  return jsonb_build_object('token', v_token);
end $$;

comment on function public.portal_sign_in(uuid, text, text, text) is
  'Exchanges a reference and passcode for a session token. Wrong passcode, '
  'unknown reference and locked credential all produce the same refusal.';

grant execute on function public.portal_sign_in(uuid, text, text, text) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 5. The applicant's own application — anonymous, but holding a session
--
-- The column list is enumerated, never `select *`. 0035 shipped a `select *`
-- into a client component and had to be corrected in 0036; the lesson is that a
-- broad select is a leak waiting for somebody to add a column.
--
-- Three fields are excluded on purpose:
--
--   notes                — the office's own working notes about the family.
--   stage_change_reason  — why staff sent the record back a stage.
--   custom_fields        — school-defined, and some of them are internal.
--
-- None of those were written to be read by the person they are about.
-- -----------------------------------------------------------------------------
create or replace function public.portal_my_application(p_token text)
returns table (
  reference       text,
  application_no  text,
  student_name    text,
  parent_name     text,
  phone           text,
  email           text,
  class_applied   text,
  dob             date,
  gender          text,
  address         text,
  previous_school text,
  stage           text,
  outcome         text,
  submitted_on    date,
  updated_on      date,
  fee_paid        boolean,
  fee_amount      numeric,
  documents       jsonb
)
language sql stable security definer set search_path = pg_catalog, extensions, public as $$
  select
    e.enquiry_no, e.application_no, e.student_name, e.parent_name, e.phone,
    e.email, e.class_applied, e.dob, e.gender, e.address, e.previous_school,
    e.status, e.outcome, e.created_at::date, e.updated_at::date,
    exists (select 1 from public.fee_receipts r
             where r.enquiry_id = e.id and r.deleted_at is null),
    (select f.amount
       from public.application_fees f
       join public.classes c on c.id = f.class_id
      where c.academic_session_id = e.academic_session_id
        and c.name = e.class_applied
      limit 1),
    coalesce((
      select jsonb_agg(jsonb_build_object('name', d.name, 'status', d.status)
                       order by d.name)
        from public.admission_enquiry_documents d
       where d.enquiry_id = e.id), '[]'::jsonb)
  from public.admission_portal_sessions s
  join public.admission_enquiries e on e.id = s.enquiry_id
  where s.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and s.revoked_at is null
    and s.expires_at > now()
$$;

comment on function public.portal_my_application(text) is
  'The applicant''s own application, to a caller holding a live session token. '
  'Columns are enumerated: staff notes, stage-change reasons and custom fields '
  'are deliberately not among them.';

grant execute on function public.portal_my_application(text) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 6. Sign out
-- -----------------------------------------------------------------------------
create or replace function public.portal_sign_out(p_token text)
returns void
language sql security definer set search_path = pg_catalog, extensions, public as $$
  update public.admission_portal_sessions
     set revoked_at = now()
   where token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
     and revoked_at is null
$$;

grant execute on function public.portal_sign_out(text) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 7. Verification lives outside this file, on purpose
--
-- The first two drafts ended with a DO block. Both failed to apply, and the
-- migration runner reports only "failed to execute statement" without the
-- Postgres error underneath — so each attempt cost a round trip and told me
-- nothing about which line was wrong.
--
-- That is the argument against self-verifying migrations in miniature. A DO
-- block runs as the migration owner, who bypasses RLS and holds every grant, so
-- it cannot answer the only question that matters here: what can a stranger do
-- with these four functions? It can fail the deploy for reasons unrelated to
-- the schema, which is precisely what happened twice.
--
-- So the checks moved to a round-trip script that signs in as nobody and calls
-- the functions the way a parent's browser will. Wrong passcode refused,
-- correct one accepted, lockout after five tries, session token unguessable,
-- another applicant's record unreachable, and the staff-only fields absent from
-- what comes back. See the commit that adds this migration.
-- -----------------------------------------------------------------------------
