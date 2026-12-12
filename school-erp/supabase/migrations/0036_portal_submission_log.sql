-- =============================================================================
-- 0036 — The portal's abuse log, off the enquiry record
--
-- 0035 put `submitted_ip` on `admission_enquiries` and its own comment claimed
-- the value was "never returned by any function or export". That was not true
-- the moment it was written: `getEnquiryWorkspace` selects `*` and hands the row
-- to a client component, so every hashed address would have been serialised into
-- the browser of every member of staff who opened an enquiry.
--
-- A salted hash is not an address, so the exposure was small. It was still the
-- wrong shape. Rate-limiting data belongs to the act of submitting, not to the
-- child being submitted, and putting it on the record meant every reader of the
-- record carried it whether they wanted it or not.
--
-- So it moves to its own table, which nothing selects `*` from.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The log
--
-- One row per accepted submission. Rejections are deliberately NOT recorded:
-- the function raises, and a raise rolls its own transaction back, so a row
-- written just before it would vanish anyway. Pretending otherwise would leave a
-- table that looks like an audit trail and is missing exactly the entries
-- somebody would go looking for.
--
-- The consequence is stated rather than hidden: this caps how many applications
-- one phone or one address can *land*, not how many times it can be refused.
-- Throttling malformed traffic is the web tier's job.
-- -----------------------------------------------------------------------------
create table if not exists public.admission_portal_submissions (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  enquiry_id uuid references public.admission_enquiries(id) on delete set null,
  -- SHA-256 of the submitting address salted with the school id, computed in
  -- the web tier. Equality only. There is no path back to an address from here,
  -- and no function returns this column.
  ip_hash    text,
  phone      text,
  outcome    text not null check (outcome in ('accepted', 'duplicate')),
  created_at timestamptz not null default now()
);

comment on table public.admission_portal_submissions is
  'One row per application accepted through the public form, for rate limiting '
  'and abuse investigation. Deliberately separate from admission_enquiries so a '
  'select * on the record cannot carry it.';

create index if not exists idx_portal_subs_rate
  on public.admission_portal_submissions (school_id, created_at desc);
create index if not exists idx_portal_subs_phone
  on public.admission_portal_submissions (school_id, phone, created_at desc);
create index if not exists idx_portal_subs_ip
  on public.admission_portal_submissions (school_id, ip_hash, created_at desc)
  where ip_hash is not null;

select public.apply_tenant_rls('admission_portal_submissions', 'admissions');

insert into iam.scope_map
  (table_name, resource_path, note, generated)
values
  ('admission_portal_submissions', 'admission.enquiries',
   'Reaches a class only through the enquiry, like the marks table. Admission '
   'staff hold school scope.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('admission_portal_submissions', 'admissions');


-- -----------------------------------------------------------------------------
-- 2. Carry across what 0035 already recorded, then drop the column
-- -----------------------------------------------------------------------------
insert into public.admission_portal_submissions
  (school_id, enquiry_id, ip_hash, phone, outcome, created_at)
select e.school_id, e.id, e.submitted_ip, e.phone, 'accepted', coalesce(e.submitted_at, e.created_at)
  from public.admission_enquiries e
 where e.submitted_online;

alter table public.admission_enquiries drop column if exists submitted_ip;


-- -----------------------------------------------------------------------------
-- 3. The submission function, rate-limiting off the log
--
-- Otherwise unchanged from 0035: same refusals, same dedupe, same narrow return.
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
    insert into public.admission_portal_submissions
      (school_id, enquiry_id, ip_hash, phone, outcome)
    values (p_school_id, v_existing.id, p_ip_hash, v_phone, 'duplicate');

    return jsonb_build_object('reference', v_existing.enquiry_no, 'duplicate', true);
  end if;

  -- Counted across the phone number and the hashed address, so rotating one
  -- still runs into the other.
  select count(*) into v_recent
    from public.admission_portal_submissions s
   where s.school_id = p_school_id
     and s.created_at > now() - interval '24 hours'
     and (s.phone = v_phone
          or (p_ip_hash is not null and s.ip_hash = p_ip_hash));

  if v_recent >= 5 then
    raise exception
      'Too many applications have been submitted from here today. Please call the school office.';
  end if;

  insert into public.admission_enquiries (
    school_id, academic_session_id, student_name, parent_name, phone, email,
    class_applied, dob, gender, address, previous_school, notes,
    source, status, submitted_online, submitted_at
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
    'website', 'enquiry', true, now()
  )
  returning id, enquiry_no into v_id, v_no;

  insert into public.admission_portal_submissions
    (school_id, enquiry_id, ip_hash, phone, outcome)
  values (p_school_id, v_id, p_ip_hash, v_phone, 'accepted');

  return jsonb_build_object('reference', v_no, 'duplicate', false);
end $$;

grant execute on function public.portal_submit_enquiry(uuid, jsonb, text) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 4. Verification
--
-- The claim under test is the one 0035 got wrong: that the record a member of
-- staff reads does not carry the submitter's address in any form.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_cfg    record;
  v_class  text;
  v_was    boolean;
  v_res    jsonb;
  v_id     uuid;
  v_logged int;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0036: no school to verify against; skipping';
    return;
  end if;

  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'admission_enquiries'
       and column_name = 'submitted_ip'
  ) then
    raise exception '0036: submitted_ip is still on the enquiry record';
  end if;

  select portal_enabled into v_was from public.admission_settings where school_id = v_school;
  update public.admission_settings set portal_enabled = true where school_id = v_school;

  select * into v_cfg from public.portal_config(v_school);
  select c.value->>'name' into v_class from jsonb_array_elements(coalesce(v_cfg.classes, '[]'::jsonb)) c limit 1;

  if v_class is null then
    raise notice '0036: no class open for admission; column check only';
    update public.admission_settings set portal_enabled = v_was where school_id = v_school;
    return;
  end if;

  v_res := public.portal_submit_enquiry(v_school, jsonb_build_object(
    'student_name', 'ZZ Log Probe', 'phone', '9800000077', 'class_applied', v_class), 'zz-ip-hash');

  select id into v_id from public.admission_enquiries
   where school_id = v_school and enquiry_no = v_res->>'reference';

  select count(*) into v_logged from public.admission_portal_submissions
   where enquiry_id = v_id and outcome = 'accepted' and ip_hash = 'zz-ip-hash';
  if v_logged <> 1 then
    raise exception '0036: the accepted submission was not logged (% rows)', v_logged;
  end if;

  -- A duplicate is logged as one, and still makes no second record.
  perform public.portal_submit_enquiry(v_school, jsonb_build_object(
    'student_name', 'ZZ Log Probe', 'phone', '9800000077', 'class_applied', v_class), 'zz-ip-hash');

  select count(*) into v_logged from public.admission_portal_submissions
   where enquiry_id = v_id;
  if v_logged <> 2 then
    raise exception '0036: the duplicate was not logged (% rows)', v_logged;
  end if;

  if (select count(*) from public.admission_enquiries
       where school_id = v_school and phone = '9800000077') <> 1 then
    raise exception '0036: the duplicate created a second enquiry';
  end if;

  delete from public.admission_portal_submissions where enquiry_id = v_id;
  delete from public.admission_enquiry_history where enquiry_id = v_id;
  delete from public.admission_enquiries where id = v_id;
  update public.admission_settings set portal_enabled = v_was where school_id = v_school;

  raise notice '0036: the address hash is off the record, and both outcomes are logged';
end $$;
