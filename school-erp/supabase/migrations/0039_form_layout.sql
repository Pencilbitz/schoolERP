-- =============================================================================
-- 0039 — Form layout: one configuration covering built-in and custom fields
--
-- Migration 0034 made custom fields configurable per form: where they are asked,
-- in what order, and whether they are required there. Built-in fields got none
-- of that. A school that does not collect caste, or that calls a guardian a
-- "sponsor", or that wants the Aadhaar number above the address, had no way to
-- say so — those fields were JSX, and JSX is not configuration.
--
-- This migration puts every field on one footing. Three things exist now:
--
--   field_groups          the sections a form is divided into. Per form, because
--                         the same field belongs under "About the student" on a
--                         public application and under "Personal" on the staff
--                         record, and one global heading cannot be both.
--
--   form_field_settings   the per-form settings for a BUILT-IN field: visible,
--                         required, label, position, group. Sparse — a row
--                         exists only where a school has changed something, so
--                         an untouched install carries no rows and gets the
--                         shipped defaults.
--
--   custom_field_placements
--                         gains `is_visible` and `group_id`, so a custom field
--                         is configured through the same four controls as a
--                         built-in one.
--
-- `portal` joins the form keys. The public admission form was the one screen
-- that could not carry a custom field at all: a school could define "previous
-- school" and ask it at the counter but not on the link it posts on Facebook.
--
-- On `source`: a built-in field is either a real column or a key in the
-- `details` bag, and the two namespaces can collide — `father_name` is a column
-- on students and a detail key on staff. Carrying the source in the unique key
-- means a future form holding both cannot silently share one settings row.
--
-- On locked fields: some columns are what make the record a record. A student
-- with no name and no class is not a student with fields hidden, it is a row
-- nothing can find or admit. `form_field_locked()` states which those are, and
-- a trigger enforces it — the settings screen greys them out, but the screen is
-- not what makes it true.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The portal joins the forms
--
-- Both the placement check and the stakeholder matrix have to learn it, or a
-- field placed on the portal is refused by whichever of the two was missed.
-- -----------------------------------------------------------------------------
alter table public.custom_field_placements
  drop constraint if exists custom_field_placements_form_check;
alter table public.custom_field_placements
  add constraint custom_field_placements_form_check
  check (form_key in ('enquiry', 'application', 'student', 'staff', 'portal'));

create or replace function public.custom_field_form_allowed(
  p_stakeholder text,
  p_form_key    text
) returns boolean
language sql immutable set search_path = '' as $$
  select case p_stakeholder
           -- The portal is an enquiry submitted by the parent rather than typed
           -- at the counter, so it carries the same stakeholders the enquiry does.
           when 'student'  then p_form_key in ('enquiry', 'application', 'student', 'portal')
           when 'guardian' then p_form_key in ('enquiry', 'application', 'student', 'portal')
           when 'staff'    then p_form_key = 'staff'
           else false
         end
$$;


-- -----------------------------------------------------------------------------
-- 2. Groups
-- -----------------------------------------------------------------------------
create table if not exists public.field_groups (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  form_key    text not null,
  title       text not null,
  description text,
  sort_order  int  not null default 0,
  -- Seeded from a section the application ships (STUDENT_DETAIL_SECTIONS and
  -- friends). Kept so a school's renamed "Personal" still lines up with the
  -- fields the application files under `personal`, rather than orphaning them.
  system_key  text,
  created_at  timestamptz not null default now(),

  constraint field_groups_form_check
    check (form_key in ('enquiry', 'application', 'student', 'staff', 'portal')),
  constraint field_groups_title_uniq unique (school_id, form_key, title)
);

comment on table public.field_groups is
  'The sections a form is divided into. Per form: the same field sits under a '
  'different heading on the public application and on the staff record.';

create unique index if not exists idx_field_groups_system
  on public.field_groups (school_id, form_key, system_key)
  where system_key is not null;

