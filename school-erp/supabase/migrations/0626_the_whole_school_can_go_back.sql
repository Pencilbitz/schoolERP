-- =============================================================================
-- 0626 — THE WHOLE SCHOOL CAN GO BACK, IN ONE GO.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- 0625 moves a whole school up in one go. Undo was still one ticked list at a
-- time (0103's `revert_promotions`), capped at 500 ids a call, and a school
-- that promoted into the wrong year — or a day too early — had to send fifteen
-- classes back by hand.
--
-- ── What this adds ─────────────────────────────────────────────────────────
--   * `preview_school_revert(year)` — everyone promoted INTO that year, grouped
--     by the class and section they are in now and the class and section they
--     came from, with how many can go back and who cannot (and why). What the
--     popup draws before anything is deleted.
--   * `revert_school(year, classes)` — sends the listed classes back.
--   * `promotion_revert_holders(ids)` — the "who is held, and by what" scan
--     both of them share.
--
-- ── The rule is 0103's, unchanged ──────────────────────────────────────────
-- An undo deletes the new-year row and reopens the old one. A child who has
-- picked up ANY record in the new year — attendance, a receipt, marks, a
-- further promotion — is refused and reported, never cascaded away. Which
-- tables count is read from the catalogue, exactly as 0103 reads it, so a table
-- added later protects itself here too.
--
-- ── Why the scan is done once, not once per class ──────────────────────────
-- Calling `revert_promotions` per class would repeat its catalogue scan — one
-- query per table that references `students` — fifteen times over, inside one
-- statement that the API's statement timeout is measuring. So the scan runs
-- once over every id, and the delete then runs per class. Each (now-class,
-- back-to-class) pair still writes its own 'revert' run, as 0103 does, so
-- Recent activity reads "Undone: Grade 2 → Grade 1" for each, not one line for
-- the school.
--
-- The children go back to their OLD row, which still carries their old class
-- and section — so a child whose section C was folded into A by 0625 goes back
-- to C. Nothing here has to remember the mapping.
-- =============================================================================

create or replace function public.promotion_revert_holders(p_ids uuid[])
returns table (student_id uuid, held_by text)
language plpgsql stable security definer set search_path = public as $$
declare
  r record;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return;
  end if;

  -- 0103's query, verbatim: every single-column foreign key onto `students`.
  -- The self-reference is included on purpose — a child already promoted on
  -- into a third year must not have the middle year pulled out from under them.
  for r in
    select c.conrelid::regclass::text as tbl, a.attname as col
      from pg_constraint c
      join pg_attribute a
        on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'f'
       and c.confrelid = 'public.students'::regclass
       and cardinality(c.conkey) = 1
  loop
    return query execute format(
      'select distinct t.%I::uuid, %L::text from %s t where t.%I = any ($1)',
      r.col, r.tbl, r.tbl, r.col)
    using p_ids;
  end loop;
end $$;

comment on function public.promotion_revert_holders(uuid[]) is
  'Which of these students are referenced by a row elsewhere, and from which '
  'table (0626). Internal: called only by preview_school_revert and '
  'revert_school, which check tenant and permission first.';

-- Takes ids without checking whose they are, so it is reachable only from the
-- definer functions below — never straight through the API.
revoke all on function public.promotion_revert_holders(uuid[]) from public, anon, authenticated;

-- -----------------------------------------------------------------------------
create or replace function public.preview_school_revert(p_session_id uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_ids       uuid[];
  v_result    jsonb;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion') then
    raise exception 'Not permitted to view promotions';
  end if;
  if not exists (select 1 from public.academic_sessions
                  where id = p_session_id and school_id = v_school_id) then
    raise exception 'That academic year does not belong to this school';
  end if;

  select coalesce(array_agg(n.id), '{}') into v_ids
    from public.students n
   where n.school_id = v_school_id
     and n.academic_session_id = p_session_id
     and n.promoted_from_id is not null;

  with holders as (
    select h.student_id, array_agg(distinct h.held_by order by h.held_by) as held_by
      from public.promotion_revert_holders(v_ids) h
     group by h.student_id
  ),
  moved as (
    select n.id,
           btrim(concat_ws(' ', n.first_name, n.last_name)) as name,
           n.admission_no,
           n.class_name,
           n.section,
           o.academic_session_id as from_session_id,
           o.class_name          as from_class,
           o.section             as from_section,
           hd.held_by
      from public.students n
      join public.students o on o.id = n.promoted_from_id
      left join holders hd on hd.student_id = n.id
     where n.id = any (v_ids)
  )
  select jsonb_build_object(
    'groups', coalesce((
      select jsonb_agg(g order by g.class_name, g.section nulls last, g.from_class,
                                  g.from_section nulls last)
        from (
          select r.class_name, r.section, r.from_session_id, r.from_class, r.from_section,
                 (count(*) filter (where r.held_by is null))::int     as ready,
                 (count(*) filter (where r.held_by is not null))::int as held
            from moved r
           group by r.class_name, r.section, r.from_session_id, r.from_class, r.from_section
        ) g), '[]'::jsonb),
    'held_total', (select count(*) from moved r where r.held_by is not null),
    -- Names for the popup, capped: a year a month old may hold everyone, and
    -- three thousand names is not something a popup should be asked to draw.
    -- The counts above are exact either way.
    'held', coalesce((
      select jsonb_agg(h order by h.class_name, h.name)
        from (
          select r.id, r.name, r.admission_no, r.class_name, to_jsonb(r.held_by) as held_by
            from moved r
           where r.held_by is not null
           order by r.class_name, r.name
           limit 500
        ) h), '[]'::jsonb)
  ) into v_result;

  return v_result;
end $$;

comment on function public.preview_school_revert(uuid) is
  'Everyone promoted into this year, grouped by where they are now and where '
  'they would go back to, with who cannot be sent back and why (0626).';

revoke all on function public.preview_school_revert(uuid) from public, anon;
grant execute on function public.preview_school_revert(uuid) to authenticated;

-- -----------------------------------------------------------------------------
create or replace function public.revert_school(p_session_id uuid, p_classes text[])
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_ids       uuid[];
  v_held      uuid[];
  v_held_by   text[];
  v_total     int   := 0;
  v_out       jsonb := '[]'::jsonb;
  r           record;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to undo a promotion';
  end if;
  if p_classes is null or cardinality(p_classes) = 0 then
    raise exception 'Tick at least one class to undo';
  end if;
  if not exists (select 1 from public.academic_sessions
                  where id = p_session_id and school_id = v_school_id) then
    raise exception 'That academic year does not belong to this school';
  end if;

  -- Everyone promoted into these classes of this year. Matched the way 0022
  -- and 0625 match class names: trimmed, case-folded.
  select coalesce(array_agg(n.id), '{}') into v_ids
    from public.students n
   where n.school_id = v_school_id
     and n.academic_session_id = p_session_id
     and n.promoted_from_id is not null
     and lower(btrim(n.class_name)) in (select lower(btrim(c)) from unnest(p_classes) as c);

  if cardinality(v_ids) = 0 then
    return jsonb_build_object('reverted', 0, 'blocked', 0, 'blocked_by', '[]'::jsonb,
                              'not_promoted', 0, 'classes', '[]'::jsonb);
  end if;

  select coalesce(array_agg(distinct h.student_id), '{}'),
         coalesce(array_agg(distinct h.held_by), '{}')
    into v_held, v_held_by
    from public.promotion_revert_holders(v_ids) h;

  /*
   * One delete and one run record per (now-class, back-to-class) pair. The
   * loop's query is read under the snapshot it opened with, so the deletes
   * inside it do not disturb the rows still to come.
   */
  for r in
    select n.class_name             as now_class,
           o.class_name             as back_class,
           o.academic_session_id    as back_session,
           (array_agg(n.promotion_kind))[1] as kind,
           array_agg(n.id)          as ids
      from public.students n
      join public.students o on o.id = n.promoted_from_id
     where n.id = any (v_ids)
       and n.id <> all (v_held)
     group by n.class_name, o.class_name, o.academic_session_id
     order by o.class_name
  loop
    with removed as (
      delete from public.students
       where id = any (r.ids) and school_id = v_school_id
      returning promoted_from_id
    )
    update public.students s
       set promoted = false
      from removed x
     where s.id = x.promoted_from_id
       and s.school_id = v_school_id;

    insert into public.promotion_runs (
      school_id, from_session_id, to_session_id, from_class_name, to_class_name,
      student_count, performed_by, action, kind)
    values (v_school_id, p_session_id, r.back_session, r.now_class, r.back_class,
            cardinality(r.ids), auth.uid(), 'revert', coalesce(r.kind, 'permanent'));

    v_total := v_total + cardinality(r.ids);
    v_out := v_out || jsonb_build_object(
      'class_name', r.now_class, 'back_to', r.back_class, 'reverted', cardinality(r.ids));
  end loop;

  -- The same shape `revert_promotions` reports, so one sentence describes both.
  return jsonb_build_object(
    'reverted', v_total,
    'blocked', cardinality(v_held),
    'blocked_by', to_jsonb(v_held_by),
    'not_promoted', 0,
    'classes', v_out);
end $$;

comment on function public.revert_school(uuid, text[]) is
  'Undoes every promotion into the listed classes of this year in one '
  'transaction, one revert run per class pair, refusing children who hold '
  'records in the year exactly as revert_promotions does (0626).';

revoke all on function public.revert_school(uuid, text[]) from public, anon;
grant execute on function public.revert_school(uuid, text[]) to authenticated;

-- -----------------------------------------------------------------------------
-- Verification — the same reasoning as 0625: a round trip would have to create
-- and delete real students. What can be checked without a school is checked:
-- the functions arrived as definers, and the grants are what this file says.
-- -----------------------------------------------------------------------------
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.promotion_revert_holders(uuid[])',
    'public.preview_school_revert(uuid)',
    'public.revert_school(uuid, text[])'
  ] loop
    if not exists (select 1 from pg_proc where oid = v_fn::regprocedure and prosecdef) then
      raise exception '0626: % is missing or is not security definer', v_fn;
    end if;
    if has_function_privilege('anon', v_fn, 'execute') then
      raise exception '0626: anon can still execute %', v_fn;
    end if;
  end loop;

  if has_function_privilege('authenticated', 'public.promotion_revert_holders(uuid[])', 'execute') then
    raise exception '0626: promotion_revert_holders is callable through the API';
  end if;
  if not has_function_privilege('authenticated', 'public.preview_school_revert(uuid)', 'execute')
     or not has_function_privilege('authenticated', 'public.revert_school(uuid, text[])', 'execute') then
    raise exception '0626: authenticated cannot execute the school revert functions';
  end if;

  raise notice '0626: school revert is in place, definer, and closed where it should be';
end $$;

notify pgrst, 'reload schema';
