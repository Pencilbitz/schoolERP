-- =============================================================================
-- 0043 — The public form submits what the school configured, and only that
--
-- `portal_submit_enquiry` was written when the portal asked a fixed list of ten
-- questions. Now a school can add its own, hide the ones it does not want, and
-- make any of them mandatory — and none of that reached the one function that
-- actually writes the row.
--
-- Two holes, and they point in opposite directions:
--
--   Nothing captured a custom field's answer. A school could place "previous
--   board" on the online form, a parent could fill it in, and the value went
--   nowhere. Worse than not offering the field.
--
--   Nothing enforced a requirement. `checkRequiredFields` runs in the parent's
--   browser, which is exactly the place a requirement does not hold — this is an
--   anonymous endpoint and the browser is the attacker's own.
--
-- On trusting the payload: it is not trusted at all. The custom answers are
-- filtered against the placements this school actually has on `portal`, so a
-- submitted key that is not placed, not visible, or belongs to another tenant is
-- dropped rather than written. A hidden built-in field's value is dropped for
-- the same reason: hidden means not asked, and a form that quietly records an
-- answer to a question it did not put on screen is worse than one that loses it.
--
-- Rebased on 0036, not 0035. 0036 dropped `submitted_ip` from the enquiry row
-- and moved it into `admission_portal_submissions`; editing 0035's copy of this
-- function would have silently reintroduced the column and dropped the
-- submission log with it. A `create or replace` of a function that a later
-- migration already rewrote is the same drift trap as `create table if not
-- exists` — read the newest definition, never the one that introduced it.
-- =============================================================================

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
  v_hidden   text[];
  v_custom   jsonb := '{}'::jsonb;
  v_missing  text;
  v_label    text;
  r          record;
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

  -- ---------------------------------------------------------------------
  -- What this school hid. Their values are dropped, not stored: a question
  -- taken off the form is a question that was not asked.
  -- ---------------------------------------------------------------------
  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and not s.is_visible;

  -- ---------------------------------------------------------------------
  -- Required built-in fields. Checked before anything is written, so a
  -- rejected submission leaves nothing behind.
  -- ---------------------------------------------------------------------
  select s.field_key, coalesce(s.label_override, s.field_key)
    into v_missing, v_label
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and s.is_required
     and s.is_visible
     and nullif(btrim(coalesce(p_payload->>s.field_key, '')), '') is null
   order by s.sort_order
   limit 1;

  if v_missing is not null then
    raise exception 'Please answer "%" - the school has made it required.', v_label;
  end if;

  -- ---------------------------------------------------------------------
  -- Custom answers, filtered to what this school actually placed on the
  -- public form. The payload proposes; the placements decide.
  -- ---------------------------------------------------------------------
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
    if jsonb_typeof(p_payload->'custom_fields'->r.field_key) in ('string','number','boolean') then
      v_custom := v_custom || jsonb_build_object(
        r.field_key, p_payload->'custom_fields'->r.field_key);
    end if;

    if r.is_required
       and nullif(btrim(coalesce(v_custom->>r.field_key, '')), '') is null then
      raise exception 'Please answer "%" - the school has made it required.', r.label;
    end if;
  end loop;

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
  -- still runs into the other. 0036 moved this off the enquiry row.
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
    custom_fields, source, status, submitted_online, submitted_at
  ) values (
    p_school_id, v_cfg.session_id, v_name,
    case when 'parent_name'     = any (v_hidden) then null else nullif(btrim(p_payload->>'parent_name'), '') end,
    v_phone,
    case when 'email'           = any (v_hidden) then null else nullif(btrim(p_payload->>'email'), '') end,
    v_class,
    case when 'dob'             = any (v_hidden) then null else nullif(p_payload->>'dob', '')::date end,
    case when 'gender'          = any (v_hidden) then null else nullif(btrim(p_payload->>'gender'), '') end,
    case when 'address'         = any (v_hidden) then null else nullif(btrim(p_payload->>'address'), '') end,
    case when 'previous_school' = any (v_hidden) then null else nullif(btrim(p_payload->>'previous_school'), '') end,
    case when 'notes'           = any (v_hidden) then null else nullif(btrim(p_payload->>'notes'), '') end,
    v_custom,
    'website', 'enquiry', true, now()
  )
  returning id, enquiry_no into v_id, v_no;

  insert into public.admission_portal_submissions
    (school_id, enquiry_id, ip_hash, phone, outcome)
  values (p_school_id, v_id, p_ip_hash, v_phone, 'accepted');

  return jsonb_build_object('reference', v_no, 'duplicate', false);