create index if not exists idx_field_groups_form
  on public.field_groups (school_id, form_key, sort_order);


-- -----------------------------------------------------------------------------
-- 3. Which built-in fields may never be hidden
--
-- Stated as a function so the rule has one home. The settings screen reads it to
-- grey the switch out; the trigger below reads it to make that greying true.
-- -----------------------------------------------------------------------------
create or replace function public.form_field_locked(
  p_form_key  text,
  p_source    text,
  p_field_key text
) returns boolean
language sql immutable set search_path = '' as $$
  select p_source = 'column' and case p_form_key
           -- A student is found by name and taught in a class.
           when 'student'     then p_field_key in ('first_name', 'class_name', 'status',
                                                   'academic_session_id')
           -- An employee is found by name.
           when 'staff'       then p_field_key in ('first_name', 'status')
           -- An enquiry with no name and no class cannot be followed up or
           -- counted against a seat.
           when 'enquiry'     then p_field_key in ('student_name', 'class_applied', 'status')
           when 'application' then p_field_key in ('student_name', 'class_applied', 'status')
           -- The public form additionally needs a way to reach the applicant.
           -- `portalApplicationSchema` requires `phone` outright — not "phone or
           -- email" — so hiding it produces a form that can be filled in and
           -- never submitted, which is worse than not offering it.
           when 'portal'      then p_field_key in ('student_name', 'class_applied', 'phone')
           else false
         end
$$;

comment on function public.form_field_locked(text, text, text) is
  'True where hiding a built-in field would leave a record that cannot be found, '
  'taught or followed up. The settings screen greys these; this is what enforces it.';


-- -----------------------------------------------------------------------------
-- 4. Per-form settings for built-in fields
--
-- Sparse by design. No row means "as shipped", so a fresh school carries none of
-- these and the application's own defaults are the answer. Only a deliberate
-- change writes a row.
-- -----------------------------------------------------------------------------
create table if not exists public.form_field_settings (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  form_key       text not null,
  -- 'column' — a real column on the record's table.
  -- 'detail'  — a key inside the record's `details` JSONB bag.
  source         text not null,
  field_key      text not null,
  is_visible     boolean not null default true,
  is_required    boolean not null default false,
  -- Display only. The column and the bag key never change, so a rename cannot
  -- orphan a value the way renaming a custom field's key would.
  label_override text,
  sort_order     int not null default 0,
  group_id       uuid references public.field_groups(id) on delete set null,
  updated_at     timestamptz not null default now(),

  constraint form_field_settings_form_check
    check (form_key in ('enquiry', 'application', 'student', 'staff', 'portal')),
  constraint form_field_settings_source_check
    check (source in ('column', 'detail')),
  constraint form_field_settings_label_check
    check (label_override is null or btrim(label_override) <> ''),
  unique (school_id, form_key, source, field_key)
);

comment on table public.form_field_settings is
  'Per-form display settings for a built-in field. Sparse: a missing row means '
  'the field renders exactly as the application ships it.';

create index if not exists idx_ffs_school_form
  on public.form_field_settings (school_id, form_key, sort_order);


-- A hidden field cannot be required: the form would refuse to submit over an
-- input nobody can see and no message could explain. Caught here rather than in
-- the UI, because the UI is not the only writer.
create or replace function public.guard_form_field_settings()
returns trigger language plpgsql set search_path = '' as $$
begin
  if public.form_field_locked(new.form_key, new.source, new.field_key)
     and not new.is_visible then
    raise exception
      'The % field cannot be hidden on the % form — the record would be '
      'unusable without it.', new.field_key, new.form_key;
  end if;

  if new.is_required and not new.is_visible then
    raise exception
      'The % field is hidden, so it cannot also be required — the form could '
      'never be submitted.', new.field_key;
  end if;

  -- A group belongs to exactly one form. Filing a field under another form's
  -- section would render it under a heading that form never shows.
  if new.group_id is not null
     and not exists (select 1 from public.field_groups g
                      where g.id = new.group_id and g.form_key = new.form_key) then
    raise exception 'That group belongs to a different form.';
  end if;

  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_ffs_guard on public.form_field_settings;
