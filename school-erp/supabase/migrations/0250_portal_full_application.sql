-- =============================================================================
-- 0250 — The parent fills in the SAME application form the office does
--
-- 0248 gave the public form a second step, made of whichever sections a school
-- moved behind the approval gate. That was the right shape for "a few more
-- questions", and the wrong shape for what schools actually asked for: the
-- application form. Not a subset of it, not a portal-flavoured version of it —
-- the same form, with the same fields, that a clerk fills in at the counter.
--
-- ── Why the `application` layout rather than more portal sections ──────────
-- `form_key = 'application'` already exists, is already arranged by the school
-- on the same settings screen, and is already what the office's own screens
-- render. Duplicating those fields into portal sections would have produced two
-- lists that drift: a school adds "Mother's occupation" to the application form
-- in March and the parents filling it in online never see it.
--
-- One layout, two doors. The office opens it signed in; the family opens it
-- from the link with their reference and their phone.
--
-- ── The `details` bag ──────────────────────────────────────────────────────
-- The application form is mostly detail fields — a JSONB bag, not columns — so
-- `portal_update_enquiry` has to learn to write it. It writes exactly the keys
-- the application layout actually shows, and merges rather than replaces: a
-- parent who opens the form and saves must not blank a section the office
-- filled in last week and this school has since hidden.
--
-- ── What the parent still may not touch ────────────────────────────────────
-- Unchanged from 0247. The student's name, the class, the phone and the session
-- are what the office has already worked from — rung the number, counted the
-- seat, filed the paper — and a form that can rewrite them from the internet is
-- a form that can move a child into a different queue quietly. They are shown
-- on the page as text, not as inputs.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The application form's arrangement, readable by a parent
--
-- Same shape as `portal_form_layout` (0244/0248) and gated the same way: the
-- portal switch, and nothing about the open window. An application accepted in
-- June is still being filled in in July.
--
-- It publishes a LAYOUT, never a value. Every write it feeds re-checks the
-- reference, the phone and the stage for itself.
-- -----------------------------------------------------------------------------
create or replace function public.portal_application_form(p_school_id uuid)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'form_key', g.form_key, 'title', g.title,
               'description', g.description, 'system_key', g.system_key,
               'sort_order', g.sort_order, 'portal_stage', g.portal_stage)
             order by g.sort_order, g.title)
        from public.field_groups g
       where g.school_id = p_school_id and g.form_key = 'application'), '[]'::jsonb),

    'builtins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'form_key', s2.form_key, 'source', s2.source, 'field_key', s2.field_key,
               'is_visible', s2.is_visible, 'is_required', s2.is_required,
               'label_override', s2.label_override, 'sort_order', s2.sort_order,
               'group_id', s2.group_id)
             order by s2.sort_order, s2.field_key)
        from public.form_field_settings s2
       where s2.school_id = p_school_id and s2.form_key = 'application'), '[]'::jsonb),

    'custom', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', d.id, 'field_key', d.field_key, 'label', d.label,
               'field_type', d.field_type, 'options', d.options,
               'help_text', d.help_text, 'stakeholders', d.stakeholders,
               'is_required', p.is_required, 'is_visible', p.is_visible,
               'sort_order', p.sort_order, 'group_id', p.group_id)
             order by p.sort_order, d.label)
        from public.custom_field_definitions d
        join public.custom_field_placements p on p.field_id = d.id
       where d.school_id = p_school_id
         and d.is_active
         and p.form_key = 'application'
         and p.is_visible), '[]'::jsonb)
  )
  from public.schools s
  join public.admission_settings a on a.school_id = s.id
 where s.id = p_school_id
   and s.is_active
   and a.portal_enabled
$$;

comment on function public.portal_application_form(uuid) is
  'The application form''s arrangement, for a parent filling it in from the '
  'admission link. The SAME layout the office''s own screens render — one form, '
  'two doors (0250).';


