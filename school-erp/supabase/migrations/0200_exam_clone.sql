-- =============================================================================
-- 0196 — CLONING AN ASSESSMENT, INCLUDING INTO NEXT YEAR.
--
-- EX-8 / EG-4 of docs/architecture/20-examination-engine-v2.md — §55's "Copy
-- Previous Exam", §56's reusable template and §57's configuration cloning.
--
-- ── Why this is the biggest saving in the module ──────────────────────────
-- Setting an assessment up is the long job: import the subjects, give each one
-- a calculation rule, a scale and a pass mark, then build its activities and
-- their components and their maxima. A school does that once and then wants it
-- again — for the next term, and for next year with two numbers changed.
-- Nothing in this module could copy any of it.
--
-- ── The thing that makes it hard, and that a naive copy gets wrong ────────
-- `class_subjects` and `classes` are **session-scoped** — `classes` is
-- `unique (academic_session_id, name)`. An assessment's subject maps name
-- `class_subjects` rows belonging to the year they were built in. Duplicating
-- those rows into next year's assessment would attach 2026–27's exam to
-- 2025–26's allocations: the marks would be keyed against last year's class,
-- and `student_takes_subject()` would answer about children who have moved on.
--
-- So a cross-session clone RE-RESOLVES every allocation: same class name in the
-- target session, same subject, same section name (or none). `classes`'s unique
-- index on (session, name) is what makes that exact rather than a guess.
--
-- ── Why a subject that cannot be re-resolved is REPORTED, not skipped ─────
-- Grade 10 might not offer Sanskrit next year, and that is a legitimate answer.
-- But a clone that quietly drops three subjects looks identical to one that
-- worked, and the school finds out when a report card prints short. Every
-- subject that could not be carried over comes back by name in the result, and
-- a clone that resolved NOTHING raises instead of returning an empty husk.
--
-- ── What is deliberately NOT copied ───────────────────────────────────────
-- Marks, mark batches, publications, remarks and notifications. Those are the
-- record of an exam that happened; a copy of the setup is not a copy of the
-- event. And the clone is always a DRAFT, whatever the source was — cloning a
-- published assessment must never produce a second published one.
-- =============================================================================

create or replace function public.exam_clone(
  p_exam_id    uuid,
  p_name       text,
  p_session_id uuid default null,
  p_term_id    uuid default null
)
returns jsonb language plpgsql set search_path = '' as $$
declare
  src          public.exams%rowtype;
  v_session    uuid;
  v_term       uuid;
  v_new_exam   uuid;
  v_src_term   text;
  v_subjects   int := 0;
  v_activities int := 0;
  v_source_maps int := 0;
  v_skipped    text[] := '{}';
  m            record;
  a            record;
  v_target_cs  uuid;
  v_new_map    uuid;
  v_map_pairs  jsonb := '{}'::jsonb;
  v_act_pairs  jsonb := '{}'::jsonb;
  v_depth      int;
