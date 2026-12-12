-- =============================================================================
-- 0195 — REORDERING THE HIERARCHY, AND A THIRD KIND OF SUBJECT.
--
-- EX-7 / EG-3 and EG-11 of docs/architecture/20-examination-engine-v2.md —
-- §11, §53, §54 and §9 of the specification.
--
-- ── Why reordering needs a function at all ────────────────────────────────
-- §54: "Every reorder must update sequence numbers automatically." Dragging
-- Oral above Written means writing serial 1 to Oral and 2 to Written — and
-- 0194's `uq_exam_activities_top_serial` refuses the first of those writes,
-- because Written still holds 1 at that moment. Row by row, from the client,
-- the drag fails halfway and leaves the subject with two activities claiming
-- the same place; the second write is refused, so the FIRST one is the one that
-- survives, and the order on screen no longer matches the order in the table.
--
-- So a reorder is one statement, in one transaction, done in two passes: every
-- row is parked above the range first, then written down into its new place.
-- The offset is 100000 rather than a negative number because `serial_no` is
-- CHECKed positive, and a parked row must still satisfy every constraint the
-- table has — a transaction is atomic, not exempt.
--
-- ── Why these are INVOKER and not DEFINER ─────────────────────────────────
-- Reordering is an ordinary edit of rows the caller can already see and write.
-- A definer function here would be a new way to write `exam_activities` that
-- bypasses the policies on it — a privilege the feature does not need. Left as
-- invoker, the existing `exams.edit` policy is the gate, and a teacher who may
-- not edit the setup gets nothing back to reorder.
--
-- ── The third kind of subject — §9 ────────────────────────────────────────
-- The specification asks for Scholastic / Co-Scholastic / **Non-Scholastic**
-- (attendance, behaviour, participation, life skills). `subject_type` has had
-- the first two since 0015 and no third. It is one value, not a new table:
-- non-scholastic subjects are marked, graded and printed exactly like
-- co-scholastic ones, and differ only in which heading they sit under.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Non-scholastic subjects — §9                                            */
/* -------------------------------------------------------------------------- */

alter table public.subjects drop constraint if exists subjects_subject_type_check;

alter table public.subjects
  add constraint subjects_subject_type_check
  check (subject_type in ('core', 'elective', 'language', 'co_scholastic', 'non_scholastic'));

