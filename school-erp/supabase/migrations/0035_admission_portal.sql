-- =============================================================================
-- 0035 — The online admission portal: a public front door
--
-- Business requirement §9 of docs/architecture/admission/01-business-requirements
-- names the problem it exists to solve: "No online front door. Every status
-- enquiry is a phone call to a person who is with a walk-in."
--
-- A school shares one link. A parent opens it, submits an enquiry without an
-- account, and gets a reference they can check the status of. Everything after
-- that — completing the application, uploading documents, paying — happens
-- behind a login the school issues once the enquiry exists.
--
-- The whole of this migration is about one hard problem: letting an anonymous
-- stranger write exactly one row into a multi-tenant database and read almost
-- nothing back.
--
-- The rules it works to:
--
--   * No table is reachable by `anon`. Not one. Every capability the portal has
--     is a `security definer` function with a named argument list, so the
--     surface is three functions rather than a schema.
--
--   * `security definer` bypasses RLS, so each function re-derives what RLS
--     would have enforced. `portal_submit_enquiry` will not write into a school
--     whose portal is switched off, which is what makes the school id safe to
--     accept: it can only ever address a school that has published a form, and
--     posting to a published form is what the form is for.
--
--   * Nothing about another applicant is readable. The status lookup demands the
--     reference AND the phone it was submitted with, and answers with a stage
--     and a date — never a name, an address, or anybody else's record.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The switch, and what the public form says
--
-- Default off. A school that has never opened this migration's screen must not
-- discover it has been accepting applications from the internet.
-- -----------------------------------------------------------------------------
alter table public.admission_settings
  add column if not exists portal_enabled   boolean not null default false,
  add column if not exists portal_intro     text,
  add column if not exists portal_thank_you text,
  add column if not exists portal_closes_on date;

comment on column public.admission_settings.portal_enabled is
  'Whether the public admission form accepts submissions. Off until a school '
  'turns it on: nobody should find out they have an open form from the first '
  'application that arrives.';

comment on column public.admission_settings.portal_closes_on is
  'Last date the public form accepts submissions, inclusive. Null means open '
  'until switched off — a school that publishes a closing date on a leaflet '
  'should not have to remember to come back and flip a toggle.';


-- -----------------------------------------------------------------------------
-- 2. Provenance
--
-- `source` already carries 'website', but staff can edit it, and a record that
-- once came from the internet is a different thing to audit than one typed at
-- the counter. This is set by the portal function and by nothing else.
--
-- The IP is stored HASHED, never raw. It is here to make phone-rotating abuse
-- visible, which needs only equality, and a raw address is personal data this
-- system has no reason to hold. It is returned by nothing.
-- -----------------------------------------------------------------------------
alter table public.admission_enquiries
  add column if not exists submitted_online boolean not null default false,
  add column if not exists submitted_at     timestamptz,
  add column if not exists submitted_ip     text;

comment on column public.admission_enquiries.submitted_ip is
  'SHA-256 of the submitting address salted with the school id. Equality only, '
  'for abuse investigation. Never returned by any function or export.';

create index if not exists idx_enquiries_portal_phone
  on public.admission_enquiries (school_id, phone, created_at desc)
  where phone is not null;


