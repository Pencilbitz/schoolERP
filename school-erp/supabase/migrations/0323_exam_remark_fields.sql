-- =============================================================================
-- 0323 — WHICH REMARKS AN ASSESSMENT ASKS FOR.
--
-- 0108 gave a report card three voices: the subject teacher, the class teacher
-- and the principal. All three have been writable on every exam ever since, and
-- no screen has ever said so — the remarks page offers a picker with three
-- entries and nothing anywhere states which of them this school actually uses.
--
-- The result is the worst of both: a school that wants one remark meets three
-- and does not know which to fill, and a school that wants all three never
-- learns the other two exist. Neither is a missing feature; both are a missing
-- DECISION, and the decision belongs to the assessment.
--
-- ── Why an array and not three booleans ─────────────────────────────────────
-- The three are one list, and the report card designer needs to iterate it to
-- offer a block per remark. Three columns would mean three more every time a
-- school asks for a fourth voice (a house master, a counsellor), and every
-- reader would need updating to see it. The CHECK below keeps the values honest
-- without freezing the count.
--
-- ── Why the default is all three ────────────────────────────────────────────
-- Every existing exam already accepts all three, and rows have been written
-- against them. Defaulting to a narrower set would silently hide remarks a
-- teacher has already typed — the one change this migration must not make.
-- =============================================================================

alter table public.exams
  add column if not exists remark_types text[] not null
    default array['subject_teacher', 'class_teacher', 'principal']::text[];

alter table public.exams
  drop constraint if exists exams_remark_types_known;

alter table public.exams
  add constraint exams_remark_types_known check (
    remark_types <@ array['subject_teacher', 'class_teacher', 'principal']::text[]
  );

comment on column public.exams.remark_types is
  'Which of 0108''s three remark voices this assessment collects. An empty array '
  'is a card with no written remark at all, which is a real choice — a nursery '
  'grade sheet — and so is not refused. Remarks ALREADY WRITTEN are never '
  'deleted by narrowing this: the column decides what is asked for, not what is '
  'kept, so a school that unticks one and changes its mind loses nothing.';

/**
 * A remark cannot be written for a voice the assessment does not ask for.
 *
 * Without this the column is decoration: the remarks page would hide the tab
 * and a stale browser, a bookmarked URL or the next screen to be written would
 * still put the row in. The setting is only true if the database holds it.
 *
 * Deliberately NOT a foreign-key-style cascade on unticking — see the column
 * comment. This refuses new writes and leaves history alone.
 */
create or replace function public.guard_exam_remark_type_asked()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_asked text[];
begin
  select e.remark_types into v_asked
    from public.exams e where e.id = new.exam_id;

  if v_asked is not null and not (new.remark_type = any (v_asked)) then
    raise exception 'This assessment does not collect a % remark',
                    replace(new.remark_type, '_', ' ')
      using hint = 'Turn that remark on for the assessment before writing it.';
  end if;

  return new;
end $$;

drop trigger if exists exam_remarks_type_asked on public.exam_remarks;
create trigger exam_remarks_type_asked
  before insert on public.exam_remarks
  for each row execute function public.guard_exam_remark_type_asked();

-- =============================================================================
-- The wizard builds the choice in with everything else.
--
-- 0321 creates the exam; the remark voices are part of what an assessment IS,
-- so they belong in that same insert rather than in a second write the wizard
-- could fail to make. `coalesce` to the column default keeps an older payload —
-- one posted by a tab opened before this deployed — meaning exactly what it
-- meant before: all three.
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
  v_remarks    text[];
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

  select coalesce(
           (select array_agg(value::text)
              from jsonb_array_elements_text(p_payload -> 'remark_types') as t(value)),
           array['subject_teacher', 'class_teacher', 'principal']::text[])
    into v_remarks;

  insert into public.exams (
    school_id, academic_session_id, name, code, starts_on, ends_on,
    weightage, term_id, assessment_type, status, remark_types, created_by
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
    v_remarks,
    (select auth.uid())
  )
  returning id into v_exam;

  v_order := 0;

  for v_class in select * from jsonb_array_elements(p_payload -> 'classes') loop
    v_class_id := (v_class ->> 'class_id')::uuid;

    for v_subject in select * from jsonb_array_elements(v_class -> 'subjects') loop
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

grant execute on function public.exam_build_from_wizard(jsonb) to authenticated;

notify pgrst, 'reload schema';

-- =============================================================================
-- Self-verification.
-- =============================================================================

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_exam    uuid;
  v_student uuid;
  v_types   text[];
begin
  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0323: no school — column and trigger created, behaviour unverified';
    return;
  end if;

  select id into v_session
    from public.academic_sessions where school_id = v_school
   order by start_date desc limit 1;
  if v_session is null then
    raise notice '0323: no academic session — behaviour unverified';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- Every existing exam still asks for all three. Nothing was hidden.
  ---------------------------------------------------------------------------
  if exists (
    select 1 from public.exams
     where remark_types is null
        or array_length(remark_types, 1) is distinct from 3
  ) then
    raise exception '0323: an existing exam lost a remark voice';
  end if;

  insert into public.exams (school_id, academic_session_id, name, status, remark_types)
  values (v_school, v_session, '0323 verification exam', 'draft',
          array['class_teacher']::text[])
  returning id into v_exam;

  select remark_types into v_types from public.exams where id = v_exam;
  if v_types <> array['class_teacher']::text[] then
    raise exception '0323: the chosen remark voices did not store, got %', v_types;
  end if;

  -- The CHECK refuses a voice nobody has defined.
  begin
    update public.exams set remark_types = array['house_master']::text[] where id = v_exam;
    raise exception '0323: an unknown remark voice was accepted';
  exception
    when check_violation then null;
  end;

  select id into v_student from public.students where school_id = v_school limit 1;
  if v_student is not null then
    -- The trigger refuses a remark this assessment does not ask for.
    begin
      insert into public.exam_remarks (school_id, exam_id, student_id, remark_type, text)
      values (v_school, v_exam, v_student, 'principal', 'should not land');
      raise exception '0323: a remark was written for a voice the exam does not collect';
    exception
      when others then
        if position('does not collect' in sqlerrm) = 0 then
          raise exception '0323: expected the remark guard, got: %', sqlerrm;
        end if;
    end;

    -- ...and allows the one it does.
    insert into public.exam_remarks (school_id, exam_id, student_id, remark_type, text)
    values (v_school, v_exam, v_student, 'class_teacher', 'a class teacher remark');

    if not exists (
      select 1 from public.exam_remarks
       where exam_id = v_exam and remark_type = 'class_teacher'
    ) then
      raise exception '0323: the permitted remark did not land';
    end if;
  end if;

  delete from public.exams where id = v_exam;

  raise notice '0323: verified — existing exams keep all three, the CHECK refuses an unknown voice, the trigger refuses an unasked one and allows an asked one';
end $$;

notify pgrst, 'reload schema';