do $$
begin
  -- The widening must not have dropped an existing value; a school with
  -- language subjects would fail its next save rather than this migration.
  if exists (
    select 1 from unnest(array['core', 'elective', 'language', 'co_scholastic']) as v(t)
     where pg_get_constraintdef(
             (select oid from pg_constraint where conname = 'subjects_subject_type_check')
           ) not like '%''' || v.t || '''%'
  ) then
    raise exception '0195: an existing subject type was dropped from the constraint';
  end if;
end $$;

comment on column public.subjects.subject_type is
  'core / elective / language are scholastic. co_scholastic and non_scholastic '
  'both print without moving the percentage — the difference is the heading a '
  'report card files them under (0195). Whether a subject counts towards a '
  'total is still `is_graded` and the mapping''s `counts_to_total`, not this.';

/* -------------------------------------------------------------------------- */
/* 2. Reordering activities among their siblings — §54                        */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_reorder_activities(p_ids uuid[])
returns int language plpgsql set search_path = '' as $$
declare
  v_count   int;
  v_groups  int;
  v_touched int;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  /**
   * Every id must be a sibling of every other, or this is not a reorder — it is
   * a move, which changes what an activity is a part of and is a different act
   * with different arithmetic. Counting the distinct (map, parent) pairs is the
   * whole check: one pair is one sibling group.
   *
   * `parent_id` is nullable, so the pair is compared through a sentinel rather
   * than with `distinct` — two top-level activities have parent NULL, and NULL
   * is not distinct-from-equal to itself in a GROUP BY the way a value is.
   */
  select count(*), count(distinct (a.subject_map_id::text || ':' || coalesce(a.parent_id::text, '-')))
    into v_count, v_groups
    from public.exam_activities a
   where a.id = any (p_ids);

  if v_count <> cardinality(p_ids) then
    raise exception 'Some of those activities no longer exist'
      using hint = 'Reload the setup screen and try the reorder again.';
  end if;

  if v_groups > 1 then
    raise exception 'Those activities are not all part of the same thing'
      using hint = 'An activity can be reordered among its siblings. Moving it somewhere else is a different act.';
  end if;

  -- Pass one: park every row above the range. Positive, because `serial_no`
  -- is CHECKed positive and a transaction does not suspend a constraint.
  update public.exam_activities a
     set serial_no = a.serial_no + 100000
   where a.id = any (p_ids);

  -- Pass two: write each row down into the place the caller listed it in.
  update public.exam_activities a
     set serial_no = ordered.position
    from (select unnest(p_ids) as id, generate_subscripts(p_ids, 1) as position) ordered
   where a.id = ordered.id;

  get diagnostics v_touched = row_count;
  return v_touched;
end $$;

revoke all on function public.exam_reorder_activities(uuid[]) from public, anon;
grant execute on function public.exam_reorder_activities(uuid[]) to authenticated;

comment on function public.exam_reorder_activities(uuid[]) is
  'Renumber one sibling group of activities into the order given, in two passes '
  'so the unique serial index is never violated mid-flight. INVOKER: the '
  'exams.edit policy on exam_activities is the gate.';

/* -------------------------------------------------------------------------- */
/* 3. Reordering subjects within an assessment, and assessments within a term */
/*                                                                            */
/* `sort_order` carries no unique index on either table, so neither needs the  */
/* two-pass dance — but both are still one statement, so a half-applied drag   */
/* cannot exist, and both validate the group for the same reason as above.     */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_reorder_subject_maps(p_ids uuid[])
returns int language plpgsql set search_path = '' as $$
declare
  v_count   int;
  v_groups  int;
  v_touched int;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  select count(*), count(distinct (m.exam_id::text || ':' || m.class_id::text))
    into v_count, v_groups
    from public.exam_subject_maps m
   where m.id = any (p_ids);

  if v_count <> cardinality(p_ids) then
    raise exception 'Some of those subjects are no longer mapped to this assessment'
      using hint = 'Reload the setup screen and try the reorder again.';
  end if;

  if v_groups > 1 then
    raise exception 'Those subjects belong to different assessments or classes';
  end if;

  update public.exam_subject_maps m
     set sort_order = ordered.position
    from (select unnest(p_ids) as id, generate_subscripts(p_ids, 1) as position) ordered
   where m.id = ordered.id;

  get diagnostics v_touched = row_count;
  return v_touched;
end $$;

revoke all on function public.exam_reorder_subject_maps(uuid[]) from public, anon;
grant execute on function public.exam_reorder_subject_maps(uuid[]) to authenticated;

create or replace function public.exam_reorder_assessments(p_ids uuid[])
returns int language plpgsql set search_path = '' as $$
declare
  v_count   int;
  v_groups  int;
  v_touched int;
begin
  if p_ids is null or cardinality(p_ids) = 0 then
    return 0;
  end if;

  select count(*), count(distinct coalesce(e.term_id::text, '-'))
    into v_count, v_groups
    from public.exams e
   where e.id = any (p_ids);

  if v_count <> cardinality(p_ids) then
    raise exception 'Some of those assessments no longer exist';
  end if;

  if v_groups > 1 then
    raise exception 'Those assessments are in different terms'
      using hint = 'An assessment is ordered within its own term. Move it to another term first.';
  end if;

  update public.exams e
     set sort_order = ordered.position
    from (select unnest(p_ids) as id, generate_subscripts(p_ids, 1) as position) ordered
   where e.id = ordered.id;

  get diagnostics v_touched = row_count;
  return v_touched;
end $$;

revoke all on function public.exam_reorder_assessments(uuid[]) from public, anon;
grant execute on function public.exam_reorder_assessments(uuid[]) to authenticated;


/* -------------------------------------------------------------------------- */
/* 4. Verification — by round trip                                            */
/*                                                                            */
/* The claim worth proving is not "the function runs". It is that the naive    */
/* thing a client would do FAILS, and that this succeeds where it fails —      */
/* otherwise the function is ceremony. So the row-by-row swap is performed     */
/* first and asserted to be refused, and only then is the same swap done       */
/* through the function and the result read back.                              */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_cs      uuid;
  v_cs_b    uuid;
  v_exam    uuid;
  v_exam_b  uuid;
  v_term    uuid;
  v_map     uuid;
  v_map_b   uuid;
  v_written uuid;
  v_oral    uuid;
  v_third   uuid;
  v_subject uuid;
  v_order   text;
  v_blocked boolean;
begin
  select st.school_id, st.class_id
    into v_school, v_class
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

  if v_school is null or v_session is null or v_class is null or v_cs is null or v_cs_b is null then
    raise notice '0195: no school, session, class or two class subjects; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- A non-scholastic subject is accepted; nonsense still is not.
  ---------------------------------------------------------------------------
  insert into public.subjects (school_id, name, code, subject_type, is_graded)
  values (v_school, '0195 verification subject', 'V0195', 'non_scholastic', false)
  returning id into v_subject;

  v_blocked := false;
  begin
    update public.subjects set subject_type = 'not_a_type' where id = v_subject;
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0195: the subject type check stopped refusing nonsense';
  end if;

  ---------------------------------------------------------------------------
  -- Two assessments in one term, and two subjects in one of them.
  ---------------------------------------------------------------------------
  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0195 verification exam', 'draft')
  returning id, term_id into v_exam, v_term;

  insert into public.exams (school_id, academic_session_id, name, status, term_id)
  values (v_school, v_session, '0195 verification exam B', 'draft', v_term)
  returning id into v_exam_b;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id, sort_order)
  values (v_school, v_exam, v_cs, 1) returning id into v_map;
  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id, sort_order)
  values (v_school, v_exam, v_cs_b, 2) returning id into v_map_b;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Written', 1, 80) returning id into v_written;
  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 20) returning id into v_oral;
  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Project', 3, 20) returning id into v_third;

  ---------------------------------------------------------------------------
  -- The naive swap a client would do, one row at a time, is REFUSED.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    update public.exam_activities set serial_no = 1 where id = v_oral;
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0195: a row-by-row swap was accepted — the unique serial index is not doing its job, and this function is unnecessary';
  end if;

  ---------------------------------------------------------------------------
  -- The same swap through the function succeeds, and lands in the given order.
  ---------------------------------------------------------------------------
  perform public.exam_reorder_activities(array[v_oral, v_third, v_written]);

  select string_agg(a.name, ' > ' order by a.serial_no) into v_order
    from public.exam_activities a where a.subject_map_id = v_map;

  if v_order is distinct from 'Oral > Project > Written' then
    raise exception '0195: the reorder produced "%" rather than "Oral > Project > Written"', v_order;
  end if;

  -- ... and nothing was parked and left there.
  if exists (select 1 from public.exam_activities where subject_map_id = v_map and serial_no > 99) then
    raise exception '0195: an activity was left parked above the range';
  end if;

  ---------------------------------------------------------------------------
  -- Reordering across two different sibling groups is refused.
  ---------------------------------------------------------------------------
  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map_b, 'Elsewhere', 1, 10);

  v_blocked := false;
  begin
    perform public.exam_reorder_activities(
      array[v_written, (select id from public.exam_activities where subject_map_id = v_map_b limit 1)]);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0195: activities from two different subjects were reordered together';
  end if;

  -- An id that no longer exists is refused rather than silently renumbering
  -- the rest, which would drop a row out of the order it was dragged into.
  v_blocked := false;
  begin
    perform public.exam_reorder_activities(array[v_written, gen_random_uuid()]);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0195: a reorder naming a missing activity was accepted';
  end if;

  ---------------------------------------------------------------------------
  -- Subjects within an assessment, and assessments within a term.
  ---------------------------------------------------------------------------
  perform public.exam_reorder_subject_maps(array[v_map_b, v_map]);

  select string_agg(m.id::text, ',' order by m.sort_order) into v_order
    from public.exam_subject_maps m where m.exam_id = v_exam;
  if v_order is distinct from v_map_b::text || ',' || v_map::text then
    raise exception '0195: subjects did not reorder';
  end if;

  perform public.exam_reorder_assessments(array[v_exam_b, v_exam]);

  select string_agg(e.id::text, ',' order by e.sort_order) into v_order
    from public.exams e where e.term_id = v_term and e.name like '0195 verification%';
  if v_order is distinct from v_exam_b::text || ',' || v_exam::text then
    raise exception '0195: assessments did not reorder';
  end if;

  ---------------------------------------------------------------------------
  -- Undo.
  ---------------------------------------------------------------------------
  delete from public.exams where id in (v_exam, v_exam_b);
  delete from public.subjects where id = v_subject;

  raise notice '0195: verified — non-scholastic type, row-by-row swap refused, function swap succeeds, group and missing-id guards, subject and assessment order';
end $$;

notify pgrst, 'reload schema';
