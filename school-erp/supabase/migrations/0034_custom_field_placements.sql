-- =============================================================================
-- 0034 — Custom fields: one definition, mapped to a stakeholder and to forms
--
-- The old model had a single axis. `custom_field_definitions.entity_type` was
-- one of student / staff / admission, and it silently answered three different
-- questions at once:
--
--     whose information is this?      (the stakeholder)
--     which form captures it?         (the placement)
--     which table stores the value?   (the storage)
--
-- Conflating them costs real behaviour. A school that wants "Aadhaar number"
-- asked for at enquiry AND carried onto the student record had to define it
-- twice, under two entity types, with two keys that nothing kept in step. Worse:
-- `admission_convert_enquiry` copies the whole `custom_fields` bag from the
-- enquiry onto the new student row, so the enquiry's keys landed on the student
-- while the student form — which only ever loaded entity_type = 'student'
-- definitions — could not see them. The values were there, invisible, and the
-- first thing that pruned unknown keys would have deleted them.
--
-- This migration splits the axes:
--
--   stakeholder  lives on the definition. Whose information this is, and
--                therefore which forms may even offer it.
--   placement    is a row per (field, form). Which forms capture it, in what
--                order on each, and whether it is required THERE.
--   storage      is a property of the form, not of the field, and stays in the
--                application layer (FORM_STORAGE in the custom-fields feature)
--                because it is the app that writes the bag.
--
-- Per-placement `is_required` is the point of the whole exercise. An enquiry is
-- a phone number and a name; an application is the full record. The same field
-- being optional on one and mandatory on the other is not an edge case, it is
-- how an admission funnel works.
--
-- On `guardian` as a stakeholder: there is no guardians table. A guardian field
-- is stored in the bag of the record it was captured on, exactly as the built-in
-- `guardian_name` / `father_name` / `mother_name` columns already are. It is a
-- grouping and a placement rule, not a separate identity — two siblings carry
-- two independent copies. That is a limitation of the existing data model, not
-- something this migration introduces, and it is stated here so nobody reads
-- more into the word than is there.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The stakeholder axis
-- -----------------------------------------------------------------------------
alter table public.custom_field_definitions
  add column if not exists stakeholder text,
  add column if not exists help_text   text;

comment on column public.custom_field_definitions.stakeholder is
  'Whose information this field holds: student, guardian or staff. Decides which '
  'forms may carry it — see public.custom_field_form_allowed().';

comment on column public.custom_field_definitions.help_text is
  'Optional sentence rendered under the input. The place to put "as printed on '
  'the birth certificate" so it is asked once rather than corrected later.';

-- An `admission` field was always a field about the student — it was captured on
-- the enquiry, and its value follows the applicant onto the student record.
update public.custom_field_definitions
   set stakeholder = case entity_type
                       when 'staff' then 'staff'
                       else 'student'
                     end
 where stakeholder is null;


-- -----------------------------------------------------------------------------
-- 2. Placements
--
-- The composite foreign key is deliberate. `(field_id, school_id)` referencing
-- `(id, school_id)` makes it structurally impossible to attach one tenant's
-- placement to another tenant's field, which a plain `field_id` FK plus RLS
-- would only make unlikely.
-- -----------------------------------------------------------------------------
alter table public.custom_field_definitions
  drop constraint if exists custom_field_definitions_id_school_key;
alter table public.custom_field_definitions
  add constraint custom_field_definitions_id_school_key unique (id, school_id);

create table if not exists public.custom_field_placements (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  field_id    uuid not null,
  form_key    text not null,
  -- Required HERE. The same field is routinely optional at enquiry and
  -- mandatory on the application; one flag on the definition cannot say that.
  is_required boolean not null default false,
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),

  constraint custom_field_placements_field_fkey
    foreign key (field_id, school_id)
    references public.custom_field_definitions (id, school_id) on delete cascade,
  constraint custom_field_placements_form_check
    check (form_key in ('enquiry', 'application', 'student', 'staff')),
  unique (field_id, form_key)
);

comment on table public.custom_field_placements is
  'One row per (custom field, form). Where a field is asked, in what order, and '
  'whether it is required on that form specifically.';