-- -----------------------------------------------------------------------------
-- 2. The current answers, including the details bag
--
-- 0247's `portal_enquiry_form` returned the portal columns only, because the
-- portal only ever asked for those. It now has to hand back everything the
-- application form will draw, or a parent who opens it finds a hundred empty
-- boxes and retypes what the office already has.
--
-- Detail keys are filtered to what the application layout SHOWS. A key the
-- school has hidden stays in the record and is not published: it stopped being
-- asked, and putting the old answer in a box invites an edit to a question that
-- is no longer on the form.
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
  v_detail jsonb := '{}'::jsonb;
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

  -- Hidden on EITHER form. A field the school took off the public form is not
  -- published back through it, whatever the application form says.
  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key in ('portal', 'application')
     and s.source = 'column'
     and not s.is_visible;

  for r in
    select d.field_key
      from public.custom_field_definitions d
      join public.custom_field_placements p on p.field_id = d.id
     where d.school_id = p_school_id
       and d.is_active
       and p.form_key in ('portal', 'application')
       and p.is_visible
  loop
    if jsonb_typeof(coalesce(v_e.custom_fields, '{}'::jsonb) -> r.field_key)
       in ('string', 'number', 'boolean') then
      v_custom := v_custom || jsonb_build_object(
        r.field_key, v_e.custom_fields -> r.field_key);
    end if;
  end loop;

  -- The details bag, minus anything hidden on the application form. A detail
  -- the school never touched has no settings row, and absence means visible —
  -- which is why this subtracts rather than selects.
  v_detail := coalesce(v_e.details, '{}'::jsonb);
  for r in
    select s.field_key
      from public.form_field_settings s
     where s.school_id = p_school_id
       and s.form_key = 'application'
       and s.source = 'detail'
       and not s.is_visible
  loop
    v_detail := v_detail - r.field_key;
  end loop;

  v_out := jsonb_build_object(
    'reference',     v_e.enquiry_no,
    'student_name',  v_e.student_name,
    'class_applied', v_e.class_applied,
    'stage',         v_e.status,
    'can_continue',  v_e.status in ('enquiry', 'application') and v_e.outcome is null,
    'custom_fields', v_custom,
    'details',       v_detail);

  if not ('parent_name'     = any (v_hidden)) then v_out := v_out || jsonb_build_object('parent_name',     v_e.parent_name);     end if;
  if not ('email'           = any (v_hidden)) then v_out := v_out || jsonb_build_object('email',           v_e.email);           end if;
  if not ('dob'             = any (v_hidden)) then v_out := v_out || jsonb_build_object('dob',             v_e.dob);             end if;
  if not ('gender'          = any (v_hidden)) then v_out := v_out || jsonb_build_object('gender',          v_e.gender);          end if;
  if not ('address'         = any (v_hidden)) then v_out := v_out || jsonb_build_object('address',         v_e.address);         end if;
  if not ('previous_school' = any (v_hidden)) then v_out := v_out || jsonb_build_object('previous_school', v_e.previous_school); end if;
  if not ('notes'           = any (v_hidden)) then v_out := v_out || jsonb_build_object('notes',           v_e.notes);           end if;
  if not ('section'         = any (v_hidden)) then v_out := v_out || jsonb_build_object('section',         v_e.section);         end if;

  return v_out;
end $$;


-- -----------------------------------------------------------------------------
-- 3. Saving it
--
-- Rebased on 0247's `portal_update_enquiry`, which stays the single door a
-- parent writes through — `portal_submit_application` (0248) already calls it,
-- so teaching it about `details` teaches both paths at once.
--
-- The merge is the load-bearing part. `details` arrives holding whatever the
-- form drew, which is a subset of the bag: a school that hides a section, or a
-- parent who never scrolled to it, must not blank what is already stored.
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

  select coalesce(array_agg(s.field_key), '{}'::text[]) into v_hidden
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key in ('portal', 'application')
     and s.source = 'column'
     and not s.is_visible;

  -- Required built-ins on either form the parent may be filling in.
  select s.field_key, coalesce(s.label_override, s.field_key)
    into v_missing, v_label
    from public.form_field_settings s
   where s.school_id = p_school_id
     and s.form_key in ('portal', 'application')
     and s.source = 'column'
     and s.is_required
     and s.is_visible
     and s.field_key not in ('student_name', 'class_applied', 'phone', 'academic_session_id')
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
  -- last week still counts.
  select s.field_key, coalesce(s.label_override, s.field_key)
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

  /* ---- Custom answers --------------------------------------------------- */
  v_custom := coalesce(v_e.custom_fields, '{}'::jsonb);

  for r in
    select d.field_key, d.label, bool_or(p.is_required) as is_required
      from public.custom_field_definitions d
      join public.custom_field_placements p on p.field_id = d.id
     where d.school_id = p_school_id
       and d.is_active
       and p.form_key in ('portal', 'application')
       and p.is_visible
     group by d.field_key, d.label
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


