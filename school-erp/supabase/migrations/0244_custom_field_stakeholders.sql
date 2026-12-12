-- =============================================================================
-- 0244 — one question can be about more than one person.
--
-- 0034 gave a custom field a `stakeholder`: student, guardian or staff. One
-- value, because the question it answered was "whose information is this?" and
-- that reads like it has one answer.
--
-- It does not. The questions a school actually adds are routinely about two
-- people at once:
--
--     "Blood group"            — asked of the child AND of the parent
--     "Aadhaar number"         — the child has one, the guardian has one
--     "Emergency contact"      — a parent's number, kept on the child's record
--
-- Under one value a school had to define the same question twice, under two
-- keys, and nothing kept the two in step: renaming one left the other, and the
-- two answers landed in the record's bag under two names that no report could
-- add together. That is the exact failure 0034 was written to end for forms,
-- reappearing on the other axis.
--
-- So `stakeholder text` becomes `stakeholders text[]` — at least one, from the
-- same three values, and no other change to what a field is.
--
-- ── The form rule becomes a union ─────────────────────────────────────────
-- `custom_field_form_allowed()` said which forms one stakeholder may appear on.
-- With several, a field may go on a form that ANY of its stakeholders allows:
-- a field about the student and the staff member belongs on the admission forms
-- (where the student is recorded) and on the staff record (where the employee
-- is), and refusing either would make the multi-select decorative. The union is
-- computed by an overload that calls the single-value function once per
-- stakeholder, so the matrix itself is still stated exactly once, in 0039.
--
-- ── Why an array and not a join table ────────────────────────────────────
-- Nothing joins on this and nothing ever will. It is a two-or-three element
-- tag, read whole by the settings screen and by two guards, never filtered on
-- in a hot path — `stakeholders <@ array[...]` and `@> array['student']` cover
-- every use. A `custom_field_stakeholders` table would be a second write in
-- `custom_field_save()`, a second cascade, and a second thing to keep in step,
-- for a fact that has no attributes of its own.
--
-- ── The column is replaced, not shadowed ─────────────────────────────────
-- Keeping `stakeholder` alongside as "the first one" would leave two spellings
-- of the same fact and a silent trap: `.eq('stakeholder', 'student')` would
-- quietly miss a field that is about the student second. Every function that
-- reads the column is redefined here, in this transaction, and then the column
-- goes. The eight functions were found with
-- `pg_get_functiondef(oid) ilike '%stakeholder%'` and all eight are below.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The column
-- -----------------------------------------------------------------------------
alter table public.custom_field_definitions
  add column if not exists stakeholders text[];

update public.custom_field_definitions
   set stakeholders = array[stakeholder]
 where stakeholders is null;

alter table public.custom_field_definitions
  alter column stakeholders set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'custom_field_definitions_stakeholders_check'
  ) then
    alter table public.custom_field_definitions
      add constraint custom_field_definitions_stakeholders_check
      check (cardinality(stakeholders) between 1 and 3
             and stakeholders <@ array['student', 'guardian', 'staff']::text[]);
  end if;
end $$;

comment on column public.custom_field_definitions.stakeholders is
  'Whose information this field holds — one or more of student, guardian, '
  'staff. Decides which forms may carry it: any form allowed for any of them, '
  'see public.custom_field_form_allowed(text[], text).';


-- -----------------------------------------------------------------------------
-- 2. The form rule, over a set
--
-- The triggers are dropped first: `trg_cfd_stakeholder` fires `update of
-- stakeholder`, so it depends on the column that goes at the end of this file.
-- -----------------------------------------------------------------------------
drop trigger if exists trg_cfd_stakeholder on public.custom_field_definitions;
drop trigger if exists trg_cfp_guard       on public.custom_field_placements;

create or replace function public.custom_field_form_allowed(
  p_stakeholders text[],
  p_form_key     text
) returns boolean
language sql immutable set search_path = '' as $$
  select exists (
    select 1
      from unnest(coalesce(p_stakeholders, '{}'::text[])) s
     where public.custom_field_form_allowed(s, p_form_key)
  )
$$;

comment on function public.custom_field_form_allowed(text[], text) is
  'True when ANY of the field''s stakeholders may be asked on that form. The '
  'per-stakeholder matrix itself lives in the single-value overload.';

create or replace function public.guard_custom_field_placement()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_stakeholders text[];
begin
  select d.stakeholders into v_stakeholders
    from public.custom_field_definitions d
   where d.id = new.field_id;

  if not public.custom_field_form_allowed(v_stakeholders, new.form_key) then
    raise exception
      'A % field cannot be placed on the % form — there is nowhere to store the value.',
      array_to_string(v_stakeholders, ' / '), new.form_key;
  end if;
  return new;