create index if not exists idx_cfp_school_form
  on public.custom_field_placements (school_id, form_key, sort_order);
create index if not exists idx_cfp_field
  on public.custom_field_placements (field_id);


-- -----------------------------------------------------------------------------
-- 3. Which forms a stakeholder may appear on
--
-- One function, called by both guards, so the matrix is stated once. A staff
-- field on the enquiry form is not a preference, it is a mistake: there is no
-- staff row to store it against.
-- -----------------------------------------------------------------------------
create or replace function public.custom_field_form_allowed(
  p_stakeholder text,
  p_form_key    text
) returns boolean
language sql immutable set search_path = '' as $$
  select case p_stakeholder
           when 'student'  then p_form_key in ('enquiry', 'application', 'student')
           when 'guardian' then p_form_key in ('enquiry', 'application', 'student')
           when 'staff'    then p_form_key = 'staff'
           else false
         end
$$;

create or replace function public.guard_custom_field_placement()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_stakeholder text;
begin
  select d.stakeholder into v_stakeholder
    from public.custom_field_definitions d
   where d.id = new.field_id;

  if not public.custom_field_form_allowed(v_stakeholder, new.form_key) then
    raise exception
      'A % field cannot be placed on the % form — there is nowhere to store the value.',
      v_stakeholder, new.form_key;
  end if;
  return new;
end $$;

drop trigger if exists trg_cfp_guard on public.custom_field_placements;
create trigger trg_cfp_guard
  before insert or update of field_id, form_key on public.custom_field_placements
  for each row execute function public.guard_custom_field_placement();

-- The same rule from the other side: changing a field's stakeholder must not
-- strand placements that were legal under the old one.
create or replace function public.guard_custom_field_stakeholder()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_bad text;
begin
  if new.stakeholder is not distinct from old.stakeholder then
    return new;
  end if;

  select string_agg(p.form_key, ', ' order by p.form_key) into v_bad
    from public.custom_field_placements p
   where p.field_id = new.id
     and not public.custom_field_form_allowed(new.stakeholder, p.form_key);

  if v_bad is not null then
    raise exception
      'This field is on the % form, which a % field cannot use. Remove that form first.',
      v_bad, new.stakeholder;
  end if;
  return new;
end $$;

drop trigger if exists trg_cfd_stakeholder on public.custom_field_definitions;
create trigger trg_cfd_stakeholder
  before update of stakeholder on public.custom_field_definitions
  for each row execute function public.guard_custom_field_stakeholder();

-- -----------------------------------------------------------------------------
-- The key is the name the value is filed under, in three JSONB bags that hold no
-- reference back to this table. Renaming it after a single value exists orphans
-- every one of them, silently, with no error and no way to find them again. So:
-- rename freely while unused, refuse once used.
--
-- `security definer` because the count spans students, staff and enquiries, and
-- a settings administrator holding only a settings grant must still get a
-- truthful answer rather than a zero produced by RLS.
-- -----------------------------------------------------------------------------
create or replace function public.guard_custom_field_key()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_used bigint;
begin
  if new.field_key = old.field_key then
    return new;
  end if;

  select (select count(*) from public.students s
           where s.school_id = old.school_id and s.custom_fields ? old.field_key)
       + (select count(*) from public.staff st
           where st.school_id = old.school_id and st.custom_fields ? old.field_key)
       + (select count(*) from public.admission_enquiries e
           where e.school_id = old.school_id and e.custom_fields ? old.field_key)
    into v_used;

  if v_used > 0 then
    raise exception
      'The key "%" already holds a value on % record(s). Renaming it would orphan '
      'every one of them — add a new field instead.', old.field_key, v_used;
  end if;
  return new;
end $$;

drop trigger if exists trg_cfd_key on public.custom_field_definitions;
create trigger trg_cfd_key
  before update of field_key on public.custom_field_definitions
  for each row execute function public.guard_custom_field_key();


-- -----------------------------------------------------------------------------
-- 4. Backfill placements from the old single axis
--
-- An `admission` field was rendered by the enquiry form, which serves the whole
-- pipeline, so it becomes a placement on both `enquiry` and `application`.
-- Required and order carry across unchanged; nothing a school configured before
-- this migration changes shape on screen.
-- -----------------------------------------------------------------------------
insert into public.custom_field_placements
  (school_id, field_id, form_key, is_required, sort_order)