create trigger trg_ffs_guard
  before insert or update on public.form_field_settings
  for each row execute function public.guard_form_field_settings();


-- -----------------------------------------------------------------------------
-- 5. Custom placements get the same two controls
--
-- `is_visible` is not the same as having no placement. Removing the placement
-- forgets the order, the requirement and the group; hiding keeps all three, so
-- a field taken off a form for one admission season comes back configured.
-- -----------------------------------------------------------------------------
alter table public.custom_field_placements
  add column if not exists is_visible boolean not null default true,
  add column if not exists group_id   uuid references public.field_groups(id) on delete set null;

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

  if new.is_required and not new.is_visible then
    raise exception
      'This field is hidden on the % form, so it cannot also be required there.',
      new.form_key;
  end if;

  if new.group_id is not null
     and not exists (select 1 from public.field_groups g
                      where g.id = new.group_id and g.form_key = new.form_key) then
    raise exception 'That group belongs to a different form.';
  end if;

  return new;
end $$;

drop trigger if exists trg_cfp_guard on public.custom_field_placements;
create trigger trg_cfp_guard
  before insert or update on public.custom_field_placements
  for each row execute function public.guard_custom_field_placement();


-- -----------------------------------------------------------------------------
-- 6. RLS. Both tables are school configuration, like the definitions they extend.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('field_groups', 'settings.school',
   'School-level form configuration, like the field definitions it groups.', true),
  ('form_field_settings', 'settings.school',
   'School-level form configuration for built-in fields.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('field_groups',        'settings');
select public.apply_tenant_rls('form_field_settings', 'settings');


-- -----------------------------------------------------------------------------
-- 7. Read API
--
-- One call returns everything a form needs to lay itself out: its groups, its
-- built-in overrides, and its custom fields. Three round trips would let a form
-- render with its groups but not its overrides, which is a flash of the wrong
-- layout on every page load.
--
-- Built-in fields are NOT enumerated here. The application owns the list of
-- fields it ships — the database has no way to know that `middle_name` exists —
-- so this returns only the overrides, and the application merges them onto its
-- own registry. A settings row for a field the application no longer ships is
-- inert rather than an error.
-- -----------------------------------------------------------------------------
create or replace function public.form_layout(p_form_keys text[])
returns jsonb
language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',          g.id,
               'form_key',    g.form_key,
               'title',       g.title,
               'description', g.description,
               'system_key',  g.system_key,
               'sort_order',  g.sort_order)
             order by g.sort_order, g.title)
        from public.field_groups g
       where g.form_key = any (coalesce(p_form_keys, '{}'::text[]))), '[]'::jsonb),

    'builtins', coalesce((
      select jsonb_agg(jsonb_build_object(
               'form_key',       s.form_key,
               'source',         s.source,
               'field_key',      s.field_key,
               'is_visible',     s.is_visible,
               'is_required',    s.is_required,
               'label_override', s.label_override,
               'sort_order',     s.sort_order,
               'group_id',       s.group_id)
             order by s.sort_order, s.field_key)
        from public.form_field_settings s
       where s.form_key = any (coalesce(p_form_keys, '{}'::text[]))), '[]'::jsonb),

    -- Where a field sits on more than one of the requested forms, the strictest
    -- requirement and the earliest position win — the rule 0034 established for
    -- the enquiry ∪ application union, applied unchanged. Hidden on every
    -- requested form means hidden; visible on any means visible.
    --
    -- The fold happens in an inner query rather than inside `jsonb_agg`:
    -- Postgres refuses an aggregate nested in another aggregate's argument, so
    -- `jsonb_agg(... bool_or(...) ...)` does not compile.
    'custom', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',          c.id,
               'field_key',   c.field_key,
               'label',       c.label,
               'field_type',  c.field_type,
               'options',     c.options,
               'help_text',   c.help_text,
               'stakeholder', c.stakeholder,
               'is_required', c.is_required,
               'is_visible',  c.is_visible,
               'sort_order',  c.sort_order,
               'group_id',    c.group_id)
             order by c.sort_order, c.label)
        from (
          select d.id, d.field_key, d.label, d.field_type, d.options,
                 d.help_text, d.stakeholder,
                 bool_or(p.is_required) as is_required,
                 bool_or(p.is_visible)  as is_visible,
                 min(p.sort_order)      as sort_order,
                 (array_agg(p.group_id order by p.sort_order))[1] as group_id
            from public.custom_field_definitions d
            join public.custom_field_placements p on p.field_id = d.id
           where d.is_active
             and p.form_key = any (coalesce(p_form_keys, '{}'::text[]))
           group by d.id, d.field_key, d.label, d.field_type, d.options,
                    d.help_text, d.stakeholder
        ) c), '[]'::jsonb)
  )