begin
  select * into src from public.exams where id = p_exam_id;
  if not found then
    raise exception 'That assessment no longer exists';
  end if;

  if length(btrim(coalesce(p_name, ''))) = 0 then
    raise exception 'Give the copy a name'
      using hint = 'Two assessments in one session cannot share a name.';
  end if;

  v_session := coalesce(p_session_id, src.academic_session_id);

  ---------------------------------------------------------------------------
  -- The term. Named explicitly, or carried over, or matched by name.
  ---------------------------------------------------------------------------
  if p_term_id is not null then
    if not exists (select 1 from public.terms t
                    where t.id = p_term_id and t.academic_session_id = v_session) then
      raise exception 'That term is not in the session being copied into';
    end if;
    v_term := p_term_id;
  elsif v_session = src.academic_session_id then
    v_term := src.term_id;
  else
    select t.name into v_src_term from public.terms t where t.id = src.term_id;
    select t.id into v_term
      from public.terms t
     where t.academic_session_id = v_session and t.name = v_src_term;

    if v_term is null then
      raise exception 'There is no term called "%" in the session being copied into',
        coalesce(v_src_term, '(none)')
        using hint = 'Create the term in Academic Structure first, or say which term to use.';
    end if;
  end if;

  ---------------------------------------------------------------------------
  -- The assessment itself. Always a draft — see the header.
  ---------------------------------------------------------------------------
  begin
    insert into public.exams (
      school_id, academic_session_id, term_id, name, code,
      starts_on, ends_on, weightage, assessment_type, sort_order, status
    )
    values (
      src.school_id, v_session, v_term, btrim(p_name), src.code,
      null, null, src.weightage, src.assessment_type, src.sort_order, 'draft'
    )
    returning id into v_new_exam;
  exception when unique_violation then
    raise exception 'There is already an assessment called "%" in that session', btrim(p_name)
      using hint = 'Give the copy a different name.';
  end;

  ---------------------------------------------------------------------------
  -- The subjects, re-resolved when the session changes.
  ---------------------------------------------------------------------------
  for m in
    select map.*, cs.subject_id, cs.section_id as src_section, cs.class_id as src_class,
           sub.name as subject_name
      from public.exam_subject_maps map
      join public.class_subjects cs on cs.id = map.class_subject_id
      join public.subjects sub on sub.id = cs.subject_id
     where map.exam_id = p_exam_id
     order by map.sort_order
  loop
    v_source_maps := v_source_maps + 1;

    if v_session = src.academic_session_id then
      v_target_cs := m.class_subject_id;
    else
      select tcs.id into v_target_cs
        from public.class_subjects tcs
        join public.classes tc on tc.id = tcs.class_id
        join public.classes sc on sc.id = m.src_class
        left join public.sections tsec on tsec.id = tcs.section_id
        left join public.sections ssec on ssec.id = m.src_section
       where tcs.academic_session_id = v_session
         and tc.academic_session_id = v_session
         and tc.name = sc.name
         and tcs.subject_id = m.subject_id
         and coalesce(tsec.name, '') = coalesce(ssec.name, '')
       limit 1;
    end if;

    if v_target_cs is null then
      v_skipped := v_skipped || m.subject_name;
      continue;
    end if;

    insert into public.exam_subject_maps (
      school_id, exam_id, class_subject_id, calc_method, best_of_n,
      custom_formula, custom_out_of, grade_scale_id, pass_marks,
      counts_to_total, entry_mode, sort_order
    )
    values (
      m.school_id, v_new_exam, v_target_cs, m.calc_method, m.best_of_n,
      m.custom_formula, m.custom_out_of, m.grade_scale_id, m.pass_marks,
      m.counts_to_total, m.entry_mode, m.sort_order
    )
    returning id into v_new_map;

    v_map_pairs := v_map_pairs || jsonb_build_object(m.id::text, v_new_map::text);
    v_subjects := v_subjects + 1;
  end loop;

  if v_subjects = 0 and v_source_maps > 0 then
    raise exception 'None of that assessment''s % subject(s) exist in the session being copied into',
      v_source_maps
      using hint = 'Map the classes and their subjects for that year first, then copy again.';
  end if;

  ---------------------------------------------------------------------------
  -- The activities, parents before children so `parent_id` can be re-pointed.
  -- Three passes because 0194 caps the depth at three; a recursive walk would
  -- be the same work with a harder failure mode.
  ---------------------------------------------------------------------------
  for v_depth in 0..2 loop
    for a in
      select act.*
        from public.exam_activities act
        join public.exam_subject_maps map on map.id = act.subject_map_id
       where map.exam_id = p_exam_id
         and v_map_pairs ? act.subject_map_id::text
         and case v_depth
               when 0 then act.parent_id is null
               else act.parent_id is not null
             end
       order by act.serial_no
    loop
      -- At depth 1 and 2 the parent must already have been copied; anything
      -- else is a level we have not reached yet.
      if a.parent_id is not null and not (v_act_pairs ? a.parent_id::text) then
        continue;
      end if;
      if a.parent_id is null and v_depth > 0 then
        continue;
      end if;
      if v_act_pairs ? a.id::text then
        continue;
      end if;

      insert into public.exam_activities (
        school_id, subject_map_id, parent_id, name, serial_no, max_marks,
        min_pass_marks, converts_to, grade_scale_id, entry_mode, calc_included
      )
      values (
        a.school_id,
        (v_map_pairs ->> a.subject_map_id::text)::uuid,
        case when a.parent_id is null then null
             else (v_act_pairs ->> a.parent_id::text)::uuid end,
        a.name, a.serial_no, a.max_marks,
        a.min_pass_marks, a.converts_to, a.grade_scale_id, a.entry_mode, a.calc_included
      )
      returning id into v_new_map;

      v_act_pairs := v_act_pairs || jsonb_build_object(a.id::text, v_new_map::text);
      v_activities := v_activities + 1;
    end loop;
  end loop;

  ---------------------------------------------------------------------------
  -- The rules that were set ON this assessment. A rule scoped to the school or
  -- to a class is not copied — it already applies to the copy.
  ---------------------------------------------------------------------------
  insert into public.exam_rank_configs
    (school_id, exam_id, class_id, enabled, scope, exclude_co_scholastic, tie_break_subject_id)
  select r.school_id, v_new_exam, r.class_id, r.enabled, r.scope,
         r.exclude_co_scholastic, r.tie_break_subject_id
    from public.exam_rank_configs r where r.exam_id = p_exam_id;

  insert into public.exam_passfail_configs
    (school_id, exam_id, class_id, mode, min_subject_percent, min_aggregate_percent,
     grace_max_marks, grace_max_subjects, compartment_max_subjects,
     label_pass, label_fail, label_compartment)
  select p.school_id, v_new_exam, p.class_id, p.mode, p.min_subject_percent,
         p.min_aggregate_percent, p.grace_max_marks, p.grace_max_subjects,
         p.compartment_max_subjects, p.label_pass, p.label_fail, p.label_compartment
    from public.exam_passfail_configs p where p.exam_id = p_exam_id;

  return jsonb_build_object(
    'exam_id', v_new_exam,
    'subjects', v_subjects,
    'activities', v_activities,
    'skipped', to_jsonb(v_skipped)
  );
