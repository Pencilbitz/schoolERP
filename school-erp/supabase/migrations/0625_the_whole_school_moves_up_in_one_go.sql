-- =============================================================================
-- 0625 — THE WHOLE SCHOOL MOVES UP IN ONE GO, AND KEEPS ITS SECTIONS.
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- Promotion was one class at a time, and every promoted child arrived in the
-- new year with no section (0118: "section is re-assigned in the new year").
-- At year end that is fifteen separate promotions, followed by a section
-- re-entry for every child in the school, for an answer that is nearly always
-- "the same letter as last year".
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- `promote_school(from, to, plan, kind, reason)`. The plan is one entry per
-- class:
--
--     { "from_class": "Class 3",
--       "to_class":   "Class 4",
--       "sections":   { "a": "A", "b": "B", "c": "A", "": null } }
--
-- `sections` maps a source section (trimmed, lower-cased; "" = no section) to
-- a section of the TARGET class, or to null for "assign later". The screen
-- fills it with the same letter where the target class has one, and asks the
-- school where the rest go — Class 3 had A, B and C, Class 4 next year has only
-- A and B, so C's children need a home and the school says which.
--
-- ── Why it calls promote_students rather than copying it ───────────────────
-- What a child carries forward (fee category by lineage, house, photo, login,
-- the run record undo walks back along) lives in `promote_students`, and has
-- changed twice already (0118, 0405). Calling it once per class means a third
-- change lands here too without anyone remembering this function exists. The
-- section is then set on the rows it just created; `trg_students_scope_ids`
-- (0022) resolves `section_id` from that text in the same statement.
--
-- Each class is its own promotion run, exactly as if it had been promoted from
-- the class-by-class screen, so Recent activity and Undo read the same either
-- way. The whole plan is ONE transaction: a target class or section that does
-- not exist fails the lot, rather than leaving half a school in each year.
--
-- Students are chosen here, not sent by the screen: everyone active and not
-- yet promoted in that class of that year. A school of three thousand does not
-- fit through the 500-id cap on `promoteStudents`, and should not have to.
-- =============================================================================

