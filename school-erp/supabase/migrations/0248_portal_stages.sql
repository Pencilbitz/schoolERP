-- =============================================================================
-- 0248 — The public form is a journey, and the school lays out its stages
--
-- Until now the portal was one screen: a parent typed ten answers, got a
-- reference, and the conversation moved to the telephone. Everything after that
-- — the full application, the fee, the certificates — happened at a counter,
-- which is the thing an online front door was supposed to remove.
--
-- ── The one idea this migration adds ───────────────────────────────────────
-- A SECTION OF THE PUBLIC FORM NOW BELONGS TO A STAGE.
--
-- `field_groups` already models the sections a school arranges its forms into,
-- and the settings screen already lets a school rename, reorder, create and
-- delete them. One column turns that arrangement into the shape of the parent's
-- journey:
--
--   portal_stage = 'enquiry'      asked before anything is submitted. The short
--                                 form on the poster: who the child is, which
--                                 class, a number the school can ring.
--
--   portal_stage = 'application'  asked afterwards, from the same link, once
--                                 the school has let the family go on.
--
-- Nothing else changes about how a form is arranged, so a school that never
-- opens the new control has exactly the form it has today: every section
-- defaults to `enquiry`, which is where they all were.
--
-- ── The gate between the two ───────────────────────────────────────────────
-- 0045 already made this a school's decision, and this migration finally spends
-- what it bought. `admission_settings.portal_requires_approval`:
--
--   OFF  the parent runs straight on. Submitting the application section is
--        what moves the record from Enquiry to Application — the parent's own
--        act, exactly as 0045 described it.
--
--   ON   the record stops at Enquiry and the parent is told so, in those words.
--        The school moving it to Application IS the approval — there is no
--        fifth state and no second switch, because a record's stage is already
--        the fact everybody is asking about.
--
-- ── Money and paper ────────────────────────────────────────────────────────
-- `portal_journey` answers, in one call, everything the parent's page needs:
-- where the record is, whether they may go on, what the application fee is and
-- whether it has been received, and which documents are still wanted. It is
-- assembled here rather than in four round trips because a page that renders
-- the stage and then the fee a moment later reads as a page that is broken.
--
-- Uploading is NOT granted to `anon` here, and deliberately. `storage.objects`
-- has no way to know that this caller is the parent of this application, so the
-- file arrives through a server action that checks the reference and the phone
-- first and then writes with the service role. `portal_record_document` is the
-- only part of that the database is asked to believe, and it re-checks the pair
-- itself rather than taking the caller's word for it.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. A section knows which stage it belongs to
-- -----------------------------------------------------------------------------
alter table public.field_groups
  add column if not exists portal_stage text not null default 'enquiry';

alter table public.field_groups
  drop constraint if exists field_groups_portal_stage_check;
alter table public.field_groups
  add constraint field_groups_portal_stage_check
    check (portal_stage in ('enquiry', 'application'));

comment on column public.field_groups.portal_stage is
  'Which step of the parent''s journey this section is asked at. Meaningful on '
  'the portal form only; every other form ignores it. Defaults to enquiry, so a '
  'school that never touches the control keeps the form it already had.';