select d.school_id, d.id, f.form_key, d.is_required, d.sort_order
  from public.custom_field_definitions d
  cross join lateral (
    select unnest(
      case d.entity_type
        when 'admission' then array['enquiry', 'application']
        when 'student'   then array['student']
        when 'staff'     then array['staff']
      end
    ) as form_key
  ) f
on conflict (field_id, form_key) do nothing;


-- -----------------------------------------------------------------------------
-- 5. Collapse keys that the old two-axis unique allowed to be defined twice
--
-- `unique (school_id, entity_type, field_key)` permitted `blood_group` as an
-- admission field AND as a student field. They were always meant to be the same
-- question; the value already flows from one to the other through
-- confirm_admission(). Fold them into one definition carrying both placements.
--
-- Different types under one key is not something this migration may guess at, so
-- it stops rather than picking a winner.
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
begin
  for r in
    select d.school_id,
           d.field_key,
           (array_agg(d.id order by d.created_at, d.id))[1] as keep_id,
           array_agg(d.id order by d.created_at, d.id)      as all_ids,
           count(distinct d.field_type)                     as type_count,
           count(distinct d.stakeholder)                    as stakeholder_count
      from public.custom_field_definitions d
     group by d.school_id, d.field_key
    having count(*) > 1
  loop
    if r.type_count > 1 or r.stakeholder_count > 1 then
      raise exception
        'Custom field key "%" is defined % ways in school %. Rename or delete the '
        'duplicates before applying 0034.',
        r.field_key, greatest(r.type_count, r.stakeholder_count), r.school_id;
    end if;

    -- Where the survivor has no placement on that form, move it across.
    update public.custom_field_placements p
       set field_id = r.keep_id
     where p.field_id = any (r.all_ids)
       and p.field_id <> r.keep_id
       and not exists (
             select 1 from public.custom_field_placements q
              where q.field_id = r.keep_id and q.form_key = p.form_key);

    -- Where both had one, the stricter requirement wins. Relaxing a field a
    -- school marked mandatory is not a migration's decision to make.
    update public.custom_field_placements q
       set is_required = true
     where q.field_id = r.keep_id
       and exists (
             select 1 from public.custom_field_placements p
              where p.field_id = any (r.all_ids)
                and p.field_id <> r.keep_id
                and p.form_key = q.form_key
                and p.is_required);

    delete from public.custom_field_definitions d
     where d.id = any (r.all_ids) and d.id <> r.keep_id;

    raise notice '0034: merged % duplicate definition(s) of key "%"',
      array_length(r.all_ids, 1) - 1, r.field_key;
  end loop;
end $$;


-- -----------------------------------------------------------------------------
-- 6. Retire the old axis
--
-- Dropped, not left behind. A column that no longer decides anything but still
-- holds a plausible-looking value is the thing that makes the next person
-- reading this schema wrong.
-- -----------------------------------------------------------------------------
alter table public.custom_field_definitions
  alter column stakeholder set not null;

alter table public.custom_field_definitions
  drop constraint if exists custom_field_definitions_stakeholder_check;
alter table public.custom_field_definitions
  add constraint custom_field_definitions_stakeholder_check
  check (stakeholder in ('student', 'guardian', 'staff'));

drop index if exists public.idx_cfd_school_entity;

alter table public.custom_field_definitions
  drop constraint if exists custom_field_definitions_school_id_entity_type_field_key_key;
alter table public.custom_field_definitions
  drop column if exists entity_type,
  drop column if exists is_required,
  drop column if exists sort_order;

-- One definition per key per school. This is what lets a value captured at
-- enquiry be understood by the student form after confirm_admission() copies the
-- bag across: the key means the same thing on both sides of the conversion.
alter table public.custom_field_definitions
  drop constraint if exists custom_field_definitions_school_key_uniq;
alter table public.custom_field_definitions
  add constraint custom_field_definitions_school_key_uniq unique (school_id, field_key);

create index if not exists idx_cfd_school_stakeholder
  on public.custom_field_definitions (school_id, stakeholder);


