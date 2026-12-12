-- =============================================================================
-- 0327 — A COLUMN WITH MARKS IN IT CANNOT BE DELETED.
--
-- ── The bug this closes ─────────────────────────────────────────────────────
-- `exam_activity_marks.activity_id` references `exam_activities` ON DELETE
-- CASCADE, and `deleteActivity` is a bare `delete ... where id = $1`. So the
-- Remove button on the setup screen, pressed on a subject a class has already
-- been marked in, DELETES EVERY MARK KEYED AGAINST THAT COLUMN. No warning, no
-- error, no trace: the row count in the response is 1 and the screen refreshes
-- looking tidy.
--
-- The same is true one level up: deleting an `exam_subject_maps` row cascades
-- to its activities, which cascades to their marks, and `exam_marks` cascades
-- from it directly.
--
-- Nothing in the application prevented this, and the exam's own lock did not
-- either — 0071 guards `exam_marks` against a LOCKED exam, but says nothing
-- about the setup tables. So a published exam's structure could be edited, and
-- a report card already in a parent's hands could change meaning underneath it.
--
-- ── Why the answer is "refuse", not "warn" ─────────────────────────────────
-- A teacher's keyed marks are the one thing in this module that cannot be
-- reconstructed. Anything else — a heading, a maximum, a grading scale — can be
-- retyped from the paper in front of somebody. Marks cannot: the paper has gone
-- home. A confirmation dialog is the wrong shape for a loss that total, because
-- the dialog is shown to whoever is tidying up the setup and the loss lands on
-- somebody else's class.
--
-- Clearing the marks first is a deliberate, visible act on the marks screen.
-- That is where a decision to discard them belongs.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. An activity that has been marked stays                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_exam_activity_has_marks()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_count int;
begin
  select count(*) into v_count
    from public.exam_activity_marks am
   where am.activity_id = old.id;

  if v_count > 0 then
    raise exception
      'The column "%" already has % mark(s) keyed against it', old.name, v_count
      using hint = 'Clear those marks on the entry screen first, or leave the column and stop adding it up.';
  end if;

  return old;
end $$;

drop trigger if exists trg_exam_activity_has_marks on public.exam_activities;
create trigger trg_exam_activity_has_marks
  before delete on public.exam_activities
  for each row execute function public.guard_exam_activity_has_marks();

/* -------------------------------------------------------------------------- */
/* 2. A subject that has been marked stays                                    */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_exam_subject_map_has_marks()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_count int;
begin
  /**
   * Both mark tables, because a subject can be marked either way: keyed as one
   * whole paper into `exam_marks`, or per column into `exam_activity_marks` and
   * totalled. Counting only one of them would leave the other unprotected, and
   * which one a school uses is a per-subject setting.
   */
  select
    (select count(*) from public.exam_activity_marks am where am.subject_map_id = old.id)
    + (select count(*) from public.exam_marks m where m.subject_map_id = old.id)
    into v_count;

  if v_count > 0 then
    raise exception 'That subject already has % mark(s) in this assessment', v_count
      using hint = 'Clear its marks on the entry screen before removing it from the assessment.';
  end if;

  return old;
end $$;

drop trigger if exists trg_exam_subject_map_has_marks on public.exam_subject_maps;
create trigger trg_exam_subject_map_has_marks
  before delete on public.exam_subject_maps
  for each row execute function public.guard_exam_subject_map_has_marks();

/* -------------------------------------------------------------------------- */
/* 3. A closed assessment's structure is closed too                           */
/* -------------------------------------------------------------------------- */

/**
 * 0071 froze the MARKS of a locked or published exam and left its SHAPE open,
 * which is half a lock: changing a paper from 80 to 100, or removing a subject,
 * changes what every already-printed card means without touching a single mark.
 *
 * Delete is deliberately included. It is the operation that motivated the other
 * two guards, and a locked exam is exactly when somebody tidying up is most
 * likely to reach for it.
 */
create or replace function public.guard_exam_setup_locked()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_exam   uuid;
  v_status text;
begin
  -- `exam_activities` reaches its exam through the subject map; the map holds
  -- `exam_id` itself.
  if tg_table_name = 'exam_activities' then
    select m.exam_id into v_exam
      from public.exam_subject_maps m
     where m.id = coalesce(new.subject_map_id, old.subject_map_id);
  else
    v_exam := coalesce(new.exam_id, old.exam_id);
  end if;

  select e.status into v_status from public.exams e where e.id = v_exam;

  if v_status in ('locked', 'published') then
    raise exception
      'This assessment is % — its subjects and columns cannot be changed', v_status
      using hint = 'Re-open it for marks first. Everything already printed was drawn from this setup.';
  end if;

  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_subject_maps_locked on public.exam_subject_maps;