end $$;

-- The same rule from the other side: narrowing a field's stakeholders must not
-- strand a placement that was legal under the wider set.
create or replace function public.guard_custom_field_stakeholder()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_bad text;
begin
  if new.stakeholders is not distinct from old.stakeholders then
    return new;
  end if;

  select string_agg(p.form_key, ', ' order by p.form_key) into v_bad
    from public.custom_field_placements p
   where p.field_id = new.id
     and not public.custom_field_form_allowed(new.stakeholders, p.form_key);

  if v_bad is not null then
    raise exception
      'This field is on the % form, which a % field cannot use. Remove that form first.',
      v_bad, array_to_string(new.stakeholders, ' / ');
  end if;
  return new;
end $$;

create trigger trg_cfp_guard
  before insert or update of field_id, form_key on public.custom_field_placements
  for each row execute function public.guard_custom_field_placement();

create trigger trg_cfd_stakeholder
  before update of stakeholders on public.custom_field_definitions
  for each row execute function public.guard_custom_field_stakeholder();


-- -----------------------------------------------------------------------------
-- 3. The writer
--
-- Same transaction guarantee as 0039; only the stakeholder argument changes.
-- The old signature is dropped rather than left beside the new one: PostgREST
-- picks an overload by the argument names it is sent, and a stale
-- `p_stakeholder` still resolving would let an old client write a single
-- stakeholder into a column that no longer has one.
--
-- The set is normalised on the way in — deduplicated and put in the order the
-- product speaks them (student, guardian, staff) — so two schools that ticked
-- the same two boxes in a different order do not store two different arrays.
-- -----------------------------------------------------------------------------
drop function if exists public.custom_field_save(
  uuid, text, text, text, jsonb, text, text, boolean, jsonb);

create or replace function public.custom_field_save(
  p_id           uuid,
  p_field_key    text,
  p_label        text,
  p_field_type   text,
  p_options      jsonb,
  p_help_text    text,
  p_stakeholders text[],
  p_is_active    boolean,
  p_placements   jsonb
) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_id     uuid := p_id;
  v_forms  text[];
  v_who    text[];
begin
  if v_school is null then
    raise exception 'No school in context.';
  end if;

  select array_agg(s order by case s when 'student' then 1
                                     when 'guardian' then 2
                                     else 3 end)
    into v_who
    from (select distinct unnest(coalesce(p_stakeholders, '{}'::text[])) as s) u;

  if v_who is null or cardinality(v_who) = 0 then
    raise exception
      'Say who this field is about. A field about nobody has no record to sit on.';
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
      (school_id, field_key, label, field_type, options, help_text, stakeholders, is_active)
    values
      (v_school, p_field_key, p_label, p_field_type,
       coalesce(p_options, '[]'::jsonb), nullif(btrim(coalesce(p_help_text, '')), ''),
       v_who, coalesce(p_is_active, true))
    returning id into v_id;
  else
    update public.custom_field_definitions
       set field_key    = p_field_key,
           label        = p_label,
           field_type   = p_field_type,
           options      = coalesce(p_options, '[]'::jsonb),
           help_text    = nullif(btrim(coalesce(p_help_text, '')), ''),
           stakeholders = v_who,
           is_active    = coalesce(p_is_active, true)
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


-- -----------------------------------------------------------------------------
-- 4. The readers
--
-- Both return the set now, so they are dropped and recreated: a returns-table
-- column cannot change type in place.
-- -----------------------------------------------------------------------------
drop function if exists public.custom_fields_for_form(text[]);

create or replace function public.custom_fields_for_form(p_form_keys text[])
returns table (
  id           uuid,
  field_key    text,
  label        text,
  field_type   text,
  options      jsonb,
  help_text    text,
  stakeholders text[],
  is_required  boolean,
  sort_order   int
)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.field_key, d.label, d.field_type, d.options, d.help_text, d.stakeholders,
         bool_or(p.is_required) as is_required,
         min(p.sort_order)      as sort_order
    from public.custom_field_definitions d
    join public.custom_field_placements p on p.field_id = d.id
   where d.is_active
     and p.form_key = any (coalesce(p_form_keys, '{}'::text[]))
   group by d.id, d.field_key, d.label, d.field_type, d.options, d.help_text, d.stakeholders
   order by min(p.sort_order), d.label
$$;

comment on function public.custom_fields_for_form(text[]) is
  'Active custom fields placed on any of the given forms, with the strictest '
  'requirement and earliest position across those forms.';

drop function if exists public.custom_field_catalog();