-- -----------------------------------------------------------------------------
-- 7. The new table gets a scope decision, like every other RLS'd table
-- -----------------------------------------------------------------------------
insert into iam.scope_map
  (table_name, resource_path, note, generated)
values
  ('custom_field_placements', 'settings.school',
   'School-level configuration, like the definitions it points at.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('custom_field_placements', 'settings');


-- -----------------------------------------------------------------------------
-- 8. Read API
--
-- `p_form_keys` is an array because the admission pipeline is one record edited
-- through more than one form: at the enquiry stage the screen shows the enquiry
-- placements, and from the application stage on it shows enquiry ∪ application.
-- A field required on the application therefore starts being required exactly
-- when the record becomes an application, which is the behaviour the split of
-- is_required onto the placement exists to provide.
--
-- Where a field appears on both, the stricter requirement and the earlier
-- position win.
-- -----------------------------------------------------------------------------
create or replace function public.custom_fields_for_form(p_form_keys text[])
returns table (
  id          uuid,
  field_key   text,
  label       text,
  field_type  text,
  options     jsonb,
  help_text   text,
  stakeholder text,
  is_required boolean,
  sort_order  int
)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.field_key, d.label, d.field_type, d.options, d.help_text, d.stakeholder,
         bool_or(p.is_required) as is_required,
         min(p.sort_order)      as sort_order
    from public.custom_field_definitions d
    join public.custom_field_placements p on p.field_id = d.id
   where d.is_active
     and p.form_key = any (coalesce(p_form_keys, '{}'::text[]))
   group by d.id, d.field_key, d.label, d.field_type, d.options, d.help_text, d.stakeholder
   order by min(p.sort_order), d.label
$$;

comment on function public.custom_fields_for_form(text[]) is
  'Active custom fields placed on any of the given forms, with the strictest '
  'requirement and earliest position across those forms.';

-- Every definition with its placements, for the settings screen. Includes
-- inactive fields: retiring a field must not make it disappear from the page
-- that is the only way to bring it back.
create or replace function public.custom_field_catalog()
returns table (
  id          uuid,
  field_key   text,
  label       text,
  field_type  text,
  options     jsonb,
  help_text   text,
  stakeholder text,
  is_active   boolean,
  created_at  timestamptz,
  placements  jsonb
)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.field_key, d.label, d.field_type, d.options, d.help_text,
         d.stakeholder, d.is_active, d.created_at,
         coalesce((
           select jsonb_agg(
                    jsonb_build_object(
                      'form_key',    p.form_key,
                      'is_required', p.is_required,
                      'sort_order',  p.sort_order)
                    order by p.sort_order, p.form_key)
             from public.custom_field_placements p
            where p.field_id = d.id), '[]'::jsonb) as placements
    from public.custom_field_definitions d
   order by d.stakeholder, d.label
$$;


-- -----------------------------------------------------------------------------
-- 9. Write API
--
-- A definition and its placements are one decision, and PostgREST cannot make
-- two writes into one transaction. Through the client the failure mode is a
-- field saved with no placements — which renders nowhere, so the administrator
-- sees their new field simply not appear and has no way to tell why. Inside a
-- function the two writes either both land or neither does.
-- -----------------------------------------------------------------------------
create or replace function public.custom_field_save(
  p_id          uuid,
  p_field_key   text,
  p_label       text,
  p_field_type  text,
  p_options     jsonb,
  p_help_text   text,
  p_stakeholder text,
  p_is_active   boolean,
  p_placements  jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_id     uuid := p_id;
  v_forms  text[];
begin
  if v_school is null then
    raise exception 'No school in context.';
  end if;

  if p_placements is null
     or jsonb_typeof(p_placements) <> 'array'
     or jsonb_array_length(p_placements) = 0 then
    raise exception
      'Choose at least one form for this field. A field on no form is asked '
      'nowhere and captures nothing.';
  end if;

  if v_id is null then
    insert into public.custom_field_definitions
      (school_id, field_key, label, field_type, options, help_text, stakeholder, is_active)
    values
      (v_school, p_field_key, p_label, p_field_type,
       coalesce(p_options, '[]'::jsonb), nullif(btrim(coalesce(p_help_text, '')), ''),
       p_stakeholder, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.custom_field_definitions
       set field_key   = p_field_key,
           label       = p_label,
           field_type  = p_field_type,
           options     = coalesce(p_options, '[]'::jsonb),
           help_text   = nullif(btrim(coalesce(p_help_text, '')), ''),
           stakeholder = p_stakeholder,
           is_active   = coalesce(p_is_active, true)
     where id = v_id;

    if not found then
      raise exception 'That field no longer exists.';
    end if;
  end if;

  insert into public.custom_field_placements
    (school_id, field_id, form_key, is_required, sort_order)
  select v_school, v_id, e->>'form_key',
         coalesce((e->>'is_required')::boolean, false),
         coalesce((e->>'sort_order')::int, 0)
    from jsonb_array_elements(p_placements) e
  on conflict (field_id, form_key) do update
     set is_required = excluded.is_required,
         sort_order  = excluded.sort_order;

  select array_agg(e->>'form_key') into v_forms from jsonb_array_elements(p_placements) e;
  delete from public.custom_field_placements
   where field_id = v_id and not (form_key = any (v_forms));

  return v_id;
end $$;

grant execute on function public.custom_field_form_allowed(text, text) to authenticated;
grant execute on function public.custom_fields_for_form(text[])        to authenticated;
grant execute on function public.custom_field_catalog()                to authenticated;
grant execute on function public.custom_field_save(
  uuid, text, text, text, jsonb, text, text, boolean, jsonb)           to authenticated;


-- -----------------------------------------------------------------------------
-- 10. Verification
--
-- Migrations run as the owner, so a do-block that only inspects the resting
-- state proves nothing about what the request role will experience. Everything
-- below exercises a transition and then undoes it.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_id       uuid;
  v_enq      record;
  v_stu      record;
  v_blocked  boolean;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0034: no school to verify against; skipping';
    return;
  end if;

  insert into public.custom_field_definitions
    (school_id, field_key, label, field_type, stakeholder)
  values (v_school, 'zz_probe_0034', 'ZZ probe', 'text', 'student')
  returning id into v_id;

  insert into public.custom_field_placements (school_id, field_id, form_key, is_required, sort_order)
  values (v_school, v_id, 'enquiry',     false, 5),
         (v_school, v_id, 'application', true,  2);

  -- (a) The union, and the strictest-wins rule across it.
  select is_required, sort_order into v_enq
    from public.custom_fields_for_form(array['enquiry']) where id = v_id;
  select is_required, sort_order into v_stu
    from public.custom_fields_for_form(array['enquiry', 'application']) where id = v_id;

  if v_enq.is_required or v_enq.sort_order <> 5 then
    raise exception '0034: enquiry placement wrong (required=%, order=%)',
      v_enq.is_required, v_enq.sort_order;
  end if;
  if not v_stu.is_required or v_stu.sort_order <> 2 then
    raise exception '0034: union placement wrong (required=%, order=%)',
      v_stu.is_required, v_stu.sort_order;
  end if;

  -- (b) A field placed on no form of the requested set is absent, not present
  --     and empty. This is what stops an application-only field leaking into
  --     the enquiry screen.
  if exists (select 1 from public.custom_fields_for_form(array['staff']) where id = v_id) then
    raise exception '0034: a student field surfaced on the staff form';
  end if;

  -- (c) The stakeholder guard, from both sides.
  v_blocked := false;
  begin
    insert into public.custom_field_placements (school_id, field_id, form_key)
    values (v_school, v_id, 'staff');
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0034: a student field was accepted onto the staff form';
  end if;

  v_blocked := false;
  begin
    update public.custom_field_definitions set stakeholder = 'staff' where id = v_id;
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0034: stakeholder changed out from under its placements';
  end if;

  -- (d) Rename is allowed while the key holds no values.
  update public.custom_field_definitions set field_key = 'zz_probe_0034b' where id = v_id;

  delete from public.custom_field_definitions where id = v_id;
  if exists (select 1 from public.custom_field_placements where field_id = v_id) then
    raise exception '0034: placements outlived their definition';
  end if;

  raise notice '0034: placement union, form isolation, both stakeholder guards and cascade all verified';
end $$;