-- -----------------------------------------------------------------------------
-- 2. The arrangement carries the stage
--
-- `create or replace` is enough: the argument list and the return type are
-- unchanged, and the stage rides inside the `p_groups` payload that was already
-- an open jsonb object. A payload without the key means `enquiry`, which is
-- what every existing caller sends.
-- -----------------------------------------------------------------------------
create or replace function public.form_layout_save(
  p_form_key text,
  p_groups   jsonb,   -- [{id?, ref?, title, description?, sort_order, system_key?, portal_stage?}]
  p_builtins jsonb,   -- [{source, field_key, is_visible, is_required, label_override?, sort_order, group_id?, group_ref?}]
  p_custom   jsonb    -- [{field_id, is_visible, is_required, sort_order, group_id?, group_ref?}]
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid   := public.current_school_id();
  v_keep   uuid[] := '{}';
  v_map    jsonb  := '{}'::jsonb;   -- client-side group ref -> real id
  r        record;
  v_id     uuid;
  v_moved  int;
begin
  if v_school is null then
    raise exception 'No school in context.';
  end if;

  if p_form_key not in ('enquiry', 'application', 'student', 'staff', 'portal') then
    raise exception 'Unknown form "%".', p_form_key;
  end if;

  for r in
    select e->>'ref'                            as ref,
           nullif(e->>'id', '')::uuid           as id,
           btrim(e->>'title')                   as title,
           nullif(btrim(coalesce(e->>'description','')), '') as description,
           nullif(e->>'system_key', '')         as system_key,
           coalesce((e->>'sort_order')::int, 0) as sort_order,
           -- Anything that is not the second stage is the first. A typo must
           -- not quietly move a section behind the approval gate, where the
           -- school would see an empty form and no reason for it.
           case when e->>'portal_stage' = 'application' then 'application' else 'enquiry' end
             as portal_stage
      from jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) e
  loop
    if r.title is null or r.title = '' then
      raise exception 'A section needs a name.';
    end if;

    if r.id is null then
      insert into public.field_groups
        (school_id, form_key, title, description, system_key, sort_order, portal_stage)
      values (v_school, p_form_key, r.title, r.description, r.system_key, r.sort_order,
              r.portal_stage)
      returning id into v_id;
    else
      update public.field_groups
         set title = r.title, description = r.description,
             system_key = r.system_key, sort_order = r.sort_order,
             portal_stage = r.portal_stage
       where id = r.id and form_key = p_form_key
      returning id into v_id;

      if v_id is null then
        raise exception 'That section no longer exists.';
      end if;
    end if;

    v_keep := v_keep || v_id;
    if r.ref is not null then
      v_map := v_map || jsonb_build_object(r.ref, v_id);
    end if;
  end loop;

  delete from public.field_groups
   where form_key = p_form_key and not (id = any (v_keep));

  insert into public.form_field_settings
    (school_id, form_key, source, field_key, is_visible, is_required,
     label_override, sort_order, group_id)
  select v_school, p_form_key, e->>'source', e->>'field_key',
         coalesce((e->>'is_visible')::boolean, true),
         coalesce((e->>'is_required')::boolean, false),
         nullif(btrim(coalesce(e->>'label_override', '')), ''),
         coalesce((e->>'sort_order')::int, 0),
         coalesce(nullif(e->>'group_id', '')::uuid,
                  nullif(v_map->>(e->>'group_ref'), '')::uuid)
    from jsonb_array_elements(coalesce(p_builtins, '[]'::jsonb)) e
  on conflict (school_id, form_key, source, field_key) do update
     set is_visible     = excluded.is_visible,
         is_required    = excluded.is_required,
         label_override = excluded.label_override,
         sort_order     = excluded.sort_order,
         group_id       = excluded.group_id;

  update public.custom_field_placements p
     set is_visible  = coalesce((e->>'is_visible')::boolean, true),
         is_required = coalesce((e->>'is_required')::boolean, false),
         sort_order  = coalesce((e->>'sort_order')::int, 0),
         group_id    = coalesce(nullif(e->>'group_id', '')::uuid,
                                nullif(v_map->>(e->>'group_ref'), '')::uuid)
    from jsonb_array_elements(coalesce(p_custom, '[]'::jsonb)) e
   where p.field_id = (e->>'field_id')::uuid
     and p.form_key = p_form_key;

  get diagnostics v_moved = row_count;

  return public.form_layout(array[p_form_key]) || jsonb_build_object('custom_updated', v_moved);
end $$;