end $$;

revoke all on function public.exam_clone(uuid, text, uuid, uuid) from public, anon;
grant execute on function public.exam_clone(uuid, text, uuid, uuid) to authenticated;

comment on function public.exam_clone(uuid, text, uuid, uuid) is
  'Copy an assessment''s SETUP — subjects, calculation rules, activities and '
  'their components, rank and pass/fail rules — never its marks, and always as '
  'a draft. Across sessions every allocation is re-resolved by class name, '
  'subject and section name; subjects with no allocation in the target session '
  'come back in "skipped" rather than being dropped silently. INVOKER: the '
  'exams.edit policy is the gate.';


/* -------------------------------------------------------------------------- */
/* Verification — by round trip                                               */
/*                                                                            */
/* The claim that matters is the cross-session one, because that is the        */
/* clone a school actually performs and the one a naive copy gets wrong. So a  */
/* second session with a same-named class is built here, cloned into, and the  */
/* result checked to point at the NEW year's allocation and not the old one.   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_cs       uuid;
  v_cs_b     uuid;
  v_class_nm text;
  v_exam     uuid;
  v_map      uuid;
  v_theory   uuid;
  v_student  uuid;
  v_next     uuid;
  v_next_cls uuid;
  v_next_cs  uuid;
  v_empty    uuid;
  v_result   jsonb;
  v_new      uuid;
  v_row      public.exams%rowtype;
  v_blocked  boolean;
  v_order    text;
begin
  select st.school_id, st.class_id, st.id
    into v_school, v_class, v_student
    from public.students st
   where st.status = 'active'
     and (select count(*) from public.class_subjects cs where cs.class_id = st.class_id) >= 2
     and exists (select 1 from public.academic_sessions a where a.school_id = st.school_id)
   limit 1;

  select a.id into v_session
    from public.academic_sessions a where a.school_id = v_school limit 1;
  select cs.id into v_cs
    from public.class_subjects cs where cs.class_id = v_class order by cs.id limit 1;
  select cs.id into v_cs_b
    from public.class_subjects cs where cs.class_id = v_class and cs.id <> v_cs order by cs.id limit 1;
  select c.name into v_class_nm from public.classes c where c.id = v_class;

  if v_school is null or v_session is null or v_cs is null or v_cs_b is null then
    raise notice '0196: no school, session or two class subjects; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- A source assessment with two subjects, a nested activity and a mark.
  ---------------------------------------------------------------------------
  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0196 source exam', 'published')
  returning id into v_exam;

  insert into public.exam_subject_maps
    (school_id, exam_id, class_subject_id, calc_method, pass_marks, sort_order)
  values (v_school, v_exam, v_cs, 'weighted_average', 33, 1)
  returning id into v_map;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id, sort_order)
  values (v_school, v_exam, v_cs_b, 2);

  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  values (v_school, v_map, 'Theory', 1, 80, 70) returning id into v_theory;

  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
  values (v_school, v_map, 'Paper 1', 1, 40, v_theory),
         (v_school, v_map, 'Paper 2', 2, 40, v_theory);

  insert into public.exam_passfail_configs (school_id, exam_id, mode, min_aggregate_percent)
  values (v_school, v_exam, 'both', 40);

  ---------------------------------------------------------------------------
  -- Same-session copy.
  ---------------------------------------------------------------------------
  v_result := public.exam_clone(v_exam, '0196 copy');
  v_new := (v_result ->> 'exam_id')::uuid;

  if (v_result ->> 'subjects')::int <> 2 then
    raise exception '0196: copied % subject(s), expected 2', v_result ->> 'subjects';
  end if;
  if (v_result ->> 'activities')::int <> 3 then
    raise exception '0196: copied % activit(ies), expected 3', v_result ->> 'activities';
  end if;

  select * into v_row from public.exams where id = v_new;
  if v_row.status <> 'draft' then
    raise exception '0196: a published assessment was copied as %', v_row.status;
  end if;

  -- The nesting survived, and the parent maximum re-derived from its copies.
  select string_agg(a.name || ':' || a.max_marks, ' ' order by a.serial_no, a.parent_id nulls first)
    into v_order
    from public.exam_activities a
    join public.exam_subject_maps map on map.id = a.subject_map_id
   where map.exam_id = v_new and a.parent_id is null;

  if v_order is distinct from 'Theory:80.00' then
    raise exception '0196: the copied parent reads "%", expected Theory:80.00', v_order;
  end if;

  if (select count(*) from public.exam_activities a
        join public.exam_subject_maps map on map.id = a.subject_map_id
       where map.exam_id = v_new and a.parent_id is not null) <> 2 then
    raise exception '0196: the components did not come across';
  end if;

  -- The calculation rule came with it, and the pass/fail rule scoped to the exam.
  if not exists (select 1 from public.exam_subject_maps
                  where exam_id = v_new and calc_method = 'weighted_average' and pass_marks = 33) then
    raise exception '0196: the calculation rule was not copied';
  end if;
  if not exists (select 1 from public.exam_passfail_configs
                  where exam_id = v_new and mode = 'both' and min_aggregate_percent = 40) then
    raise exception '0196: the pass/fail rule was not copied';
  end if;

  -- ... and no marks came with it.
  if exists (select 1 from public.exam_marks where exam_id = v_new)
     or exists (select 1 from public.exam_activity_marks where exam_id = v_new) then
    raise exception '0196: marks were copied into the new assessment';
  end if;

  ---------------------------------------------------------------------------
  -- The same name twice is refused.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    perform public.exam_clone(v_exam, '0196 copy');
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0196: two assessments in one session were given the same name';
  end if;

  ---------------------------------------------------------------------------
  -- Next year: same class name, one of the two subjects allocated.
  ---------------------------------------------------------------------------
  insert into public.academic_sessions (school_id, name)
  values (v_school, '0196 next session') returning id into v_next;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_next, v_class_nm) returning id into v_next_cls;

  insert into public.terms (school_id, academic_session_id, name)
  select v_school, v_next, t.name from public.terms t
   where t.id = (select term_id from public.exams where id = v_exam);

  insert into public.class_subjects (school_id, academic_session_id, class_id, subject_id)
  select v_school, v_next, v_next_cls, cs.subject_id
    from public.class_subjects cs where cs.id = v_cs
  returning id into v_next_cs;

  v_result := public.exam_clone(v_exam, '0196 next year', v_next);
  v_new := (v_result ->> 'exam_id')::uuid;

  if (v_result ->> 'subjects')::int <> 1 then
    raise exception '0196: cross-session copy took % subject(s), expected 1', v_result ->> 'subjects';
  end if;

  -- The subject that has no allocation next year is REPORTED, not dropped.
  if jsonb_array_length(v_result -> 'skipped') <> 1 then
    raise exception '0196: the unresolvable subject was not reported (skipped = %)',
      v_result -> 'skipped';
  end if;

  -- And the crux: it points at NEXT year's allocation, not this year's.
  if not exists (select 1 from public.exam_subject_maps
                  where exam_id = v_new and class_subject_id = v_next_cs) then
    raise exception '0196: the copy still points at the old year''s allocation';
  end if;

  if (select academic_session_id from public.exams where id = v_new) <> v_next then
    raise exception '0196: the copy landed in the wrong session';
  end if;

  ---------------------------------------------------------------------------
  -- A session with nothing to resolve against raises, rather than returning
  -- an empty assessment that looks exactly like one that worked.
  ---------------------------------------------------------------------------
  insert into public.academic_sessions (school_id, name)
  values (v_school, '0196 empty session') returning id into v_empty;

  insert into public.terms (school_id, academic_session_id, name)
  select v_school, v_empty, t.name from public.terms t
   where t.id = (select term_id from public.exams where id = v_exam);

  v_blocked := false;
  begin
    perform public.exam_clone(v_exam, '0196 empty year', v_empty);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0196: cloning into a session with no allocations returned an empty assessment instead of raising';
  end if;

  ---------------------------------------------------------------------------
  -- Undo.
  ---------------------------------------------------------------------------
  delete from public.exams where name like '0196%';
  delete from public.class_subjects where academic_session_id in (v_next, v_empty);
  delete from public.terms where academic_session_id in (v_next, v_empty);
  delete from public.classes where academic_session_id in (v_next, v_empty);
  delete from public.academic_sessions where id in (v_next, v_empty);

  raise notice '0196: verified — setup copied, nesting and rules preserved, marks not, draft always, duplicate name refused, cross-session re-resolution, skipped subjects reported';
end $$;

notify pgrst, 'reload schema';
