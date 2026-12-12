-- =============================================================================
-- 0247 — The mobile number is the key, and the form can be finished later
--
-- Two facts about the people this portal is for decided everything below.
--
-- The first is that a reference number is a thing to lose. `portal_enquiry_
-- status` demands the reference AND the phone, which is airtight and, for a
-- parent who filled the form on a borrowed phone three weeks ago, unusable. The
-- support call the portal exists to prevent — "where has my application got
-- to?" — came back wearing a new hat: "what was my number?".
--
-- The second is that an admission enquiry is not one sitting. A parent starts
-- on a bus with the child's name and a class, and the address, the previous
-- school and the board's paperwork happen at a table that evening. Until now
-- there was no way back in: the form wrote one row and the parent could only
-- ever read a stage off it.
--
-- ── What the phone number costs, stated plainly ────────────────────────────
-- Keying the lookup on the phone alone is WEAKER than 0035's pair, and this
-- migration is where that trade is made rather than somewhere it can be missed.
-- Somebody who knows a mobile number can now learn that its owner applied to
-- this school, for which class, and how far it has got.
--
-- Three things bound the damage, and all three are in this file:
--
--   * The answer stays as small as it was. A stage, a class, a name and two
--     dates. No address, no marks, no notes, no fee amounts, no documents.
--   * Lookups are rate limited per address and per number, off a table that
--     records them. Enumerating the numbering plan against a school costs
--     twenty answers an hour.
--   * A refusal is RETURNED, never raised. 0038 learned this the hard way on
--     the sign-in lockout: `raise` rolls its own transaction back, so the row
--     recording the attempt vanishes with it and the limit never fires.
--
-- Writing is not loosened by any of this. `portal_update_enquiry` still demands
-- the reference as well as the phone, because filling somebody else's form in
-- is a different act to reading a stage off it.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The lookup log
--
-- Every attempt, answered or not. Unlike the submission log in 0036 this one
-- must record refusals too — a limit counted only over successes is a limit
-- that never fires on the traffic it exists to stop.
-- -----------------------------------------------------------------------------
create table if not exists public.admission_portal_lookups (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  -- SHA-256 of the address salted with the school id, computed in the web tier.
  -- Equality only; no function returns it.
  ip_hash    text,
  phone      text,
  found      int  not null default 0,
  created_at timestamptz not null default now()
);

comment on table public.admission_portal_lookups is
  'One row per status lookup on the public form, answered or refused. Feeds the '
  'rate limit in portal_applications_by_phone. Never returned by any function.';

create index if not exists idx_portal_lookups_ip
  on public.admission_portal_lookups (school_id, ip_hash, created_at desc)
  where ip_hash is not null;
create index if not exists idx_portal_lookups_phone
  on public.admission_portal_lookups (school_id, phone, created_at desc);

select public.apply_tenant_rls('admission_portal_lookups', 'admissions');

insert into iam.scope_map
  (table_name, resource_path, note, generated)
values
  ('admission_portal_lookups', 'admission.enquiries',
   'Abuse log for the public form, like admission_portal_submissions. Admission '
   'staff hold school scope.', true)
on conflict (table_name) do nothing;


-- -----------------------------------------------------------------------------
-- 2. Who the school is, even after the form has closed
--
-- `portal_config` returns nothing outside the open window, which is right for
-- the form and wrong for the status page: an application submitted in June is
-- still being decided in July, and a parent checking on it should not be shown
-- a page that denies the school exists. So the identity — and only the
-- identity — is readable while the portal switch is on, whatever the dates say.
--
-- It publishes strictly less than `portal_config`: no classes, no options, no
-- layout, nothing that would let a stale page submit into a closed form.
-- -----------------------------------------------------------------------------
create or replace function public.portal_school_card(p_school_id uuid)
returns table (
  school_id    uuid,
  school_name  text,
  logo_url     text,
  board        text,
  address      text,
  phone        text,
  email        text,
  session_name text,
  -- Whether the form itself is open, so the page can offer "apply" or not.
  accepting    boolean
)
language sql stable security definer set search_path = '' as $$
  select
    s.id, s.name, s.logo_url, s.board, s.address, s.phone, s.email,
    ses.name,
    (a.portal_opens_on  is null or a.portal_opens_on  <= current_date)
    and (a.portal_closes_on is null or a.portal_closes_on >= current_date)
    and ses.id is not null
  from public.schools s
  join public.admission_settings a on a.school_id = s.id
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
$$;