create trigger trg_exam_subject_maps_locked
  before insert or update or delete on public.exam_subject_maps
  for each row execute function public.guard_exam_setup_locked();

drop trigger if exists trg_exam_activities_locked on public.exam_activities;
create trigger trg_exam_activities_locked
  before insert or update or delete on public.exam_activities
  for each row execute function public.guard_exam_setup_locked();

notify pgrst, 'reload schema';

-- =============================================================================
-- Self-verification.
--
-- Builds a small assessment, marks it, and proves each guard fires — then
-- clears the marks and proves the delete is allowed again, because a guard that
-- refuses for ever is not a guard, it is a leak.
-- =============================================================================

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_subject uuid;
  v_alloc   uuid;
  v_exam    uuid;
  v_map     uuid;
  v_act     uuid;
  v_marks   int;
begin
  select id into v_school from public.schools order by created_at limit 1;
  select id into v_session from public.academic_sessions
    where school_id = v_school order by start_date desc limit 1;
  select id into v_class from public.classes
    where academic_session_id = v_session order by sort_order limit 1;
  select id into v_student from public.students where school_id = v_school limit 1;

  if v_school is null or v_session is null or v_class is null or v_student is null then
    raise notice '0327: not enough fixture data — guards created, behaviour unverified';
    return;
  end if;

  insert into public.subjects (school_id, name, code, subject_type)
  values (v_school, '0327 verification', 'V327', 'core') returning id into v_subject;

  insert into public.class_subjects (school_id, academic_session_id, class_id, subject_id)
  values (v_school, v_session, v_class, v_subject) returning id into v_alloc;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0327 verification exam', 'open') returning id into v_exam;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id, sort_order)
  values (v_school, v_exam, v_alloc, 0) returning id into v_map;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Written', 1, 100) returning id into v_act;

  ---------------------------------------------------------------------------
  -- With no marks, the column can still be removed. Setup stays editable.
  ---------------------------------------------------------------------------
  delete from public.exam_activities where id = v_act;
  if exists (select 1 from public.exam_activities where id = v_act) then
    raise exception '0327: an unmarked column could not be removed';
  end if;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Written', 1, 100) returning id into v_act;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_act, v_student, v_map, v_exam, 100, 76);

  ---------------------------------------------------------------------------
  -- Now it cannot, and neither can the subject above it.
  ---------------------------------------------------------------------------
  begin
    delete from public.exam_activities where id = v_act;
    raise exception '0327: a column with marks was deleted';
  exception
    when others then
      if position('already has' in sqlerrm) = 0 then
        raise exception '0327: expected the column guard, got: %', sqlerrm;
      end if;
  end;

  begin
    delete from public.exam_subject_maps where id = v_map;
    raise exception '0327: a subject with marks was removed from the assessment';
  exception
    when others then
      if position('already has' in sqlerrm) = 0 then
        raise exception '0327: expected the subject guard, got: %', sqlerrm;
      end if;
  end;

  -- The mark itself survived both attempts. This is the whole point.
  select count(*) into v_marks from public.exam_activity_marks where activity_id = v_act;
  if v_marks <> 1 then
    raise exception '0327: the mark did not survive, found %', v_marks;
  end if;

  ---------------------------------------------------------------------------
  -- A locked assessment refuses structural change even with no marks in the
  -- way, and allows it again once re-opened.
  ---------------------------------------------------------------------------
  delete from public.exam_activity_marks where activity_id = v_act;
  update public.exams set status = 'locked' where id = v_exam;

  begin
    update public.exam_activities set max_marks = 50 where id = v_act;
    raise exception '0327: a locked assessment let its columns change';
  exception
    when others then
      if position('cannot be changed' in sqlerrm) = 0 then
        raise exception '0327: expected the lock guard, got: %', sqlerrm;
      end if;
  end;

  update public.exams set status = 'open' where id = v_exam;
  update public.exam_activities set max_marks = 50 where id = v_act;

  if (select max_marks from public.exam_activities where id = v_act) <> 50 then
    raise exception '0327: re-opening did not restore editing';
  end if;

  ---------------------------------------------------------------------------
  -- Undo. Marks are gone, so the cascade is free to run.
  ---------------------------------------------------------------------------
  delete from public.exams where id = v_exam;
  delete from public.class_subjects where id = v_alloc;
  delete from public.subjects where id = v_subject;

  raise notice '0327: verified — unmarked setup edits freely, marked columns and subjects refuse deletion, marks survive, a locked assessment refuses structural change and re-opening restores it';
end $$;

notify pgrst, 'reload schema';