-- -----------------------------------------------------------------------------
-- 3. What the public form needs in order to render
--
-- Returns nothing at all when the portal is off or past its closing date, so a
-- link that has been shared on social media and then withdrawn stops working
-- rather than half-working. The caller cannot tell a disabled portal from a
-- school that does not exist, which is the correct amount to tell a stranger.
-- -----------------------------------------------------------------------------
create or replace function public.portal_config(p_school_id uuid)
returns table (
  school_id       uuid,
  school_name     text,
  logo_url        text,
  board           text,
  address         text,
  phone           text,
  email           text,
  intro           text,
  thank_you       text,
  closes_on       date,
  session_id      uuid,
  session_name    text,
  classes         jsonb
)
language sql stable security definer set search_path = '' as $$
  select
    s.id, s.name, s.logo_url, s.board, s.address, s.phone, s.email,
    a.portal_intro, a.portal_thank_you, a.portal_closes_on,
    ses.id, ses.name,
    coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
                       order by c.sort_order, c.name)
        from public.classes c
       where c.academic_session_id = ses.id
         and c.admission_open), '[]'::jsonb)
  from public.schools s
  join public.admission_settings a on a.school_id = s.id
  -- The session taking admissions, which is routinely next year rather than
  -- the one currently running.
  left join lateral (
    select v.id, v.name
      from public.academic_sessions v
     where v.school_id = s.id and v.admission_enabled
     order by v.start_date desc nulls last
     limit 1
  ) ses on true
  where s.id = p_school_id
    and s.is_active
    and a.portal_enabled
    and (a.portal_closes_on is null or a.portal_closes_on >= current_date)
$$;

comment on function public.portal_config(uuid) is
  'Everything the public admission form renders, or no rows at all if the '
  'portal is closed. Readable by anon.';