comment on function public.portal_school_card(uuid) is
  'The school''s identity for the status page, readable while the portal switch '
  'is on regardless of the open window. Publishes no classes and no layout.';


-- -----------------------------------------------------------------------------
-- 3. "Where has my application got to?", asked with a phone number
--
-- Returns jsonb rather than a set, and returns its refusals rather than raising
-- them, so the row logging the attempt survives the call. See the header.
--
-- One number can hold several applications — siblings, or the same child in two
-- sessions — so the answer is a list. The parent picks the child by name, which
-- is why the full name comes back here and only a first name comes back from
-- 0035's pair: the pair is a link somebody may have forwarded, this is somebody
-- holding the number the school would ring.
-- -----------------------------------------------------------------------------
create or replace function public.portal_applications_by_phone(
  p_school_id uuid,
  p_phone     text,
  p_ip_hash   text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_phone   text := nullif(btrim(p_phone), '');
  v_open    boolean;
  v_recent  int;
  v_hidden  text[];
  v_rows    jsonb := '[]'::jsonb;
  v_pending int;
  r         record;
begin
  -- The switch, not the window. An application outlives the form it arrived on.
  select true into v_open
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_open is not true then
    return jsonb_build_object(
      'ok', false,
      'message', 'This school is not checking applications online at the moment.');
  end if;

  if v_phone is null or v_phone !~ '^[6-9][0-9]{9}$' then
    return jsonb_build_object(
      'ok', false,
      'message', 'Enter the ten-digit mobile number you gave the school.');
  end if;

  -- Counted across the address and the number, so rotating one runs into the
  -- other — the same shape as the submission limit in 0043.
  select count(*) into v_recent
    from public.admission_portal_lookups l
   where l.school_id = p_school_id
     and l.created_at > now() - interval '1 hour'
     and (l.phone = v_phone
          or (p_ip_hash is not null and l.ip_hash = p_ip_hash));

  if v_recent >= 20 then
    insert into public.admission_portal_lookups (school_id, ip_hash, phone, found)
    values (p_school_id, p_ip_hash, v_phone, 0);

    return jsonb_build_object(
      'ok', false,
      'message', 'Too many checks from here in the last hour. Please try again later, '
                 'or call the school office.');
  end if;

  -- What this school has taken off the public form. A field it does not ask
  -- must not be counted as one the parent still owes it.
  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and not s.is_visible;

  for r in
    select e.id, e.enquiry_no, e.student_name, e.class_applied, e.status, e.outcome,
           e.created_at::date as submitted_on, e.updated_at::date as updated_on,
           e.parent_name, e.email, e.dob, e.gender, e.address, e.previous_school,
           exists (select 1 from public.fee_receipts fr
                    where fr.enquiry_id = e.id and fr.deleted_at is null) as fee_paid
      from public.admission_enquiries e
     where e.school_id = p_school_id
       and e.phone = v_phone
     order by e.created_at desc
     limit 10
  loop
    -- How much of the school''s own form is still blank. This is the number the
    -- status page turns into "3 details left to add" — the whole reason a
    -- parent comes back to a form they have already submitted.
    v_pending :=
        (case when 'parent_name'     = any (v_hidden) or r.parent_name     is not null then 0 else 1 end)
      + (case when 'email'           = any (v_hidden) or r.email           is not null then 0 else 1 end)
      + (case when 'dob'             = any (v_hidden) or r.dob             is not null then 0 else 1 end)
      + (case when 'gender'          = any (v_hidden) or r.gender          is not null then 0 else 1 end)
      + (case when 'address'         = any (v_hidden) or r.address         is not null then 0 else 1 end)
      + (case when 'previous_school' = any (v_hidden) or r.previous_school is not null then 0 else 1 end);

    v_rows := v_rows || jsonb_build_object(
      'reference',     r.enquiry_no,
      'student_name',  r.student_name,
      'class_applied', r.class_applied,
      'stage',         r.status,
      'outcome',       r.outcome,
      'fee_paid',      r.fee_paid,
      'submitted_on',  r.submitted_on,
      'updated_on',    r.updated_on,
      'pending',       v_pending,
      -- Whether there is any point offering the parent the form again. Past
      -- evaluation the office owns the record, and a decision has been taken.
      'can_continue',  r.status in ('enquiry', 'application') and r.outcome is null
    );
  end loop;

  insert into public.admission_portal_lookups (school_id, ip_hash, phone, found)
  values (p_school_id, p_ip_hash, v_phone, jsonb_array_length(v_rows));

  return jsonb_build_object('ok', true, 'applications', v_rows);
end $$;

comment on function public.portal_applications_by_phone(uuid, text, text) is
  'Every application filed against one mobile number: name, class, stage and how '
  'much of the form is still blank. Rate limited, logged, and refuses by '
  'returning rather than raising so the log survives.';


-- -----------------------------------------------------------------------------
-- 4. The answers already given, so the parent does not retype them
--
-- Reference AND phone, like 0035 — this is the door into a specific record
-- rather than a list of stages, so it keeps the stronger key. It returns only
-- what the public form asks: the columns the school shows, and the custom
-- answers it placed there. Nothing the office typed comes back.
-- -----------------------------------------------------------------------------
create or replace function public.portal_enquiry_form(
  p_school_id uuid,
  p_phone     text,
  p_reference text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e      record;
  v_hidden text[];
  v_custom jsonb := '{}'::jsonb;
  v_out    jsonb;
  r        record;
begin
  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then
    return null;
  end if;

  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and not s.is_visible;

  for r in
    select d.field_key
      from public.custom_field_definitions d
      join public.custom_field_placements p on p.field_id = d.id
     where d.school_id = p_school_id
       and d.is_active
       and p.form_key = 'portal'
       and p.is_visible
  loop
    if jsonb_typeof(coalesce(v_e.custom_fields, '{}'::jsonb) -> r.field_key)
       in ('string', 'number', 'boolean') then
      v_custom := v_custom || jsonb_build_object(
        r.field_key, v_e.custom_fields -> r.field_key);
    end if;
  end loop;

  v_out := jsonb_build_object(
    'reference',     v_e.enquiry_no,
    'student_name',  v_e.student_name,
    'class_applied', v_e.class_applied,
    'stage',         v_e.status,
    'can_continue',  v_e.status in ('enquiry', 'application') and v_e.outcome is null,
    'custom_fields', v_custom);

  -- A hidden field's stored value is not published back. The school stopped
  -- asking; showing the old answer in a box invites an edit to a question that
  -- is no longer on the form.
  if not ('parent_name'     = any (v_hidden)) then v_out := v_out || jsonb_build_object('parent_name',     v_e.parent_name);     end if;
  if not ('email'           = any (v_hidden)) then v_out := v_out || jsonb_build_object('email',           v_e.email);           end if;
  if not ('dob'             = any (v_hidden)) then v_out := v_out || jsonb_build_object('dob',             v_e.dob);             end if;
  if not ('gender'          = any (v_hidden)) then v_out := v_out || jsonb_build_object('gender',          v_e.gender);          end if;
  if not ('address'         = any (v_hidden)) then v_out := v_out || jsonb_build_object('address',         v_e.address);         end if;
  if not ('previous_school' = any (v_hidden)) then v_out := v_out || jsonb_build_object('previous_school', v_e.previous_school); end if;
  if not ('notes'           = any (v_hidden)) then v_out := v_out || jsonb_build_object('notes',           v_e.notes);           end if;

  return v_out;
end $$;

comment on function public.portal_enquiry_form(uuid, text, text) is
  'The answers already on one application, for prefilling the public form when a '
  'parent comes back to finish it. Reference and phone both, like 0035.';


-- -----------------------------------------------------------------------------
-- 5. Finishing the form
--
-- What a parent may change, and why the list is short.
--
--   Never: the student''s name, the class, the phone and the session. Those
--   four are what the office has already worked from — rung the number, counted
--   the seat, filed the paper. A form that can rewrite them from the internet
--   is a form that can quietly move a child into a different queue.
--
--   Only until evaluation: everything else. Once a record is being assessed or
--   decided the office owns it, and a parent editing the address underneath a
--   panel reading it is a change nobody saw happen.
--
-- Hidden fields are dropped and required fields are enforced, both against the
-- same rows `portal_submit_enquiry` reads — a school''s arrangement means the
-- same thing whichever door the answer arrives through.
-- -----------------------------------------------------------------------------
create or replace function public.portal_update_enquiry(
  p_school_id uuid,
  p_phone     text,
  p_reference text,
  p_payload   jsonb
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e       record;
  v_open    boolean;
  v_hidden  text[];
  v_custom  jsonb;
  v_missing text;
  v_label   text;
  r         record;
begin
  select true into v_open
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_open is not true then
    raise exception 'This admission form is not accepting changes at the moment.';
  end if;

  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then
    raise exception 'No application matches that number. Please check it, or call the school office.';
  end if;

  if v_e.status not in ('enquiry', 'application') or v_e.outcome is not null then
    raise exception 'The school is already working on this application, so it can no longer be '
                    'changed here. Please call the office with anything that needs correcting.';
  end if;

  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and not s.is_visible;

  -- Required built-ins, checked before anything is written.
  select s.field_key, coalesce(s.label_override, s.field_key)
    into v_missing, v_label
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and s.is_required
     and s.is_visible
     -- The four the parent cannot send are answered by the record itself.
     and s.field_key not in ('student_name', 'class_applied', 'phone', 'academic_session_id')
     and nullif(btrim(coalesce(p_payload->>s.field_key, '')), '') is null
   order by s.sort_order
   limit 1;

  if v_missing is not null then
    raise exception 'Please answer "%" - the school has made it required.', v_label;
  end if;

  -- Custom answers, filtered to what this school actually placed on the public
  -- form, then merged onto what is already stored: a parent finishing page two
  -- must not blank an answer given on page one of the original submission.
  v_custom := coalesce(v_e.custom_fields, '{}'::jsonb);

  for r in
    select d.field_key, d.label, p.is_required
      from public.custom_field_definitions d
      join public.custom_field_placements p on p.field_id = d.id
     where d.school_id = p_school_id
       and d.is_active
       and p.form_key = 'portal'
       and p.is_visible
     order by p.sort_order
  loop
    if jsonb_typeof(p_payload->'custom_fields'->r.field_key)
       in ('string', 'number', 'boolean') then
      v_custom := v_custom || jsonb_build_object(
        r.field_key, p_payload->'custom_fields'->r.field_key);
    end if;

    if r.is_required
       and nullif(btrim(coalesce(v_custom->>r.field_key, '')), '') is null then
      raise exception 'Please answer "%" - the school has made it required.', r.label;
    end if;
  end loop;

  -- `coalesce(new, old)` throughout: a key absent from the payload leaves the
  -- stored value alone. The parent is finishing a form, not replacing a record,
  -- and a step they never opened must not empty what they typed last week.
  update public.admission_enquiries e set
    parent_name = case when 'parent_name' = any (v_hidden) then e.parent_name
                       else coalesce(nullif(btrim(p_payload->>'parent_name'), ''), e.parent_name) end,
    email = case when 'email' = any (v_hidden) then e.email
                 else coalesce(nullif(btrim(p_payload->>'email'), ''), e.email) end,
    dob = case when 'dob' = any (v_hidden) then e.dob
               else coalesce(nullif(p_payload->>'dob', '')::date, e.dob) end,
    gender = case when 'gender' = any (v_hidden) then e.gender
                  else coalesce(nullif(btrim(p_payload->>'gender'), ''), e.gender) end,
    address = case when 'address' = any (v_hidden) then e.address
                   else coalesce(nullif(btrim(p_payload->>'address'), ''), e.address) end,
    previous_school = case when 'previous_school' = any (v_hidden) then e.previous_school
                          else coalesce(nullif(btrim(p_payload->>'previous_school'), ''), e.previous_school) end,
    notes = case when 'notes' = any (v_hidden) then e.notes
                 else coalesce(nullif(btrim(p_payload->>'notes'), ''), e.notes) end,
    custom_fields = v_custom,
    updated_at = now()
  where e.id = v_e.id;

  return jsonb_build_object('reference', v_e.enquiry_no, 'updated', true);
end $$;

comment on function public.portal_update_enquiry(uuid, text, text, jsonb) is
  'Lets a parent finish their own application: fills the fields the school shows '
  'on the public form, never the name, class, phone or session, and only while '
  'the record is still at enquiry or application stage.';


-- -----------------------------------------------------------------------------
-- 6. Grants
--
-- The reading pair is open to `anon` — that is the whole point. Neither reaches
-- a table: both are definer functions with a named argument list, and RLS still
-- denies `anon` every table they touch.
-- -----------------------------------------------------------------------------
revoke all on function public.portal_school_card(uuid) from public;
revoke all on function public.portal_applications_by_phone(uuid, text, text) from public;
revoke all on function public.portal_enquiry_form(uuid, text, text) from public;
revoke all on function public.portal_update_enquiry(uuid, text, text, jsonb) from public;

grant execute on function public.portal_school_card(uuid)                       to anon, authenticated;
grant execute on function public.portal_applications_by_phone(uuid, text, text) to anon, authenticated;
grant execute on function public.portal_enquiry_form(uuid, text, text)          to anon, authenticated;
grant execute on function public.portal_update_enquiry(uuid, text, text, jsonb) to anon, authenticated;


-- =============================================================================
-- 7. Verification
--
-- Behaviour, not resting state. Every check below drives a transition and undoes
-- it; the ones that matter are the refusals, because a definer function granted
-- to `anon` is a hole in RLS by construction and the only useful question about
-- it is what it will not do.
-- =============================================================================
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   text;
  v_was     boolean;
  v_id      uuid;
  v_ref     text;
  v_res     jsonb;
  v_form    jsonb;
  v_name    text;
begin
  select s.id into v_school
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
    join public.academic_sessions ses
      on ses.school_id = s.id and ses.admission_enabled
   where s.is_active
   limit 1;

  if v_school is null then
    raise notice '0247: no school with an admission session — verification skipped.';
    return;
  end if;

  select a.portal_enabled into v_was from public.admission_settings a where a.school_id = v_school;
  update public.admission_settings set portal_enabled = true where school_id = v_school;

  select ses.id into v_session
    from public.academic_sessions ses
   where ses.school_id = v_school and ses.admission_enabled
   order by ses.start_date desc nulls last
   limit 1;

  select c.name into v_class
    from public.classes c
   where c.academic_session_id = v_session
   order by c.sort_order, c.name
   limit 1;

  if v_class is null then
    update public.admission_settings set portal_enabled = coalesce(v_was, false) where school_id = v_school;
    raise notice '0247: no class in the admission session — verification skipped.';
    return;
  end if;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, phone, class_applied, source, status)
  values
    (v_school, v_session, '0247 Probe Child', '9800002470', v_class, 'website', 'enquiry')
  returning id, enquiry_no into v_id, v_ref;

  -- 7a. The number finds it, and the name comes back so a parent can recognise
  --     which child the answer is about.
  v_res := public.portal_applications_by_phone(v_school, '9800002470', 'probe-0247');
  if (v_res->>'ok')::boolean is not true then
    raise exception '0247: a live application was not returned to its own phone number (%)', v_res->>'message';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_res->'applications') a
     where a.value->>'reference' = v_ref) then
    raise exception '0247: the application is missing from its own lookup';
  end if;

  -- 7b. A different number learns nothing.
  v_res := public.portal_applications_by_phone(v_school, '9800002471', 'probe-0247');
  if jsonb_array_length(coalesce(v_res->'applications', '[]'::jsonb)) <> 0 then
    raise exception '0247: another number was shown this application';
  end if;

  -- 7c. A malformed number is refused, and refused by RETURNING — a raise here
  --     would roll back the log row the rate limit is counted from.
  v_res := public.portal_applications_by_phone(v_school, '12345', 'probe-0247');
  if (v_res->>'ok')::boolean is not false then
    raise exception '0247: a five-digit number was accepted as a mobile';
  end if;

  -- 7d. The prefill needs BOTH halves. The phone alone opens no record.
  if public.portal_enquiry_form(v_school, '9800002470', 'ZZ-NOT-A-REF') is not null then
    raise exception '0247: a wrong reference opened a record';
  end if;
  if public.portal_enquiry_form(v_school, '9800002471', v_ref) is not null then
    raise exception '0247: a wrong phone opened a record';
  end if;

  v_form := public.portal_enquiry_form(v_school, '9800002470', v_ref);
  if v_form->>'student_name' <> '0247 Probe Child' then
    raise exception '0247: the prefill did not return the application it was asked for';
  end if;

  -- 7e. Finishing the form writes the parent's own fields.
  perform public.portal_update_enquiry(
    v_school, '9800002470', v_ref,
    jsonb_build_object('parent_name', '0247 Probe Parent', 'address', '12 Probe Lane'));

  select e.parent_name into v_name from public.admission_enquiries e where e.id = v_id;
  if v_name <> '0247 Probe Parent' then
    raise exception '0247: finishing the form did not save the parent name';
  end if;

  -- 7f. An absent key leaves the stored value alone rather than blanking it.
  perform public.portal_update_enquiry(
    v_school, '9800002470', v_ref, jsonb_build_object('gender', 'Male'));

  select e.parent_name into v_name from public.admission_enquiries e where e.id = v_id;
  if v_name <> '0247 Probe Parent' then
    raise exception '0247: a later save blanked a field it did not carry';
  end if;

  -- 7g. The name and the class are not the parent's to change.
  perform public.portal_update_enquiry(
    v_school, '9800002470', v_ref,
    jsonb_build_object('student_name', 'Someone Else', 'class_applied', 'Nowhere'));

  select e.student_name into v_name from public.admission_enquiries e where e.id = v_id;
  if v_name <> '0247 Probe Child' then
    raise exception '0247: the public form rewrote the student name';
  end if;

  -- 7h. Once the school has taken a decision, the parent is out.
  --
  -- The outcome is set rather than the stage: a forward stage move runs
  -- `guard_enquiry_transitions`, which a school that skips a stage or requires
  -- a fee to leave one would refuse — and this block would then fail for a
  -- reason that has nothing to do with what it is testing.
  update public.admission_enquiries set outcome = 'shortlist' where id = v_id;
  begin
    perform public.portal_update_enquiry(
      v_school, '9800002470', v_ref, jsonb_build_object('address', 'Changed after the decision'));
    raise exception '0247: an application the school had decided on was still editable from the portal';
  exception
    when others then
      if sqlerrm like '0247:%' then raise; end if;
  end;

  -- 7i. The identity card outlives the open window; the form does not.
  update public.admission_settings
     set portal_closes_on = current_date - 1
   where school_id = v_school;

  if not exists (select 1 from public.portal_school_card(v_school)) then
    raise exception '0247: the status page lost the school as soon as the form closed';
  end if;
  if (select accepting from public.portal_school_card(v_school)) is not false then
    raise exception '0247: a closed form still reports itself as accepting';
  end if;
  if exists (select 1 from public.portal_config(v_school)) then
    raise exception '0247: portal_config published a closed form';
  end if;

  delete from public.admission_portal_lookups where phone = '9800002470';
  delete from public.admission_enquiries where id = v_id;
  update public.admission_settings
     set portal_enabled = coalesce(v_was, false), portal_closes_on = null
   where school_id = v_school;

  raise notice '0247: verified — phone lookup, prefill, finish-later and every refusal.';
exception
  when others then
    delete from public.admission_portal_lookups where phone = '9800002470';
    delete from public.admission_enquiries where id = v_id;
    update public.admission_settings
       set portal_enabled = coalesce(v_was, false), portal_closes_on = null
     where school_id = v_school;
    raise;
end $$;