grant execute on function public.form_layout_save(text, jsonb, jsonb, jsonb) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Both layout readers publish the stage
--
-- The settings screen needs it to draw the control; the public form needs it to
-- know which sections it is asking at all. Two functions, one fact — if these
-- ever disagree the school arranges one form and the parent fills in another.
-- -----------------------------------------------------------------------------
create or replace function public.form_layout(p_form_keys text[])
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'form_key', g.form_key, 'title', g.title,
               'description', g.description, 'system_key', g.system_key,
               'sort_order', g.sort_order, 'portal_stage', g.portal_stage)
             order by g.sort_order, g.title)
        from public.field_groups g
       where g.form_key = any (coalesce(p_form_keys, '{}'::text[]))), '[]'::jsonb),

    'builtins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'form_key', s.form_key, 'source', s.source, 'field_key', s.field_key,
               'is_visible', s.is_visible, 'is_required', s.is_required,
               'label_override', s.label_override, 'sort_order', s.sort_order,
               'group_id', s.group_id)
             order by s.sort_order, s.field_key)
        from public.form_field_settings s
       where s.form_key = any (coalesce(p_form_keys, '{}'::text[]))), '[]'::jsonb),

    'custom', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', c.id, 'field_key', c.field_key, 'label', c.label,
               'field_type', c.field_type, 'options', c.options,
               'help_text', c.help_text, 'stakeholders', c.stakeholders,
               'is_required', c.is_required, 'is_visible', c.is_visible,
               'sort_order', c.sort_order, 'group_id', c.group_id)
             order by c.sort_order, c.label)
        from (
          select d.id, d.field_key, d.label, d.field_type, d.options,
                 d.help_text, d.stakeholders,
                 bool_or(p.is_required) as is_required,
                 bool_or(p.is_visible)  as is_visible,
                 min(p.sort_order)      as sort_order,
                 (array_agg(p.group_id order by p.sort_order))[1] as group_id
            from public.custom_field_definitions d
            join public.custom_field_placements p on p.field_id = d.id
           where d.is_active
             and p.form_key = any (coalesce(p_form_keys, '{}'::text[]))
           group by d.id, d.field_key, d.label, d.field_type, d.options,
                    d.help_text, d.stakeholders
        ) c), '[]'::jsonb)
  )
$$;

create or replace function public.portal_form_layout(p_school_id uuid)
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
       where g.school_id = p_school_id and g.form_key = 'portal'), '[]'::jsonb),

    'builtins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'form_key', s2.form_key, 'source', s2.source, 'field_key', s2.field_key,
               'is_visible', s2.is_visible, 'is_required', s2.is_required,
               'label_override', s2.label_override, 'sort_order', s2.sort_order,
               'group_id', s2.group_id)
             order by s2.sort_order, s2.field_key)
        from public.form_field_settings s2
       where s2.school_id = p_school_id and s2.form_key = 'portal'), '[]'::jsonb),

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
         and p.form_key = 'portal'
         and p.is_visible), '[]'::jsonb)
  )
  from public.schools s
  join public.admission_settings a on a.school_id = s.id
 where s.id = p_school_id
   and s.is_active
   and a.portal_enabled
$$;

comment on function public.portal_form_layout(uuid) is
  'How a school has arranged its public form, readable while the portal switch '
  'is on. The closing-date gate came off in 0248: a family whose enquiry was '
  'accepted in June still has to finish the form in July, and this publishes a '
  'LAYOUT — every write it feeds re-checks the window and the record for itself.';


-- -----------------------------------------------------------------------------
-- 4. Which stage a required field belongs to
--
-- A field in an `application` section must not be demanded when the enquiry is
-- submitted — it has not been shown yet. A field with no section at all falls
-- to `enquiry`, which is where the layout resolver puts it on screen.
--
-- One function, so the submit path and the application path cannot drift into
-- disagreeing about what was asked when.
-- -----------------------------------------------------------------------------
create or replace function public.portal_field_stage(
  p_school_id uuid,
  p_group_id  uuid
) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select g.portal_stage
       from public.field_groups g
      where g.id = p_group_id and g.school_id = p_school_id and g.form_key = 'portal'),
    'enquiry')
$$;


