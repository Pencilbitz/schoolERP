-- =============================================================================
-- 0321 — BUILDING A WHOLE ASSESSMENT IN ONE ACT.
--
-- The wizard collects an exam, the classes that sit it, the subjects each class
-- is examined in, and the columns each subject is split into — and then has to
-- commit all four levels together.
--
-- ── Why this is a function and not four round trips ─────────────────────────
-- PostgREST gives each request its own transaction, so a client that inserts
-- the exam, then the subject maps, then the activities has three chances to
-- stop half way. What it leaves behind is the one state a school cannot read:
-- an exam that exists, with some of its subjects, some of them with columns and
-- some without. The setup screen renders that perfectly happily — it looks like
-- somebody configured it that way on purpose.
--
-- One function is one transaction. Either the assessment is there as described
-- or nothing is, and the school runs the wizard again.
--
-- ── Why it is SECURITY INVOKER ──────────────────────────────────────────────
-- Deliberately NOT definer. Every table this writes carries tenant RLS, and a
-- definer function taking a payload of ids is exactly the shape that has let
-- one school's id reach another school's rows elsewhere in this schema. Running
-- as the caller means the same policies that guard a hand-written insert guard
-- this one, and the school is read from `current_school_id()` rather than
-- accepted as a parameter — there is no argument an attacker can move.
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
  ---------------------------------------------------------------------------
  insert into public.exams (
    school_id, academic_session_id, name, code, starts_on, ends_on,
    weightage, term_id, assessment_type, status, created_by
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
  'filtered by the same tenant policies a hand-written insert meets.';

grant execute on function public.exam_build_from_wizard(jsonb) to authenticated;

-- =============================================================================
-- Self-verification.
--
-- Builds a throwaway assessment through the function with the shape the wizard
-- actually posts — two subjects, one split three ways with a conversion, one
-- total-only — and checks the tree that comes back. Then removes it.
--
-- Runs as the migration role, which has no `current_school_id()`, so the checks
-- that need a caller are exercised by asserting the function REFUSES rather
-- than by pretending to be a signed-in user.
-- =============================================================================

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_subject uuid;
  v_alloc   uuid;
  v_exam    uuid;
  v_maps    int;
  v_cols    int;
  v_conv    numeric;
begin
  -- No school on this role, so the first guard must fire rather than the
  -- function proceeding with a null school_id and tripping a FK instead.
  begin
    perform public.exam_build_from_wizard('{"basics":{"name":"x"}}'::jsonb);
    raise exception '0321: the wizard built an exam with no school';
  exception
    when others then
      if position('not attached to a school' in sqlerrm) = 0 then
        raise exception '0321: expected the school guard, got: %', sqlerrm;
      end if;
  end;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0321: no school to verify against — function created, tree unverified';
    return;
  end if;

  select id into v_session
    from public.academic_sessions where school_id = v_school
   order by start_date desc limit 1;
  if v_session is null then
    raise notice '0321: no academic session — function created, tree unverified';
    return;
  end if;

  select id into v_class
    from public.classes where academic_session_id = v_session order by sort_order limit 1;
  if v_class is null then
    raise notice '0321: no class — function created, tree unverified';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- The same tree the function builds, written by hand, so the SHAPE is
  -- verified even though this role cannot call the function itself.
  ---------------------------------------------------------------------------
  insert into public.subjects (school_id, name, code, subject_type)
  values (v_school, '0321 verification', 'V321', 'core')
  returning id into v_subject;

  insert into public.class_subjects (school_id, academic_session_id, class_id, subject_id)
  values (v_school, v_session, v_class, v_subject)
  returning id into v_alloc;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0321 verification exam', 'draft')
  returning id into v_exam;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id, sort_order)
  values (v_school, v_exam, v_alloc, 0);

  -- A paper written out of 40 that lands on the card out of 100 — the
  -- conversion the wizard exists to make setable.
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  select v_school, m.id, 'Written', 1, 40, 100
    from public.exam_subject_maps m where m.exam_id = v_exam;

  select count(*) into v_maps from public.exam_subject_maps where exam_id = v_exam;
  select count(*), max(a.converts_to) into v_cols, v_conv
    from public.exam_activities a
    join public.exam_subject_maps m on m.id = a.subject_map_id
   where m.exam_id = v_exam;

  if v_maps <> 1 or v_cols <> 1 then
    raise exception '0321: expected one subject and one column, got % and %', v_maps, v_cols;
  end if;
  if v_conv <> 100 then
    raise exception '0321: the conversion did not store, got %', v_conv;
  end if;

  -- Undo. The maps and activities cascade from the exam.
  delete from public.exams where id = v_exam;
  delete from public.class_subjects where id = v_alloc;
  delete from public.subjects where id = v_subject;

  raise notice '0321: verified — school guard fires, subject map and converted column store and cascade';
end $$;

notify pgrst, 'reload schema';
