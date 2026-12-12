-- =============================================================================
-- 0328 — THE ASSESSMENT'S PLACE IN ITS TERM.
--
-- `exams.sort_order` has existed since 0104 and is what /exams, the term
-- aggregate and every picker order exams by within a term. Nothing has ever
-- ASKED for it: the plain New Exam dialog does not offer it and the wizard did
-- not either, so every exam a school has ever built carries nought and the
-- lists fall back to the date, then the name — which puts "Unit Test 2" before
-- "Unit Test 1" whenever the two were keyed with no dates.
--
-- A school describing a term says "this is the first one, this is the second".
-- 0328 lets them say it while they are building it, which is the only moment
-- they are thinking about the order at all.
--
-- Nothing but the wizard's build function changes. The column, its index and
-- every reader of it are already there.
-- =============================================================================

create or replace function public.exam_build_from_wizard(p_payload jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  v_school     uuid := (select public.current_school_id());
  v_session    uuid;
  v_exam       uuid;
  v_class      jsonb;
  v_subject    jsonb;
  v_column     jsonb;
  v_map        uuid;
  v_class_id   uuid;
  v_serial     int;
  v_order      int;
  v_maps       int := 0;
begin
  if v_school is null then
    raise exception 'You are not attached to a school'
      using hint = 'Sign out and back in, then try again.';
  end if;

  v_session := (p_payload -> 'basics' ->> 'academic_session_id')::uuid;
  if v_session is null then
    raise exception 'An exam belongs to an academic session'
      using hint = 'Create or select an academic year first.';
  end if;

  ---------------------------------------------------------------------------
  -- The exam. `term_id` is left null when the wizard did not ask for one, so
  -- 0104's `exams_fill_term` trigger picks the session default — the same
  -- answer the plain New Exam dialog gets.
  --
  -- `sort_order` is 0328's addition. Absent means nought, which is what every
  -- exam built before this migration carries, so an old payload and a new one
  -- with the box left blank land on exactly the same row.
  ---------------------------------------------------------------------------
  insert into public.exams (
    school_id, academic_session_id, name, code, starts_on, ends_on,
    weightage, term_id, assessment_type, sort_order, status, created_by
  )
  values (
    v_school,
    v_session,
    btrim(p_payload -> 'basics' ->> 'name'),
    nullif(btrim(coalesce(p_payload -> 'basics' ->> 'code', '')), ''),
    (nullif(p_payload -> 'basics' ->> 'starts_on', ''))::date,
    (nullif(p_payload -> 'basics' ->> 'ends_on', ''))::date,
    coalesce((p_payload -> 'basics' ->> 'weightage')::numeric, 100),
    (nullif(p_payload -> 'basics' ->> 'term_id', ''))::uuid,
    nullif(p_payload -> 'basics' ->> 'assessment_type', ''),
    coalesce((nullif(p_payload -> 'basics' ->> 'sort_order', ''))::int, 0),
    case when coalesce((p_payload ->> 'open_for_marks')::boolean, false)
         then 'open' else 'draft' end,
    (select auth.uid())
  )
  returning id into v_exam;

  ---------------------------------------------------------------------------
  -- Subjects, per class.
  --
  -- `sort_order` is counted across the WHOLE exam rather than restarted per
  -- class, because that is the order the setup screen and the report card read
  -- it back in and a per-class restart interleaves two classes' subjects.
  ---------------------------------------------------------------------------
  v_order := 0;

  for v_class in select * from jsonb_array_elements(p_payload -> 'classes') loop
    v_class_id := (v_class ->> 'class_id')::uuid;

    for v_subject in select * from jsonb_array_elements(v_class -> 'subjects') loop
      /**
       * The allocation must belong to the class the wizard says it does. The
       * unique index on (exam_id, class_subject_id) stops a duplicate, but
       * nothing else stops a payload naming class 5's allocation under class 6
       * — and `class_id` is filled by trigger FROM the allocation (0126), so
       * the row would land silently under the right class and the wrong
       * heading. Checked here, where the sentence can name the class.
       */
      if not exists (
        select 1 from public.class_subjects cs
         where cs.id = (v_subject ->> 'class_subject_id')::uuid
           and cs.class_id = v_class_id
      ) then
        raise exception 'One of those subjects is not taught by the class it was listed under'
          using hint = 'Reload the wizard — the class''s subject list has changed since you started.';
      end if;

      insert into public.exam_subject_maps (
        school_id, exam_id, class_subject_id, counts_to_total,
        entry_mode, grade_scale_id, pass_marks, calc_method, sort_order
      )
      values (
        v_school,
        v_exam,
        (v_subject ->> 'class_subject_id')::uuid,
        coalesce((v_subject ->> 'counts_to_total')::boolean, true),
        coalesce(v_subject ->> 'entry_mode', 'marks'),
        (nullif(v_subject ->> 'grade_scale_id', ''))::uuid,
        (nullif(v_subject ->> 'pass_marks', ''))::numeric,
        'sum',
        v_order
      )
      returning id into v_map;

      v_order := v_order + 1;
      v_maps  := v_maps + 1;

      -----------------------------------------------------------------------
      -- The columns. One column is the "Total only" case — the wizard's two
      -- words are one shape underneath, so nothing downstream needs a branch.
      -----------------------------------------------------------------------
      v_serial := 1;

      for v_column in select * from jsonb_array_elements(v_subject -> 'columns') loop
        insert into public.exam_activities (
          school_id, subject_map_id, name, serial_no, max_marks,
          min_pass_marks, converts_to, entry_mode, grade_scale_id, calc_included
        )
        values (
          v_school,
          v_map,
          btrim(v_column ->> 'name'),
          v_serial,
          (v_column ->> 'max_marks')::numeric,
          (nullif(v_column ->> 'min_pass_marks', ''))::numeric,
          (nullif(v_column ->> 'converts_to', ''))::numeric,
          coalesce(v_column ->> 'entry_mode', 'marks'),
          (nullif(v_column ->> 'grade_scale_id', ''))::uuid,
          coalesce((v_column ->> 'calc_included')::boolean, true)
        );

        v_serial := v_serial + 1;
      end loop;
    end loop;
  end loop;

  if v_maps = 0 then
    raise exception 'That assessment has no subjects in it'
      using hint = 'Go back a step and pick at least one subject for one class.';
  end if;

  return v_exam;
end $$;

comment on function public.exam_build_from_wizard(jsonb) is
  'Creates an exam, its subject maps and their activities in ONE transaction, '
  'so the wizard can never leave half an assessment behind. Invoker, not '
  'definer: the school comes from current_school_id() and every write is '
  'filtered by the same tenant policies a hand-written insert meets. 0328 '
  'carries basics.sort_order — the assessment''s place within its term.';

grant execute on function public.exam_build_from_wizard(jsonb) to authenticated;

-- =============================================================================
-- Self-verification.
--
-- The migration role has no `current_school_id()`, so the function cannot be
-- called as a school here — 0321 established that and the school guard is
-- re-checked below to prove the rewrite kept it. What 0328 actually changes is
-- one column on one insert, so the rest asserts that `exams.sort_order` accepts
-- and returns what the payload would put in it, on a row written by hand.
-- =============================================================================

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_exam    uuid;
  v_order   int;
begin
  begin
    perform public.exam_build_from_wizard('{"basics":{"name":"x"}}'::jsonb);
    raise exception '0328: the wizard built an exam with no school';
  exception
    when others then
      if position('not attached to a school' in sqlerrm) = 0 then
        raise exception '0328: expected the school guard, got: %', sqlerrm;
      end if;
  end;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0328: no school to verify against — function created, order unverified';
    return;
  end if;

  select id into v_session
    from public.academic_sessions where school_id = v_school
   order by start_date desc limit 1;
  if v_session is null then
    raise notice '0328: no academic session — function created, order unverified';
    return;
  end if;

  insert into public.exams (school_id, academic_session_id, name, status, sort_order)
  values (v_school, v_session, '0328 verification exam', 'draft', 3)
  returning id into v_exam;

  select sort_order into v_order from public.exams where id = v_exam;
  if v_order <> 3 then
    raise exception '0328: the sequence number did not store, got %', v_order;
  end if;

  delete from public.exams where id = v_exam;

  raise notice '0328: verified — school guard still fires, sequence number stores';
end $$;

notify pgrst, 'reload schema';
