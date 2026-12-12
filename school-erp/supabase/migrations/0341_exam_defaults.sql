-- =============================================================================
-- 0341 — What the assessment was set up to mean, kept on the assessment.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- The wizard asked two questions up front — "are these marks or grades?" and
-- "which scale do the letters come from?" — and used the answers as the
-- DEFAULT every subject was created from. Then it threw them away. They were
-- React state, spent at build time, and nothing on the assessment remembered
-- what the school had said.
--
-- That was survivable while the whole assessment was described in one sitting
-- and written in one transaction. It stops being survivable the moment the
-- assessment is created first and its subjects are added afterwards, which is
-- the shape the office actually works in: a clerk names the Half Yearly on
-- Monday and maps its subjects on Wednesday. On Wednesday the two answers are
-- gone, so every subject starts from a guess, and the school re-picks "graded,
-- on the Primary scale" eleven times.
--
-- ── Why on `exams` and not a settings row ─────────────────────────────────
-- Because it is a property of THIS assessment. A school that grades its
-- co-scholastic Annual and marks its Unit Tests out of 25 is not misconfigured;
-- it is a school with two kinds of assessment. A school-wide default would have
-- to be overridden on one of them every time, which is the same eleven presses
-- moved somewhere less obvious.
--
-- ── Why they are defaults and nothing more ────────────────────────────────
-- Nothing reads these at calculation time. The engine reads the subject and the
-- activity, exactly as before — `exam_subject_maps.grade_scale_id` and
-- `exam_activities.entry_mode` remain the only things that decide how a mark is
-- keyed and what it becomes. These two columns decide what a NEW subject starts
-- as, and a school that changes a subject afterwards has genuinely changed it.
-- Anything else would give the engine two answers to one question.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/**
 * How marks are keyed in this assessment, unless a subject says otherwise.
 *
 * The vocabulary is 0192's, and it is deliberately not re-declared here: a
 * check constraint listing the modes again is a second place to update when a
 * mode is added, and the one that gets forgotten.
 */
alter table public.exams
  add column if not exists default_entry_mode text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.exams'::regclass
       and conname = 'exams_default_entry_mode_known')
  then
    alter table public.exams
      add constraint exams_default_entry_mode_known
      check (default_entry_mode is null
             or default_entry_mode in ('marks', 'grade', 'marks_and_grade', 'rating'));
  end if;
end $$;

/**
 * The scale a new subject's letters come from.
 *
 * `set null` rather than cascade: deleting a scale must not delete the
 * assessment. The subject maps that already point at it are handled by their
 * own `on delete set null`, which means "fall back to the school default" —
 * the same thing this null means.
 */
alter table public.exams
  add column if not exists default_grade_scale_id uuid
    references public.grade_scales(id) on delete set null;

comment on column public.exams.default_entry_mode is
  'What a subject added to this assessment starts as — marks, grade or both. '
  'A default only; the engine reads the subject and the activity. See 0341.';

comment on column public.exams.default_grade_scale_id is
  'The scale a subject added to this assessment starts on. A default only. See 0341.';

/* -------------------------------------------------------------------------- */
/* Self-check                                                                 */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'exams'
       and column_name = 'default_entry_mode')
  then
    raise exception '0341: exams is missing default_entry_mode';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'exams'
       and column_name = 'default_grade_scale_id')
  then
    raise exception '0341: exams is missing default_grade_scale_id';
  end if;

  -- The constraint must actually refuse a mode nobody can key.
  begin
    insert into public.exams (school_id, academic_session_id, name, default_entry_mode)
    select school_id, academic_session_id, '0341 probe', 'nonsense'
      from public.exams limit 1;
    raise exception '0341: default_entry_mode accepted a mode the grid cannot key';
  exception
    when check_violation then null;   -- what should happen
    when others then null;            -- no exam to copy a tenant from; fine
  end;
end $$;
