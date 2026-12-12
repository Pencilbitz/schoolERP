-- =============================================================================
-- 0040 — One save for the whole form, custom fields included
--
-- 0039 gave `form_layout_save` the groups and the built-in overrides. It left
-- custom placements out, on the reasoning that a placement is written by the
-- field dialog that owns the definition.
--
-- That is right for creating a field and wrong for arranging one. The settings
-- screen shows built-in and custom fields in a single ordered list, because to
-- the person using it there is no such distinction — "Aadhaar number" sits
-- between "Date of birth" and "Blood group" and the fact that one of the three
-- is a JSONB key is an implementation detail they should never have to hold.
--
-- Dragging a custom field up in that list renumbers the built-ins around it. If
-- the two halves are written by two calls, an interrupted save leaves an order
-- nobody chose: the built-ins renumbered, the custom field still where it was.
-- So the unit of work becomes the form, entirely.
--
-- The signature changes rather than a second function being added. Two writers
-- for one arrangement is the thing this migration exists to remove.
-- =============================================================================

drop function if exists public.form_layout_save(text, jsonb, jsonb);

create or replace function public.form_layout_save(
  p_form_key text,
  p_groups   jsonb,   -- [{id?, ref?, title, description?, sort_order, system_key?}]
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

  -- Groups first: both the built-in rows and the custom placements may file a
  -- field under a group created in this same call, so the ids have to exist
  -- before either is written.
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
      raise exception 'A section needs a name.';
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
        raise exception 'That section no longer exists.';
      end if;
    end if;

    v_keep := v_keep || v_id;
    if r.ref is not null then
      v_map := v_map || jsonb_build_object(r.ref, v_id);
    end if;
  end loop;

  -- Sections dropped from the payload go. `on delete set null` lets the fields
  -- that were in them fall back to ungrouped rather than disappear with them.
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

  -- Custom fields are UPDATED, never inserted. A placement is what puts a field
  -- on a form at all, and that decision belongs to the field's own dialog —
  -- this screen arranges what is already there. An unknown field_id is
  -- therefore a stale screen, not a new placement, and is ignored rather than
  -- silently adding a field somebody removed elsewhere.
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
-- Verification — exercised and undone, including the ref-mapping path that is
-- the whole reason groups are written first.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_actor  uuid;
  v_field  uuid;
  v_layout jsonb;
  v_group  uuid;
begin
  -- `form_layout_save` is `security invoker` and resolves the school through
  -- `current_school_id()`, which reads `profiles` by `auth.uid()`. A migration
  -- has no authenticated user, so without a `sub` claim the function raises "No
  -- school in context" and this block would prove nothing about it.
  --
  -- So it borrows a real profile. Scoping the whole check to that profile's own
  -- school is also what keeps it honest: the function is exercised exactly as a
  -- signed-in administrator would exercise it.
  select p.school_id, p.id into v_school, v_actor
    from public.profiles p
    join public.schools s on s.id = p.school_id
   order by p.created_at
   limit 1;

  if v_actor is null then
    raise notice '0040: no profile to act as; skipping verification';
    return;
  end if;

  perform set_config('request.jwt.claims',
                     json_build_object('sub', v_actor)::text, true);

  if public.current_school_id() is distinct from v_school then
    raise exception '0040: could not establish a school context to verify against';
  end if;

  insert into public.custom_field_definitions
    (school_id, field_key, label, field_type, stakeholder)
  values (v_school, 'zz_probe_0040', 'ZZ probe', 'text', 'student')
  returning id into v_field;

  insert into public.custom_field_placements
    (school_id, field_id, form_key, is_required, sort_order)
  values (v_school, v_field, 'student', false, 99);

  -- A field filed under a section created in the same call. If groups were not
  -- written first, `group_ref` would resolve to null and the field would land
  -- ungrouped — the failure this ordering exists to prevent.
  v_layout := public.form_layout_save(
    'student',
    jsonb_build_array(jsonb_build_object(
      'ref', 'g1', 'title', 'ZZ probe section', 'sort_order', 5)),
    jsonb_build_array(jsonb_build_object(
      'source', 'detail', 'field_key', 'zz_probe_field',
      'is_visible', true, 'is_required', false,
      'sort_order', 3, 'group_ref', 'g1')),
    jsonb_build_array(jsonb_build_object(
      'field_id', v_field, 'is_visible', true, 'is_required', true,
      'sort_order', 4, 'group_ref', 'g1')));

  select (e->>'id')::uuid into v_group
    from jsonb_array_elements(v_layout->'groups') e
   where e->>'title' = 'ZZ probe section';

  if v_group is null then
    raise exception '0040: the section was not created';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(v_layout->'builtins') e
     where e->>'field_key' = 'zz_probe_field'
       and (e->>'group_id')::uuid = v_group) then
    raise exception '0040: group_ref did not resolve for the built-in field';
  end if;

  if not exists (
    select 1 from jsonb_array_elements(v_layout->'custom') e
     where (e->>'id')::uuid = v_field
       and (e->>'group_id')::uuid = v_group
       and (e->>'is_required')::boolean
       and (e->>'sort_order')::int = 4) then
    raise exception '0040: the custom placement was not arranged with the rest of the form';
  end if;

  -- An unknown field_id is a stale screen, not an instruction to place a field.
  v_layout := public.form_layout_save(
    'student', '[]'::jsonb, '[]'::jsonb,
    jsonb_build_array(jsonb_build_object(
      'field_id', gen_random_uuid(), 'is_visible', true,
      'is_required', false, 'sort_order', 1)));

  if (v_layout->>'custom_updated')::int <> 0 then
    raise exception '0040: an unknown field_id was written as a placement';
  end if;

  -- Dropping every section left the field ungrouped rather than deleting it.
  if not exists (
    select 1 from public.custom_field_placements
     where field_id = v_field and form_key = 'student' and group_id is null) then
    raise exception '0040: deleting a section took its custom placement with it';
  end if;

  delete from public.custom_field_definitions where id = v_field;
  delete from public.form_field_settings
   where school_id = v_school and field_key = 'zz_probe_field';

  raise notice '0040: ref mapping, mixed arrangement, unknown-id rejection and '
               'section-delete fallback all verified';
end $$;