create or replace function public.custom_field_catalog()
returns table (
  id           uuid,
  field_key    text,
  label        text,
  field_type   text,
  options      jsonb,
  help_text    text,
  stakeholders text[],
  is_active    boolean,
  created_at   timestamptz,
  placements   jsonb
)
language sql stable security invoker set search_path = '' as $$
  select d.id, d.field_key, d.label, d.field_type, d.options, d.help_text,
         d.stakeholders, d.is_active, d.created_at,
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
   order by array_to_string(d.stakeholders, ','), d.label
$$;


-- -----------------------------------------------------------------------------
-- 5. The two layout readers carry the set through unchanged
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
    'custom', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id',           c.id,
               'field_key',    c.field_key,
               'label',        c.label,
               'field_type',   c.field_type,
               'options',      c.options,
               'help_text',    c.help_text,
               'stakeholders', c.stakeholders,
               'is_required',  c.is_required,
               'is_visible',   c.is_visible,
               'sort_order',   c.sort_order,
               'group_id',     c.group_id)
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
   and (a.portal_closes_on is null or a.portal_closes_on >= current_date)
$$;


-- -----------------------------------------------------------------------------
-- 6. The old column goes
-- -----------------------------------------------------------------------------
alter table public.custom_field_definitions
  drop column if exists stakeholder;

grant execute on function public.custom_field_form_allowed(text[], text)                to authenticated, anon;
grant execute on function public.custom_fields_for_form(text[])                         to authenticated;
grant execute on function public.custom_field_catalog()                                 to authenticated;
grant execute on function public.custom_field_save(uuid, text, text, text, jsonb, text, text[], boolean, jsonb)
  to authenticated;
grant execute on function public.form_layout(text[])                                    to authenticated;
grant execute on function public.portal_form_layout(uuid)                               to authenticated, anon;


-- =============================================================================
-- Self-verification
--
-- The writer is `security invoker` and resolves the school from the session, so
-- this block exercises the table and its guards directly — the same rules the
-- RPC leans on — rather than calling a function that has no session to read.
-- =============================================================================
do $$
declare
  v_school uuid;
  v_field  uuid;
  v_who    text[];
  v_forms  text[];
begin
  insert into public.schools (name, code) values ('zz-probe-0244', 'zzp0244')
    returning id into v_school;

  -- A question about the child AND the parent, which 0034 could not express.
  insert into public.custom_field_definitions
    (school_id, field_key, label, field_type, stakeholders)
  values
    (v_school, 'zz_blood_group', 'Blood group', 'text', array['student', 'guardian'])
  returning id into v_field;

  -- It may go on every form either stakeholder allows.
  insert into public.custom_field_placements (school_id, field_id, form_key)
  values (v_school, v_field, 'enquiry'), (v_school, v_field, 'student');

  select array_agg(form_key order by form_key) into v_forms
    from public.custom_field_placements where field_id = v_field;
  if v_forms <> array['enquiry', 'student'] then
    raise exception '0244: a student+guardian field kept % rather than both forms', v_forms;
  end if;

  -- And nowhere neither of them allows.
  begin
    insert into public.custom_field_placements (school_id, field_id, form_key)
    values (v_school, v_field, 'staff');
    raise exception '0244: a student+guardian field was accepted on the staff form';
  exception when others then
    if sqlerrm like '0244:%' then raise; end if;
  end;

  -- Adding staff to the set opens the staff form without closing the others.
  update public.custom_field_definitions
     set stakeholders = array['student', 'guardian', 'staff'] where id = v_field;
  insert into public.custom_field_placements (school_id, field_id, form_key)
  values (v_school, v_field, 'staff');

  -- Narrowing back is refused while the placement it justified is still there.
  begin
    update public.custom_field_definitions
       set stakeholders = array['student'] where id = v_field;
    raise exception '0244: narrowing to student stranded a staff placement';
  exception when others then
    if sqlerrm like '0244:%' then raise; end if;
  end;

  -- The catalog hands the whole set back.
  select stakeholders into v_who
    from public.custom_field_definitions where id = v_field;
  if not (v_who @> array['student', 'guardian', 'staff']) then
    raise exception '0244: the definition lost a stakeholder, holding only %', v_who;
  end if;

  -- An empty set is not a field about nobody, it is a mistake.
  begin
    insert into public.custom_field_definitions
      (school_id, field_key, label, field_type, stakeholders)
    values (v_school, 'zz_nobody', 'Nobody', 'text', '{}'::text[]);
    raise exception '0244: a field about nobody was accepted';
  exception when others then
    if sqlerrm like '0244:%' then raise; end if;
  end;

  perform public.purge_school(v_school);
end $$;
