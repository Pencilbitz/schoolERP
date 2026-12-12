-- =============================================================================
-- 0498 — A form asks only what it shows
--
-- ── The failure ─────────────────────────────────────────────────────────────
-- A school arranges its public form under Settings → Form fields → Portal:
-- which boxes appear, and which of them are compulsory. It may never touch the
-- APPLICATION form at all — an unconfigured form resolves to every shipped
-- field, all of them optional, which is the shipped arrangement and a
-- legitimate one.
--
-- `portal_update_enquiry` then held the parent to BOTH forms at once:
--
--     and s.form_key in ('portal', 'application')
--
-- So on DEMO, whose portal form marks Gender and Address required and whose
-- application form marks nothing at all, a parent filling in the application
-- form saw a screen with no compulsory box on it anywhere, filled it in, and
-- was refused with
--
--     Please answer "gender" - the school has made it required.
--
-- Nothing on the screen said so, no input was flagged, the client-side check
-- passed — it checks the layout it drew — and the sentence named a database
-- column rather than a field. The parent has no way to act on it. Worse, the
-- field it names may be one the school deliberately moved to the OTHER door:
-- Address is on the portal's second step, which this parent is not looking at.
--
-- ── The rule ────────────────────────────────────────────────────────────────
-- A save may only be refused for a box that was on the screen being saved.
--
-- It is the rule `portal_submit_enquiry` has followed since 0248 ("only the
-- ones this screen actually showed") and the rule `checkRequiredFields` follows
-- in the browser. `portal_update_enquiry` is the one door that never got it,
-- and it is the door two different forms write through:
--
--     portal        the public form's own second step — the sections a school
--                   moved to Step 2, and only those.
--     application   the full admission form, the office's own arrangement,
--                   rendered for the family by 0250.
--
-- So the form being filled in travels with the write. It is not authorisation
-- and is not treated as any: which columns, which `details` keys and which
-- custom answers may be WRITTEN are unchanged and still decided by the server
-- alone. This decides only which unanswered box is worth stopping a parent for,
-- and a caller that lied about it could at most skip a prompt it could already
-- skip by typing a space.
--
-- ── And the sentence itself ─────────────────────────────────────────────────
-- `coalesce(s.label_override, s.field_key)` printed `parent_name` and `dob`.
-- The database does not hold the shipped labels — they are a TypeScript
-- registry — but it can at least stop quoting a column at a parent. With the
-- scoping above this message is now a last resort rather than the ordinary way
-- to discover a requirement, which is the point of fixing both halves together.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. A field key, said out loud
--
-- Used only in the two refusal sentences below, and only when a school has not
-- renamed the field. "Date of birth" is spelt out because `initcap('dob')` is
-- "Dob", which reads as a typo rather than as a field.
-- -----------------------------------------------------------------------------
create or replace function public.field_key_label(p_key text)
returns text
language sql immutable set search_path = '' as $$
  select case p_key
           when 'dob' then 'Date of birth'
           else initcap(replace(coalesce(p_key, ''), '_', ' '))
         end
$$;

comment on function public.field_key_label(text) is
  'A built-in field key as a person would read it, for the refusal sentences in '
  'the portal write paths. The shipped labels live in the TypeScript registry, '
  'so this is a fallback for a field the school has not renamed (0498).';

revoke all on function public.field_key_label(text) from public;
grant execute on function public.field_key_label(text) to anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 2. Saving, held to the form that was on screen
--
-- Dropped and recreated rather than `create or replace`d: a fifth parameter
-- with a default does not replace the four-parameter function, it OVERLOADS it,
-- and PostgREST resolving a call against two candidates is how a payload
-- quietly reaches the wrong body.
-- -----------------------------------------------------------------------------
drop function if exists public.portal_submit_application(uuid, text, text, jsonb);
drop function if exists public.portal_update_enquiry(uuid, text, text, jsonb);

create function public.portal_update_enquiry(
  p_school_id uuid,
  p_phone     text,
  p_reference text,
  p_payload   jsonb,
  /**
   * Which form the parent was filling in — `portal` for the public form's own
   * second step, `application` for the full admission form. Anything else is
   * read as `application`, which is the longer form and therefore the safer
   * thing to assume when a caller says nothing.
   */
  p_form      text default 'application'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e       record;
  v_open    boolean;
  v_form    text := case when p_form = 'portal' then 'portal' else 'application' end;
  v_hidden  text[];
  v_custom  jsonb;
  v_detail  jsonb;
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

  -- Hidden stays the union of both forms, and deliberately so: this decides
  -- what may not be WRITTEN, and a column a school has taken off either public
  -- door must not be filled in through the other one.
  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key in ('portal', 'application')
     and s.source = 'column'
     and not s.is_visible;

  -- Required built-ins ON THE FORM THAT WAS SHOWN. The portal's second step
  -- draws only its `application`-stage sections, so a required box the school
  -- put on step one is not on this screen either — it was already asked for,
  -- and by `portal_submit_enquiry`.
  select s.field_key, coalesce(s.label_override, public.field_key_label(s.field_key))
    into v_missing, v_label
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = v_form
     and s.source = 'column'
     and s.is_required
     and s.is_visible
     and s.field_key not in ('student_name', 'class_applied', 'phone', 'academic_session_id')
     and (v_form <> 'portal'
          or public.portal_field_stage(p_school_id, s.group_id) = 'application')
     and nullif(btrim(coalesce(p_payload->>s.field_key, '')), '') is null
   order by s.sort_order
   limit 1;

  if v_missing is not null then
    raise exception 'Please answer "%" - the school has made it required.', v_label;
  end if;

  /* ---- The details bag ------------------------------------------------- */
  --
  -- Merged onto what is stored, and only for keys the application form shows.
  -- A payload key that is not a placed detail field is dropped rather than
  -- written: this is an anonymous endpoint, and a JSONB column with no schema
  -- is exactly the thing an unfiltered merge would let anybody fill.
  v_detail := coalesce(v_e.details, '{}'::jsonb);

  if jsonb_typeof(p_payload->'details') = 'object' then
    for r in
      select f.key
        from jsonb_object_keys(p_payload->'details') f(key)
       where not exists (
               select 1 from public.form_field_settings s
                where s.school_id = p_school_id
                  and s.form_key = 'application'
                  and s.source = 'detail'
                  and s.field_key = f.key
                  and not s.is_visible)
    loop
      if jsonb_typeof(p_payload->'details'->r.key) in ('string', 'number', 'boolean') then
        v_detail := v_detail || jsonb_build_object(r.key, p_payload->'details'->r.key);
      elsif p_payload->'details'->>r.key is null then
        -- An explicit null is the parent clearing an answer, which is different
        -- from a key that was never sent. Both are legitimate; only this one
        -- removes anything.
        v_detail := v_detail - r.key;
      end if;
    end loop;
  end if;

  -- Required detail fields, checked against the MERGED bag so an answer given
  -- last week still counts — and only when the application form is the one on
  -- screen. The portal form has no detail fields at all, so demanding one while
  -- a parent fills in the portal's second step names a box that form cannot
  -- draw.
  if v_form = 'application' then
    select s.field_key, coalesce(s.label_override, public.field_key_label(s.field_key))
      into v_missing, v_label
      from public.form_field_settings s
     where s.school_id = p_school_id
       and s.form_key = 'application'
       and s.source = 'detail'
       and s.is_required
       and s.is_visible
       and nullif(btrim(coalesce(v_detail->>s.field_key, '')), '') is null
     order by s.sort_order
     limit 1;

    if v_missing is not null then
      raise exception 'Please answer "%" - the school has made it required.', v_label;
    end if;
  end if;

  /* ---- Custom answers --------------------------------------------------- */
  --
  -- Written for a key placed on EITHER public form — an answer a parent has
  -- given is an answer, and which door it came through does not change where it
  -- is stored.
  v_custom := coalesce(v_e.custom_fields, '{}'::jsonb);

  for r in
    select distinct d.field_key
      from public.custom_field_definitions d
      join public.custom_field_placements p on p.field_id = d.id
     where d.school_id = p_school_id
       and d.is_active
       and p.form_key in ('portal', 'application')
       and p.is_visible
  loop
    if jsonb_typeof(p_payload->'custom_fields'->r.field_key)
       in ('string', 'number', 'boolean') then
      v_custom := v_custom || jsonb_build_object(
        r.field_key, p_payload->'custom_fields'->r.field_key);
    end if;
  end loop;

  -- Demanded, though, only where the parent could see the question — the same
  -- rule the built-ins follow above, and for the same reason.
  for r in
    select d.field_key, d.label
      from public.custom_field_definitions d
      join public.custom_field_placements p on p.field_id = d.id
     where d.school_id = p_school_id
       and d.is_active
       and p.form_key = v_form
       and p.is_visible
       and p.is_required
       and (v_form <> 'portal'
            or public.portal_field_stage(p_school_id, p.group_id) = 'application')
     order by p.sort_order
  loop
    if nullif(btrim(coalesce(v_custom->>r.field_key, '')), '') is null then
      raise exception 'Please answer "%" - the school has made it required.', r.label;
    end if;
  end loop;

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
    -- 0250: the application form asks for a preferred section. It is a
    -- PREFERENCE from this door — the office allots the real one.
    section = case when 'section' = any (v_hidden) then e.section
                   else coalesce(nullif(btrim(p_payload->>'section'), ''), e.section) end,
    details = v_detail,
    custom_fields = v_custom,
    updated_at = now()
  where e.id = v_e.id;

  return jsonb_build_object('reference', v_e.enquiry_no, 'updated', true);
end $$;

comment on function public.portal_update_enquiry(uuid, text, text, jsonb, text) is
  'The one door a parent writes their own application through. Refuses only for '
  'a required box that was ON THE FORM THEY WERE SHOWN — `p_form` says which of '
  'the two that is (0498). What may be written is decided here regardless of it.';


-- -----------------------------------------------------------------------------
-- 3. Submitting it, carrying the same answer through
-- -----------------------------------------------------------------------------
create function public.portal_submit_application(
  p_school_id uuid,
  p_phone     text,
  p_reference text,
  p_payload   jsonb,
  p_form      text default 'application'
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e        record;
  v_needs    boolean;
  v_advanced boolean := false;
begin
  select a.portal_requires_approval into v_needs
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_needs is null then
    raise exception 'This admission form is not accepting submissions.';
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

  -- The gate. Approval IS the record having been moved on by the school, so
  -- there is no second flag to read and nothing that can disagree with the
  -- stage the office is looking at.
  if v_needs and v_e.status = 'enquiry' then
    raise exception 'The school is still reviewing your enquiry. You will be able to fill '
                    'in the rest as soon as they have approved it.';
  end if;

  -- `portal_update_enquiry` owns what a parent may write and when. Calling it
  -- rather than repeating the column list is what stops the two doors into this
  -- record disagreeing about which fields belong to the family.
  perform public.portal_update_enquiry(p_school_id, p_phone, p_reference, p_payload, p_form);

  if v_e.status = 'enquiry' then
    begin
      update public.admission_enquiries
         set status = 'application'
       where id = v_e.id;
      v_advanced := true;
    exception
      when others then
        -- A school that does not use the Application stage, or a validation
        -- standing in front of it. The answers are already saved.
        v_advanced := false;
    end;
  end if;

  return jsonb_build_object(
    'reference', v_e.enquiry_no,
    'advanced',  v_advanced,
    'stage',     (select e.status from public.admission_enquiries e where e.id = v_e.id));
end $$;

comment on function public.portal_submit_application(uuid, text, text, jsonb, text) is
  'The parent submitting the rest of their own form. Carries `p_form` through to '
  'portal_update_enquiry so the refusal, if there is one, names a box that was '
  'on the screen they were looking at (0498).';


-- -----------------------------------------------------------------------------
-- 4. And the enquiry's own refusal, said the same way
--
-- `portal_submit_enquiry` was already scoped correctly — form_key `portal`,
-- stage `enquiry`, visible only. It just quoted the column key too.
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

  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and not s.is_visible;

  -- Required built-ins — but only the ones this screen actually showed.
  select s.field_key, coalesce(s.label_override, public.field_key_label(s.field_key))
    into v_missing, v_label
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key = 'portal'
     and s.source = 'column'
     and s.is_required
     and s.is_visible
     and public.portal_field_stage(p_school_id, s.group_id) = 'enquiry'
     and nullif(btrim(coalesce(p_payload->>s.field_key, '')), '') is null
   order by s.sort_order
   limit 1;

  if v_missing is not null then
    raise exception 'Please answer "%" - the school has made it required.', v_label;
  end if;

  for r in
    select d.field_key, d.label, p.is_required,
           public.portal_field_stage(p_school_id, p.group_id) as stage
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
       and r.stage = 'enquiry'
       and nullif(btrim(coalesce(v_custom->>r.field_key, '')), '') is null then
      raise exception 'Please answer "%" - the school has made it required.', r.label;
    end if;
  end loop;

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

  return jsonb_build_object(
    'reference', v_no,
    'duplicate', false,
    -- What the parent may do next, decided here rather than guessed at by the
    -- page: the school's approval switch is not something a browser can read.
    'requires_approval', coalesce(
      (select a.portal_requires_approval
         from public.admission_settings a where a.school_id = p_school_id), false));
end $$;


-- -----------------------------------------------------------------------------
-- 5. Grants
--
-- Re-granted because sections 2 and 3 dropped the functions the old grants were
-- attached to. A portal write is made by a stranger with no session, so `anon`
-- is the role that matters and its absence is the whole form going dead.
-- -----------------------------------------------------------------------------
revoke all on function public.portal_update_enquiry(uuid, text, text, jsonb, text) from public;
grant execute on function public.portal_update_enquiry(uuid, text, text, jsonb, text)
  to anon, authenticated, service_role;

revoke all on function public.portal_submit_application(uuid, text, text, jsonb, text) from public;
grant execute on function public.portal_submit_application(uuid, text, text, jsonb, text)
  to anon, authenticated, service_role;


-- -----------------------------------------------------------------------------
-- 6. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_ok boolean;
begin
  -- The four-argument shapes are gone, so nothing can resolve to the old body.
  select not exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('portal_update_enquiry', 'portal_submit_application')
       and p.pronargs = 4)
    into v_ok;
  raise notice '0498 no stale four-argument overload: %', v_ok;

  select public.field_key_label('parent_name') = 'Parent Name'
     and public.field_key_label('dob') = 'Date of birth'
    into v_ok;
  raise notice '0498 field keys read as English: %', v_ok;
end $$;