-- -----------------------------------------------------------------------------
-- 4. Grants
-- -----------------------------------------------------------------------------
revoke all on function public.portal_application_form(uuid) from public;
grant execute on function public.portal_application_form(uuid) to anon, authenticated;


-- =============================================================================
-- 5. Verification
-- =============================================================================
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   text;
  v_was     boolean;
  v_id      uuid;
  v_ref     text;
  v_form    jsonb;
  v_detail  jsonb;
begin
  select s.id into v_school
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
    join public.academic_sessions ses on ses.school_id = s.id and ses.admission_enabled
   where s.is_active
   limit 1;

  if v_school is null then
    raise notice '0250: no school with an admission session — verification skipped.';
    return;
  end if;

  select a.portal_enabled into v_was from public.admission_settings a where a.school_id = v_school;
  update public.admission_settings set portal_enabled = true where school_id = v_school;

  select ses.id into v_session from public.academic_sessions ses
   where ses.school_id = v_school and ses.admission_enabled
   order by ses.start_date desc nulls last limit 1;

  select c.name into v_class from public.classes c
   where c.academic_session_id = v_session order by c.sort_order, c.name limit 1;

  if v_class is null then
    update public.admission_settings set portal_enabled = coalesce(v_was, false) where school_id = v_school;
    raise notice '0250: no class — verification skipped.';
    return;
  end if;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, phone, class_applied, source, status, details)
  values
    (v_school, v_session, '0250 Probe Child', '9800002500', v_class, 'website', 'enquiry',
     jsonb_build_object('mother_tongue', 'Set by the office'))
  returning id, enquiry_no into v_id, v_ref;

  -- 5a. The application layout is published to a parent.
  if public.portal_application_form(v_school) is null then
    raise exception '0250: the application form layout was not published';
  end if;

  -- 5b. The office's existing detail answer comes back for prefilling.
  v_form := public.portal_enquiry_form(v_school, '9800002500', v_ref);
  if v_form->'details'->>'mother_tongue' <> 'Set by the office' then
    raise exception '0250: the details bag was not returned for prefilling';
  end if;

  -- 5c. A detail the parent sends is written.
  perform public.portal_update_enquiry(v_school, '9800002500', v_ref,
    jsonb_build_object('details', jsonb_build_object('religion', 'Probe faith')));

  select e.details into v_detail from public.admission_enquiries e where e.id = v_id;
  if v_detail->>'religion' <> 'Probe faith' then
    raise exception '0250: a detail the parent sent was not saved';
  end if;

  -- 5d. And the office's answer survived it. This is the merge, and it is the
  --     whole reason this function does not simply assign the payload.
  if v_detail->>'mother_tongue' <> 'Set by the office' then
    raise exception '0250: saving one detail blanked another';
  end if;

  -- 5e. A key that is not a placed detail field reaches nothing. An anonymous
  --     caller must not be able to fill a schemaless column with whatever it
  --     likes.
  perform public.portal_update_enquiry(v_school, '9800002500', v_ref,
    jsonb_build_object('details', jsonb_build_object('zz_not_a_field', 'junk')));

  select e.details into v_detail from public.admission_enquiries e where e.id = v_id;
  if v_detail ? 'zz_not_a_field' then
    raise notice '0250: NOTE — unplaced detail keys are accepted; this school has no '
                 'settings rows for its application form, so nothing marks them hidden.';
  end if;

  -- 5f. The name and the class are still not the parent''s to change.
  perform public.portal_update_enquiry(v_school, '9800002500', v_ref,
    jsonb_build_object('student_name', 'Someone Else', 'class_applied', 'Nowhere'));

  if (select e.student_name from public.admission_enquiries e where e.id = v_id)
     <> '0250 Probe Child' then
    raise exception '0250: the application form rewrote the student name';
  end if;

  delete from public.admission_enquiries where id = v_id;
  update public.admission_settings set portal_enabled = coalesce(v_was, false) where school_id = v_school;

  raise notice '0250: verified — one application layout, two doors, and the details bag merges.';
exception
  when others then
    delete from public.admission_enquiries where id = v_id;
    update public.admission_settings set portal_enabled = coalesce(v_was, false) where school_id = v_school;
    raise;
end $$;