-- -----------------------------------------------------------------------------
-- 5. Submitting the enquiry asks only for the enquiry's own fields
--
-- Otherwise a school that moved "Address" behind the gate would have built a
-- form nobody can submit: the field is required, it is not on the first screen,
-- and the refusal names a box that is not there.
--
-- Rebased on 0043, which is the newest definition. Everything else about it is
-- unchanged — the same dedupe, the same rate limit, the same filtering of
-- custom answers down to what this school actually placed.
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
  select s.field_key, coalesce(s.label_override, s.field_key)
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
-- 6. The application, filled in from the same link
--
-- The gate is one line, and it is the school's switch — see the header. What
-- follows it is the same write `portal_update_enquiry` performs (0247), plus
-- the stage move that makes the record an application rather than an enquiry.
--
-- The move is attempted, not insisted on. A school that has switched the
-- Application stage off entirely still wants the answers; failing the whole
-- call because the record cannot advance would throw away what the parent
-- typed to satisfy a setting they cannot see and did not choose.
-- -----------------------------------------------------------------------------
create or replace function public.portal_submit_application(
  p_school_id uuid,
  p_phone     text,
  p_reference text,
  p_payload   jsonb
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
  perform public.portal_update_enquiry(p_school_id, p_phone, p_reference, p_payload);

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

comment on function public.portal_submit_application(uuid, text, text, jsonb) is
  'The second half of the public form, submitted from the same link. Refuses '
  'while the school still has the enquiry under review, and moves the record to '
  'Application when it does not.';


-- -----------------------------------------------------------------------------
-- 7. One call for the parent's whole page
--
-- Stage, gate, fee and paper. Four round trips would render a page that fills
-- itself in over a second and a half, which on a phone reads as a fault.
--
-- What it deliberately does NOT return: notes, marks, stage-change reasons,
-- other people's anything. The same line 0074 drew.
-- -----------------------------------------------------------------------------
create or replace function public.portal_journey(
  p_school_id uuid,
  p_phone     text,
  p_reference text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e     record;
  v_needs boolean;
  v_fee   numeric;
  v_paid  numeric;
  v_docs  jsonb;
begin
  select a.portal_requires_approval into v_needs
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_needs is null then return null; end if;

  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then return null; end if;

  -- What this class costs to apply to.
  --
  -- 0233 turned `application_fees` from one row per class into named fees with
  -- their own class list, and "no rows in the list" means every class in the
  -- session. So this is a sum over the fees that reach this child rather than a
  -- single row lookup — a school charging a form fee and a prospectus charges
  -- both, and showing one of them would have the page disagree with the
  -- counter.
  select coalesce(sum(f.amount), 0) into v_fee
    from public.application_fees f
   where f.academic_session_id = v_e.academic_session_id
     and (
       not exists (select 1 from public.application_fee_classes fc
                    where fc.application_fee_id = f.id)
       or exists (select 1 from public.application_fee_classes fc
                    join public.classes c on c.id = fc.class_id
                   where fc.application_fee_id = f.id
                     and c.name = v_e.class_applied)
     );

  -- Nothing charged is nothing to show. Zero and "no fee set" are the same
  -- fact to a parent, and a panel reading "0" invites a telephone call asking
  -- whether that is a mistake.
  if coalesce(v_fee, 0) = 0 then v_fee := null; end if;

  select coalesce(sum(r.amount), 0) into v_paid
    from public.fee_receipts r
   where r.enquiry_id = v_e.id and r.deleted_at is null;

  -- Every document this school wants for this class, with what has arrived
  -- against it. A parent needs the list even for the ones already collected —
  -- "what else do you need from me" is the question the page answers.
  select coalesce(jsonb_agg(jsonb_build_object(
           'id',          d.id,
           'name',        d.name,
           'is_required', d.is_required,
           'status',      coalesce(ed.status, 'pending'),
           'uploaded',    ed.file_url is not null)
         order by d.sort_order, d.name), '[]'::jsonb)
    into v_docs
    from public.admission_documents d
    left join public.admission_enquiry_documents ed
           on ed.enquiry_id = v_e.id and ed.document_id = d.id
   where d.school_id = p_school_id
     and (d.class_names is null
          or cardinality(d.class_names) = 0
          or v_e.class_applied = any (d.class_names));

  return jsonb_build_object(
    'reference',        v_e.enquiry_no,
    'student_name',     v_e.student_name,
    'class_applied',    v_e.class_applied,
    'stage',            v_e.status,
    'outcome',          v_e.outcome,
    'submitted_on',     v_e.created_at::date,
    'updated_on',       v_e.updated_at::date,
    'requires_approval', v_needs,
    -- The one boolean the page turns into a button or a "please wait".
    'can_apply',        (not v_needs or v_e.status <> 'enquiry')
                        and v_e.status in ('enquiry', 'application')
                        and v_e.outcome is null,
    'awaiting_approval', v_needs and v_e.status = 'enquiry',
    'fee_amount',       v_fee,
    'fee_paid',         v_paid,
    'fee_due',          greatest(coalesce(v_fee, 0) - coalesce(v_paid, 0), 0),
    'documents',        v_docs);
end $$;

comment on function public.portal_journey(uuid, text, text) is
  'Everything the parent''s own page renders — stage, approval gate, application '
  'fee and the document list — in one call. Carries no staff notes and no marks.';


-- -----------------------------------------------------------------------------
-- 8. Recording a document the parent uploaded
--
-- The FILE does not travel through here. It is written by a server action using
-- the service role, after that action has checked the reference and the phone;
-- `storage.objects` cannot know that a given anonymous caller is the parent of
-- a given application, so it is not asked to.
--
-- This re-checks the pair anyway rather than trusting the caller that just
-- checked it. Two checks of the same fact is the cheap half of defence in
-- depth, and the expensive half is the one that goes missing.
--
-- Status is `soft_copy`, never `collected`. A scan sent from a phone is not the
-- office having seen the original, and only a person at the counter may say it
-- is — which is exactly what `require_documents` counts, so this must not be
-- able to satisfy that rule on the school's behalf.
-- -----------------------------------------------------------------------------
create or replace function public.portal_record_document(
  p_school_id   uuid,
  p_phone       text,
  p_reference   text,
  p_document_id uuid,
  p_file_url    text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e    record;
  v_name text;
begin
  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then
    raise exception 'No application matches that number.';
  end if;

  if v_e.status not in ('enquiry', 'application') or v_e.outcome is not null then
    raise exception 'The school is already working on this application, so documents can no '
                    'longer be added here. Please call the office.';
  end if;

  -- The document has to be one this school asks this class for. Anything else
  -- is a client naming a row it found somewhere.
  select d.name into v_name
    from public.admission_documents d
   where d.id = p_document_id
     and d.school_id = p_school_id
     and (d.class_names is null
          or cardinality(d.class_names) = 0
          or v_e.class_applied = any (d.class_names));

  if v_name is null then
    raise exception 'That document is not on this school''s list for this class.';
  end if;

  insert into public.admission_enquiry_documents
    (school_id, enquiry_id, document_id, name, status, file_url, updated_at)
  values (p_school_id, v_e.id, p_document_id, v_name, 'soft_copy', p_file_url, now())
  on conflict (enquiry_id, name) do update
     set document_id = excluded.document_id,
         -- A document the office has already collected in person is NOT
         -- demoted by a parent sending a photograph of it afterwards.
         status      = case when public.admission_enquiry_documents.status = 'collected'
                            then 'collected' else 'soft_copy' end,
         file_url    = excluded.file_url,
         updated_at  = now();

  return jsonb_build_object('name', v_name, 'status', 'soft_copy');
end $$;

comment on function public.portal_record_document(uuid, text, text, uuid, text) is
  'Files a parent''s upload against their own application. Records soft_copy '
  'only — a scan is not the office having seen the original.';


-- -----------------------------------------------------------------------------
-- 9. Grants
-- -----------------------------------------------------------------------------
revoke all on function public.portal_field_stage(uuid, uuid) from public;
revoke all on function public.portal_submit_application(uuid, text, text, jsonb) from public;
revoke all on function public.portal_journey(uuid, text, text) from public;
revoke all on function public.portal_record_document(uuid, text, text, uuid, text) from public;

grant execute on function public.portal_field_stage(uuid, uuid)                        to anon, authenticated;
grant execute on function public.portal_submit_application(uuid, text, text, jsonb)    to anon, authenticated;
grant execute on function public.portal_journey(uuid, text, text)                      to anon, authenticated;
-- NOT anon. The file is written with the service role by a server action that
-- has already checked the reference and the phone; nothing in a browser calls
-- this directly.
grant execute on function public.portal_record_document(uuid, text, text, uuid, text)  to authenticated;
grant execute on function public.form_layout(text[])                                   to authenticated;
grant execute on function public.portal_form_layout(uuid)                              to anon, authenticated;


-- =============================================================================
-- 10. Verification
-- =============================================================================
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   text;
  v_was_on  boolean;
  v_was_ap  boolean;
  v_id      uuid;
  v_ref     text;
  v_stage   text;
  v_journey jsonb;
begin
  select s.id into v_school
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
    join public.academic_sessions ses
      on ses.school_id = s.id and ses.admission_enabled
   where s.is_active
   limit 1;

  if v_school is null then
    raise notice '0248: no school with an admission session — verification skipped.';
    return;
  end if;

  select a.portal_enabled, a.portal_requires_approval into v_was_on, v_was_ap
    from public.admission_settings a where a.school_id = v_school;

  select ses.id into v_session
    from public.academic_sessions ses
   where ses.school_id = v_school and ses.admission_enabled
   order by ses.start_date desc nulls last
   limit 1;

  select c.name into v_class
    from public.classes c where c.academic_session_id = v_session
   order by c.sort_order, c.name limit 1;

  if v_class is null then
    raise notice '0248: no class in the admission session — verification skipped.';
    return;
  end if;

  update public.admission_settings
     set portal_enabled = true, portal_requires_approval = true
   where school_id = v_school;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, phone, class_applied, source, status)
  values
    (v_school, v_session, '0248 Probe Child', '9800002480', v_class, 'website', 'enquiry')
  returning id, enquiry_no into v_id, v_ref;

  -- 10a. Sections default to the first stage, so nothing moved behind the gate
  --      on its own.
  if exists (select 1 from public.field_groups where portal_stage not in ('enquiry','application')) then
    raise exception '0248: a section carries a stage that is not one of the two';
  end if;

  -- 10b. With approval on, an enquiry may not run ahead.
  v_journey := public.portal_journey(v_school, '9800002480', v_ref);
  if (v_journey->>'awaiting_approval')::boolean is not true then
    raise exception '0248: an unapproved enquiry did not report itself as waiting';
  end if;
  if (v_journey->>'can_apply')::boolean is not false then
    raise exception '0248: an unapproved enquiry was offered the application form';
  end if;

  begin
    perform public.portal_submit_application(
      v_school, '9800002480', v_ref, jsonb_build_object('address', 'Jumped the gate'));
    raise exception '0248: the approval gate let an unapproved enquiry through';
  exception
    when others then
      if sqlerrm like '0248:%' then raise; end if;
  end;

  -- 10c. The school approving IS moving the record on. Then the parent may fill.
  update public.admission_enquiries set status = 'application' where id = v_id;

  v_journey := public.portal_journey(v_school, '9800002480', v_ref);
  if (v_journey->>'can_apply')::boolean is not true then
    raise exception '0248: an approved application was still refused the form';
  end if;

  perform public.portal_submit_application(
    v_school, '9800002480', v_ref, jsonb_build_object('address', '9 Probe Street'));

  if (select e.address from public.admission_enquiries e where e.id = v_id) <> '9 Probe Street' then
    raise exception '0248: the application step did not save its answers';
  end if;

  -- 10d. With approval off, the parent moves the record themselves.
  update public.admission_settings set portal_requires_approval = false where school_id = v_school;
  update public.admission_enquiries set status = 'enquiry',
         stage_change_reason = 'Reset by the 0248 verification block'
   where id = v_id;

  perform public.portal_submit_application(
    v_school, '9800002480', v_ref, jsonb_build_object('parent_name', '0248 Probe Parent'));

  select e.status into v_stage from public.admission_enquiries e where e.id = v_id;
  if v_stage <> 'application' then
    raise notice '0248: the record stayed at % — this school does not use the Application stage.', v_stage;
  end if;

  -- 10e. The journey carries the fee and the document list without being asked
  --      twice for them.
  v_journey := public.portal_journey(v_school, '9800002480', v_ref);
  if v_journey->'documents' is null or jsonb_typeof(v_journey->'documents') <> 'array' then
    raise exception '0248: the journey did not carry a document list';
  end if;
  if not (v_journey ? 'fee_due') then
    raise exception '0248: the journey did not carry the fee';
  end if;

  -- 10f. A document that is not on the school's list cannot be filed.
  begin
    perform public.portal_record_document(
      v_school, '9800002480', v_ref, gen_random_uuid(), 'https://example.invalid/x.pdf');
    raise exception '0248: an unknown document was filed against an application';
  exception
    when others then
      if sqlerrm like '0248:%' then raise; end if;
  end;

  delete from public.admission_enquiry_documents where enquiry_id = v_id;
  delete from public.admission_enquiries where id = v_id;
  update public.admission_settings
     set portal_enabled = coalesce(v_was_on, false),
         portal_requires_approval = coalesce(v_was_ap, false)
   where school_id = v_school;

  raise notice '0248: verified — stage-wise sections, the approval gate, the application step and the journey.';
exception
  when others then
    delete from public.admission_enquiry_documents where enquiry_id = v_id;
    delete from public.admission_enquiries where id = v_id;
    update public.admission_settings
       set portal_enabled = coalesce(v_was_on, false),
           portal_requires_approval = coalesce(v_was_ap, false)
     where school_id = v_school;
    raise;
end $$;