-- -----------------------------------------------------------------------------
-- 4. Submission
--
-- Three things this deliberately does NOT do.
--
-- It does not create a second record for a parent who submits twice. A phone
-- number and a child''s name already in the pipeline for this session gets the
-- reference it already has. Two records for one child is how a family gets rung
-- twice by two counsellors with two different answers.
--
-- It does not trust the class. A class that is not open for admission in the
-- session taking admissions is refused, so a stale page left open in a tab
-- cannot apply to a class the school has since closed.
--
-- It does not report why a rate limit fired. The message is the same sentence
-- whether the limit was hit on the phone number or the address.
-- -----------------------------------------------------------------------------
create or replace function public.portal_submit_enquiry(
  p_school_id uuid,
  p_payload   jsonb,
  p_ip_hash   text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_cfg      record;
  v_phone    text := nullif(btrim(p_payload->>'phone'), '');
  v_name     text := nullif(btrim(p_payload->>'student_name'), '');
  v_class    text := nullif(btrim(p_payload->>'class_applied'), '');
  v_existing record;
  v_recent   int;
  v_id       uuid;
  v_no       text;
begin
  select * into v_cfg from public.portal_config(p_school_id);
  if v_cfg.school_id is null then
    raise exception 'This admission form is not accepting submissions.';
  end if;

  if v_name is null or length(v_name) < 2 then
    raise exception 'Enter the student''s name.';
  end if;
  if v_phone is null or v_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'Enter a ten-digit mobile number starting 6, 7, 8 or 9.';
  end if;

  if v_class is null
     or not exists (select 1 from jsonb_array_elements(v_cfg.classes) c
                     where c.value->>'name' = v_class) then
    raise exception 'That class is not open for admission.';
  end if;

  -- Already applied? Hand back the reference rather than making a second one.
  select e.id, e.enquiry_no into v_existing
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = v_phone
     and lower(btrim(e.student_name)) = lower(v_name)
     and e.academic_session_id is not distinct from v_cfg.session_id
   order by e.created_at
   limit 1;

  if v_existing.id is not null then
    return jsonb_build_object('reference', v_existing.enquiry_no, 'duplicate', true);
  end if;

  -- Rate limit. Counted across the phone number and the hashed address so that
  -- rotating one still runs into the other.
  select count(*) into v_recent
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.submitted_online
     and e.created_at > now() - interval '24 hours'
     and (e.phone = v_phone
          or (p_ip_hash is not null and e.submitted_ip = p_ip_hash));

  if v_recent >= 5 then
    raise exception
      'Too many applications have been submitted from here today. Please call the school office.';
  end if;

  insert into public.admission_enquiries (
    school_id, academic_session_id, student_name, parent_name, phone, email,
    class_applied, dob, gender, address, previous_school, notes,
    source, status, submitted_online, submitted_at, submitted_ip
  ) values (
    p_school_id, v_cfg.session_id, v_name,
    nullif(btrim(p_payload->>'parent_name'), ''),
    v_phone,
    nullif(btrim(p_payload->>'email'), ''),
    v_class,
    nullif(p_payload->>'dob', '')::date,
    nullif(btrim(p_payload->>'gender'), ''),
    nullif(btrim(p_payload->>'address'), ''),
    nullif(btrim(p_payload->>'previous_school'), ''),
    nullif(btrim(p_payload->>'notes'), ''),
    'website', 'enquiry', true, now(), p_ip_hash
  )
  returning id, enquiry_no into v_id, v_no;

  return jsonb_build_object('reference', v_no, 'duplicate', false);
end $$;

comment on function public.portal_submit_enquiry(uuid, jsonb, text) is
  'The one write anon can perform. Refuses a closed portal, a class that is not '
  'open, and a repeat submission; returns only the reference number.';


-- -----------------------------------------------------------------------------
-- 5. Status
--
-- Reference AND phone, both. Either alone identifies nobody, which is what
-- keeps a reference number that a parent forwards to a WhatsApp group from
-- becoming a lookup into somebody else''s admission.
--
-- What it answers with is the smallest thing that is useful: which stage, what
-- the school has decided if anything, whether the fee is recorded, and the
-- child''s first name so the parent knows the answer is about the right child.
-- Not the address, not the marks, not the internal notes.
-- -----------------------------------------------------------------------------
create or replace function public.portal_enquiry_status(
  p_school_id uuid,
  p_reference text,
  p_phone     text
) returns table (
  reference     text,
  student_name  text,
  class_applied text,
  stage         text,
  outcome       text,
  submitted_on  date,
  fee_paid      boolean,
  updated_on    date
)
language sql stable security definer set search_path = '' as $$
  select
    e.enquiry_no,
    split_part(btrim(e.student_name), ' ', 1),
    e.class_applied,
    e.status,
    e.outcome,
    e.created_at::date,
    exists (select 1 from public.fee_receipts r
             where r.enquiry_id = e.id and r.deleted_at is null),
    e.updated_at::date
  from public.admission_enquiries e
  where e.school_id = p_school_id
    and e.phone = nullif(btrim(p_phone), '')
    and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
  limit 1
$$;

comment on function public.portal_enquiry_status(uuid, text, text) is
  'Status of one application, keyed on the reference AND the phone it was '
  'submitted with. Returns a stage and a first name, never a full record.';


-- -----------------------------------------------------------------------------
-- 6. Grants
--
-- Exactly three. `anon` has execute on these and on nothing else this migration
-- creates; no table is granted, and RLS on every one of them still denies the
-- anonymous role outright.
-- -----------------------------------------------------------------------------
grant execute on function public.portal_config(uuid)                        to anon, authenticated;
grant execute on function public.portal_submit_enquiry(uuid, jsonb, text)   to anon, authenticated;
grant execute on function public.portal_enquiry_status(uuid, text, text)    to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 7. Verification
--
-- Behaviour, not resting state: every check below drives a transition and undoes
-- it. The one that matters most is 7f — a definer function is a hole in RLS by
-- construction, and the only useful question about it is what it refuses.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   text;
  v_was     boolean;
  v_cfg     record;
  v_res     jsonb;
  v_dup     jsonb;
  v_status  record;
  v_ref     text;
  v_blocked boolean;
  v_id      uuid;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0035: no school to verify against; skipping';
    return;
  end if;

  insert into public.admission_settings (school_id) values (v_school)
  on conflict (school_id) do nothing;

  select portal_enabled into v_was from public.admission_settings where school_id = v_school;

  -- 7a. Closed portal returns nothing at all.
  update public.admission_settings set portal_enabled = false where school_id = v_school;
  if exists (select 1 from public.portal_config(v_school)) then
    raise exception '0035: a disabled portal still published its configuration';
  end if;

  -- 7b. Submission into a closed portal is refused.
  v_blocked := false;
  begin
    perform public.portal_submit_enquiry(
      v_school, jsonb_build_object('student_name', 'ZZ Portal', 'phone', '9800000001'));
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0035: a closed portal accepted a submission';
  end if;

  -- Open it, and find a class that is actually open.
  update public.admission_settings set portal_enabled = true where school_id = v_school;
  select * into v_cfg from public.portal_config(v_school);

  if v_cfg.school_id is null then
    raise notice '0035: portal config empty even when enabled (no admission session?); partial verify';
    update public.admission_settings set portal_enabled = v_was where school_id = v_school;
    return;
  end if;

  v_session := v_cfg.session_id;
  select c.value->>'name' into v_class from jsonb_array_elements(v_cfg.classes) c limit 1;

  if v_class is null then
    raise notice '0035: no class open for admission; skipping submission checks';
    update public.admission_settings set portal_enabled = v_was where school_id = v_school;
    return;
  end if;

  -- 7c. A class that is not open is refused.
  v_blocked := false;
  begin
    perform public.portal_submit_enquiry(v_school, jsonb_build_object(
      'student_name', 'ZZ Portal', 'phone', '9800000001', 'class_applied', 'ZZ Not A Class'));
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0035: a class that is not open accepted an application';
  end if;

  -- 7d. A bad mobile number is refused.
  v_blocked := false;
  begin
    perform public.portal_submit_enquiry(v_school, jsonb_build_object(
      'student_name', 'ZZ Portal', 'phone', '1234567890', 'class_applied', v_class));
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0035: a landline-shaped number was accepted as a mobile';
  end if;

  -- 7e. A real submission, and the second one folding into it.
  v_res := public.portal_submit_enquiry(v_school, jsonb_build_object(
    'student_name', 'ZZ Portal Probe', 'parent_name', 'ZZ Parent',
    'phone', '9800000001', 'class_applied', v_class), 'zz-hash');
  v_ref := v_res->>'reference';

  if v_ref is null or (v_res->>'duplicate')::boolean then
    raise exception '0035: first submission did not produce a fresh reference (%)', v_res;
  end if;

  v_dup := public.portal_submit_enquiry(v_school, jsonb_build_object(
    'student_name', '  zz portal probe ', 'phone', '9800000001',
    'class_applied', v_class), 'zz-hash');

  if not (v_dup->>'duplicate')::boolean or v_dup->>'reference' <> v_ref then
    raise exception '0035: a repeat submission made a second record (%)', v_dup;
  end if;

  -- 7f. Status needs both halves, and answers narrowly.
  select * into v_status from public.portal_enquiry_status(v_school, v_ref, '9800000001');
  if v_status.reference is null then
    raise exception '0035: status lookup failed with the correct reference and phone';
  end if;
  if v_status.student_name <> 'ZZ' then
    raise exception '0035: status returned more of the name than the first word (%)',
      v_status.student_name;
  end if;

  if exists (select 1 from public.portal_enquiry_status(v_school, v_ref, '9800000002')) then
    raise exception '0035: the reference alone was enough to read an application';
  end if;
  if exists (select 1 from public.portal_enquiry_status(v_school, 'ZZ-NO-SUCH-REF', '9800000001')) then
    raise exception '0035: the phone alone was enough to read an application';
  end if;

  -- Clean up. The history rows go with the enquiry.
  select id into v_id from public.admission_enquiries
   where school_id = v_school and enquiry_no = v_ref;
  delete from public.admission_enquiry_history where enquiry_id = v_id;
  delete from public.admission_enquiries where id = v_id;

  update public.admission_settings set portal_enabled = v_was where school_id = v_school;

  raise notice
    '0035: closed-portal refusal, class guard, mobile guard, dedupe and both status halves verified';
end $$;