$$;

comment on function public.form_layout(text[]) is
  'Groups, built-in overrides and custom fields for the given forms, in one '
  'call. Built-in fields themselves come from the application registry; this '
  'returns only what a school has changed about them.';


-- -----------------------------------------------------------------------------
-- 8. Write API
--
-- The settings screen saves a whole form at once — reordering one field renumbers
-- its neighbours, and half a reorder is a layout no one asked for. So the unit of
-- work is the form, not the field.
-- -----------------------------------------------------------------------------
create or replace function public.form_layout_save(
  p_form_key text,
  p_groups   jsonb,   -- [{id?, title, description?, sort_order, system_key?}]
  p_builtins jsonb    -- [{source, field_key, is_visible, is_required, label_override?, sort_order, group_ref?}]
) returns jsonb
language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_keep   uuid[] := '{}';
  v_map    jsonb  := '{}'::jsonb;   -- client-side group ref -> real id
  r        record;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No school in context.';
  end if;

  if p_form_key not in ('enquiry', 'application', 'student', 'staff', 'portal') then
    raise exception 'Unknown form "%".', p_form_key;
  end if;

  -- Groups first: a built-in row may reference one created in this same call,
  -- so the new ids have to exist before the settings are written.
  for r in
    select e->>'ref'                            as ref,
           nullif(e->>'id', '')::uuid           as id,
           btrim(e->>'title')                   as title,
           nullif(btrim(coalesce(e->>'description','')), '') as description,
           nullif(e->>'system_key', '')         as system_key,
           coalesce((e->>'sort_order')::int, 0) as sort_order
      from jsonb_array_elements(coalesce(p_groups, '[]'::jsonb)) e
  loop
    if r.title is null or r.title = '' then
      raise exception 'A group needs a name.';
    end if;

    if r.id is null then
      insert into public.field_groups
        (school_id, form_key, title, description, system_key, sort_order)
      values (v_school, p_form_key, r.title, r.description, r.system_key, r.sort_order)
      returning id into v_id;
    else
      update public.field_groups
         set title = r.title, description = r.description,
             system_key = r.system_key, sort_order = r.sort_order
       where id = r.id and form_key = p_form_key
      returning id into v_id;

      if v_id is null then
        raise exception 'That group no longer exists.';
      end if;
    end if;

    v_keep := v_keep || v_id;
    if r.ref is not null then
      v_map := v_map || jsonb_build_object(r.ref, v_id);
    end if;
  end loop;

  -- Groups dropped from the payload go, and `on delete set null` lets the
  -- fields that were in them fall back to ungrouped rather than vanish.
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
         coalesce(
           nullif(e->>'group_id', '')::uuid,
           nullif(v_map->>(e->>'group_ref'), '')::uuid)
    from jsonb_array_elements(coalesce(p_builtins, '[]'::jsonb)) e
  on conflict (school_id, form_key, source, field_key) do update
     set is_visible     = excluded.is_visible,
         is_required    = excluded.is_required,
         label_override = excluded.label_override,
         sort_order     = excluded.sort_order,
         group_id       = excluded.group_id;

  return public.form_layout(array[p_form_key]);