create or replace function public.promote_school(
  p_from_session_id uuid,
  p_to_session_id   uuid,
  p_plan            jsonb,
  p_kind            text default 'permanent',
  p_reason          text default null
)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_school_id   uuid := public.current_school_id();
  v_item        jsonb;
  v_from_class  text;
  v_to_class    text;
  v_map         jsonb;
  v_to_class_id uuid;
  v_bad         text;
  v_seen        text[] := '{}';
  v_ids         uuid[];
  v_n           int;
  v_total       int   := 0;
  v_out         jsonb := '[]'::jsonb;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('promotion', true) then
    raise exception 'Not permitted to promote students';
  end if;
  if p_plan is null or jsonb_typeof(p_plan) <> 'array' or jsonb_array_length(p_plan) = 0 then
    raise exception 'Pick at least one class to promote';
  end if;
  if p_from_session_id is not distinct from p_to_session_id then
    raise exception 'Pick a different academic year to promote into';
  end if;
  if not exists (select 1 from public.academic_sessions
                  where id = p_from_session_id and school_id = v_school_id)
     or not exists (select 1 from public.academic_sessions
                     where id = p_to_session_id and school_id = v_school_id) then
    raise exception 'Both academic years must belong to this school';
  end if;

  for v_item in select value from jsonb_array_elements(p_plan) loop
    v_from_class := nullif(btrim(coalesce(v_item->>'from_class', '')), '');
    v_to_class   := nullif(btrim(coalesce(v_item->>'to_class', '')), '');
    v_map        := coalesce(v_item->'sections', '{}'::jsonb);

    if v_from_class is null or v_to_class is null then
      raise exception 'Every class in the plan needs a class to move into';
    end if;
    if jsonb_typeof(v_map) <> 'object' then
      raise exception 'The section plan for % is not readable', v_from_class;
    end if;

    -- A class listed twice would be promoted by the first entry and found
    -- empty by the second, which reads as success and hides the mistake.
    if lower(v_from_class) = any (v_seen) then
      raise exception '% appears twice in the plan', v_from_class;
    end if;
    v_seen := v_seen || lower(v_from_class);

    -- The class has to exist in the new year. Matched the way 0022's trigger
    -- matches it, so whatever passes here also resolves to a class_id there;
    -- and the class's own spelling is what gets written onto the new rows.
    select c.id, c.name into v_to_class_id, v_to_class
      from public.classes c
     where c.school_id = v_school_id
       and c.academic_session_id = p_to_session_id
       and lower(btrim(c.name)) = lower(v_to_class)
     limit 1;

    if v_to_class_id is null then
      raise exception '% is not set up in the year being promoted into',
        btrim(v_item->>'to_class');
    end if;

    -- And so does every section the plan names in it.
    select t.value into v_bad
      from jsonb_each_text(v_map) t
     where nullif(btrim(coalesce(t.value, '')), '') is not null
       and not exists (
         select 1 from public.sections sec
          where sec.class_id = v_to_class_id
            and lower(btrim(sec.name)) = lower(btrim(t.value)))
     limit 1;

    if v_bad is not null then
      raise exception 'Section % does not exist in % next year', v_bad, v_to_class;
    end if;

    select coalesce(array_agg(s.id order by s.id), '{}') into v_ids
      from public.students s
     where s.school_id = v_school_id
       and s.academic_session_id = p_from_session_id
       and lower(btrim(s.class_name)) = lower(v_from_class)
       and s.status = 'active'
       and not s.promoted;

    continue when cardinality(v_ids) = 0;

    v_n := public.promote_students(v_ids, p_to_session_id, v_to_class, p_kind, p_reason);

    /*
     * Seat each new row. The plan's answer when it has one; otherwise the same
     * letter if the target class has it — a child who joined the class after
     * the screen was opened is not in the plan, and "same letter, else assign
     * later" is what the screen would have proposed for them. The section's
     * own spelling is written, not the plan's, so the text and the id agree.
     */
    update public.students n
       set section = (
             select sec.name
               from public.sections sec
              where sec.class_id = v_to_class_id
                and lower(btrim(sec.name)) = lower(btrim(
                      case
                        when v_map ? lower(btrim(coalesce(src.section, '')))
                          then v_map->>lower(btrim(coalesce(src.section, '')))
                        else src.section
                      end))
              order by sec.sort_order, sec.name
              limit 1)
      from public.students src
     where n.promoted_from_id = src.id
       and src.id = any (v_ids)
       and n.school_id = v_school_id
       and n.academic_session_id = p_to_session_id;

    v_total := v_total + v_n;
    v_out := v_out || jsonb_build_object(
      'from_class', v_from_class,
      'to_class', v_to_class,
      'promoted', v_n,
      'student_ids', to_jsonb(v_ids));
  end loop;

  return jsonb_build_object('promoted', v_total, 'classes', v_out);
end $$;

comment on function public.promote_school(uuid, uuid, jsonb, text, text) is
  'Promotes every waiting student of the listed classes in one transaction, one '
  'promotion run per class via promote_students, and seats each child in the '
  'target section the plan names (0625). Returns {promoted, classes:[{from_class, '
  'to_class, promoted, student_ids}]}; student_ids are the SOURCE-year rows.';

-- 0543: a new function in `public` is executable by anon the instant it exists.
revoke all on function public.promote_school(uuid, uuid, jsonb, text, text) from public, anon;
grant execute on function public.promote_school(uuid, uuid, jsonb, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Verification.
--
-- Not a round trip. A probe would have to create sections, which opens a chat
-- group for each (0121), and students, which draw admission numbers from the
-- school's live register (0505) — side effects on real data for the sake of a
-- check. What CAN be checked without touching a school is checked: that the
-- function arrived as a definer, and that the revoke above took (0543 is the
-- record of revokes that did not).
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_proc
     where oid = 'public.promote_school(uuid, uuid, jsonb, text, text)'::regprocedure
       and prosecdef
  ) then
    raise exception '0625: promote_school is missing or is not security definer';
  end if;

  if has_function_privilege('anon',
       'public.promote_school(uuid, uuid, jsonb, text, text)', 'execute') then
    raise exception '0625: anon can still execute promote_school';
  end if;

  if not has_function_privilege('authenticated',
       'public.promote_school(uuid, uuid, jsonb, text, text)', 'execute') then
    raise exception '0625: authenticated cannot execute promote_school';
  end if;

  raise notice '0625: promote_school is in place, definer, and closed to anon';
end $$;

notify pgrst, 'reload schema';