end $$;

comment on function public.portal_submit_enquiry(uuid, jsonb, text) is
  'The one write anon can perform. Refuses a closed portal, a class that is not '
  'open, a repeat submission and an unanswered required field; stores only the '
  'custom answers this school actually placed on the public form.';


-- -----------------------------------------------------------------------------
-- Verification — a submission is attempted for real and then removed.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_class  text;
  v_field  uuid;
  v_result jsonb;
  v_row    record;
  v_failed boolean;
begin
  select s.id into v_school
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.is_active and a.portal_enabled
     and (a.portal_closes_on is null or a.portal_closes_on >= current_date)
   limit 1;

  if v_school is null then
    raise notice '0043: no school with an open portal; skipping verification';
    return;
  end if;

  select c.value->>'name' into v_class
    from public.portal_config(v_school) p,
         jsonb_array_elements(p.classes) c
   limit 1;

  if v_class is null then
    raise notice '0043: no class open for admission; skipping verification';
    return;
  end if;

  -- A custom field placed on the portal and made required there.
  insert into public.custom_field_definitions
    (school_id, field_key, label, field_type, stakeholder)
  values (v_school, 'zz_probe_0043', 'ZZ probe', 'text', 'student')
  returning id into v_field;

  insert into public.custom_field_placements
    (school_id, field_id, form_key, is_required, is_visible, sort_order)
  values (v_school, v_field, 'portal', true, true, 1);

  -- (a) Omitting it is refused.
  v_failed := false;
  begin
    perform public.portal_submit_enquiry(v_school,
      jsonb_build_object('student_name', 'ZZ Probe 0043',
                         'phone', '9000000043', 'class_applied', v_class),
      null);
  exception when others then v_failed := true;
  end;
  if not v_failed then
    raise exception '0043: a required custom field was not enforced on submit';
  end if;

  -- (b) Answering it is accepted, and the answer is stored.
  v_result := public.portal_submit_enquiry(v_school,
    jsonb_build_object('student_name', 'ZZ Probe 0043',
                       'phone', '9000000043',
                       'class_applied', v_class,
                       'notes', 'zz probe note',
                       'custom_fields', jsonb_build_object(
                          'zz_probe_0043', 'answered',
                          -- Not placed on this form: must be dropped, not stored.
                          'zz_not_placed', 'should not persist')),
    null);

  select custom_fields, notes into v_row
    from public.admission_enquiries
   where school_id = v_school and enquiry_no = v_result->>'reference';

  if v_row.custom_fields->>'zz_probe_0043' <> 'answered' then
    raise exception '0043: the custom answer was not stored';
  end if;
  if v_row.custom_fields ? 'zz_not_placed' then
    raise exception '0043: an unplaced key from the payload was written';
  end if;
  if v_row.notes <> 'zz probe note' then
    raise exception '0043: a visible built-in field was dropped';
  end if;

  delete from public.admission_portal_submissions
   where enquiry_id = (select id from public.admission_enquiries
                        where school_id = v_school and enquiry_no = v_result->>'reference');
  delete from public.admission_enquiry_history
   where enquiry_id = (select id from public.admission_enquiries
                        where school_id = v_school and enquiry_no = v_result->>'reference');
  delete from public.admission_enquiries
   where school_id = v_school and enquiry_no = v_result->>'reference';
  delete from public.custom_field_definitions where id = v_field;

  raise notice '0043: required enforcement, answer capture and payload filtering verified';
end $$;