end $$;


-- The definition-plus-placements writer from 0034, extended with the two new
-- placement controls. Same transaction guarantee, same reason.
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
    (school_id, field_id, form_key, is_required, is_visible, sort_order, group_id)
  select v_school, v_id, e->>'form_key',
         coalesce((e->>'is_required')::boolean, false),
         coalesce((e->>'is_visible')::boolean, true),
         coalesce((e->>'sort_order')::int, 0),
         nullif(e->>'group_id', '')::uuid
    from jsonb_array_elements(p_placements) e
  on conflict (field_id, form_key) do update
     set is_required = excluded.is_required,
         is_visible  = excluded.is_visible,
         sort_order  = excluded.sort_order,
         group_id    = excluded.group_id;

  select array_agg(e->>'form_key') into v_forms from jsonb_array_elements(p_placements) e;
  delete from public.custom_field_placements
   where field_id = v_id and not (form_key = any (v_forms));

  return v_id;
end $$;


-- The catalog gains the two new controls so the settings screen can render a
-- custom field and a built-in one through the same row component.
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
                      'is_visible',  p.is_visible,
                      'group_id',    p.group_id,
                      'sort_order',  p.sort_order)
                    order by p.sort_order, p.form_key)
             from public.custom_field_placements p
            where p.field_id = d.id), '[]'::jsonb) as placements
    from public.custom_field_definitions d
   order by d.stakeholder, d.label
$$;

grant execute on function public.form_field_locked(text, text, text)          to authenticated;
grant execute on function public.form_layout(text[])                          to authenticated;
grant execute on function public.form_layout_save(text, jsonb, jsonb)         to authenticated;

-- -----------------------------------------------------------------------------
-- The public admission form is filled in by somebody with no account, so its
-- layout has to be readable anonymously. `form_layout` cannot serve that: it is
-- `security invoker` and resolves the school from the session, and an anonymous
-- caller has neither.
--
-- So this is a separate `security definer` function taking the school
-- explicitly, exactly as `portal_config` does — and it re-derives the same
-- gating that function applies. A school whose portal is closed must not hand
-- out the shape of the form behind it; without the `portal_enabled` join this
-- would be a small disclosure of every closed tenant's configuration.
--
-- Scoped to `portal` and nothing else. The enquiry, student and staff layouts
-- stay behind a session.
-- -----------------------------------------------------------------------------
create or replace function public.portal_form_layout(p_school_id uuid)
returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', g.id, 'form_key', g.form_key, 'title', g.title,
               'description', g.description, 'system_key', g.system_key,
               'sort_order', g.sort_order)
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
               'help_text', d.help_text, 'stakeholder', d.stakeholder,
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
   and (a.portal_closes_on is null or a.portal_closes_on >= current_date)
$$;

comment on function public.portal_form_layout(uuid) is
  'The public application form''s layout, for an anonymous caller. Gated on the '
  'same conditions as portal_config(), so a closed portal discloses nothing.';

grant execute on function public.portal_form_layout(uuid) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 9. Verification
--
-- Every check exercises a transition and undoes it. A do-block that only reads
-- the resting state proves the migration ran, not that it works.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_group   uuid;
  v_other   uuid;
  v_field   uuid;
  v_layout  jsonb;
  v_blocked boolean;
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0039: no school to verify against; skipping';
    return;
  end if;

  insert into public.field_groups (school_id, form_key, title, sort_order)
  values (v_school, 'student', 'ZZ probe group', 10) returning id into v_group;
  insert into public.field_groups (school_id, form_key, title, sort_order)
  values (v_school, 'staff', 'ZZ other form', 10) returning id into v_other;

  -- (a) A locked field cannot be hidden.
  v_blocked := false;
  begin
    insert into public.form_field_settings (school_id, form_key, source, field_key, is_visible)
    values (v_school, 'student', 'column', 'first_name', false);
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0039: first_name was hidden on the student form';
  end if;

  -- (b) Hidden-and-required is refused.
  v_blocked := false;
  begin
    insert into public.form_field_settings
      (school_id, form_key, source, field_key, is_visible, is_required)
    values (v_school, 'student', 'detail', 'zz_probe', false, true);
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0039: a hidden field was accepted as required';
  end if;

  -- (c) A group from another form is refused.
  v_blocked := false;
  begin
    insert into public.form_field_settings
      (school_id, form_key, source, field_key, group_id)
    values (v_school, 'student', 'detail', 'zz_probe', v_other);
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0039: a field was filed under another form''s group';
  end if;

  -- (d) The happy path, read back through the API rather than the table.
  insert into public.form_field_settings
    (school_id, form_key, source, field_key, is_visible, is_required,
     label_override, sort_order, group_id)
  values (v_school, 'student', 'detail', 'zz_probe', true, true, 'ZZ label', 7, v_group);

  v_layout := public.form_layout(array['student']);

  if not exists (
    select 1 from jsonb_array_elements(v_layout->'builtins') e
     where e->>'field_key' = 'zz_probe'
       and e->>'label_override' = 'ZZ label'
       and (e->>'sort_order')::int = 7
       and (e->>'is_required')::boolean
       and (e->>'group_id')::uuid = v_group) then
    raise exception '0039: the saved built-in override did not come back from form_layout';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(v_layout->'groups') e
     where (e->>'id')::uuid = v_group and e->>'title' = 'ZZ probe group') then
    raise exception '0039: the group did not come back from form_layout';
  end if;

  -- (e) A form asked for its own layout does not receive another form's groups.
  if exists (
    select 1 from jsonb_array_elements(v_layout->'groups') e
     where (e->>'id')::uuid = v_other) then
    raise exception '0039: the staff group leaked into the student layout';
  end if;

  -- (f) The portal accepts a student custom field, which before this migration
  --     it could not.
  insert into public.custom_field_definitions
    (school_id, field_key, label, field_type, stakeholder)
  values (v_school, 'zz_probe_0039', 'ZZ probe', 'text', 'student')
  returning id into v_field;

  insert into public.custom_field_placements
    (school_id, field_id, form_key, is_required, sort_order)
  values (v_school, v_field, 'portal', false, 3);

  if not exists (
    select 1 from jsonb_array_elements(public.form_layout(array['portal'])->'custom') e
     where (e->>'id')::uuid = v_field) then
    raise exception '0039: a portal custom field did not come back from form_layout';
  end if;

  -- (g) Hidden-and-required is refused on a placement too.
  v_blocked := false;
  begin
    update public.custom_field_placements
       set is_visible = false, is_required = true
     where field_id = v_field and form_key = 'portal';
  exception when others then v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0039: a hidden placement was accepted as required';
  end if;

  -- (h) Dropping a group leaves its fields ungrouped rather than deleting them.
  delete from public.field_groups where id = v_group;
  if not exists (
    select 1 from public.form_field_settings
     where school_id = v_school and form_key = 'student'
       and field_key = 'zz_probe' and group_id is null) then
    raise exception '0039: deleting a group took its fields with it';
  end if;

  delete from public.custom_field_definitions where id = v_field;
  delete from public.field_groups where id = v_other;
  delete from public.form_field_settings
   where school_id = v_school and field_key = 'zz_probe';

  raise notice '0039: locks, hidden/required guard, group scoping, portal placement, '
               'layout round trip and group-delete fallback all verified';
end $$;
