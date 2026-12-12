/*
 * 0368 — the level a holistic card is actually written at.
 *
 * ── What was missing ────────────────────────────────────────────────────────
 * The exam engine describes a child's work at two levels:
 *
 *     exam_subject_maps      the subject          →  `$!s1`
 *       exam_activities      a component of it    →  `$!s1_a1`   ("Listening")
 *
 * A holistic card needs a THIRD. Under "Listening" it does not print one mark;
 * it prints a list of statements, each graded on its own:
 *
 *     Listening
 *       Follows two-step instructions              A
 *       Listens without interrupting               B
 *       Recalls the sequence of a story            A
 *
 * Those statements are RUBRICS, and there was nowhere to put them. A real HPC
 * carries up to ten of them per activity and ten activities per subject, so a
 * subject page is a hundred rows of something this database could not hold —
 * and `$!gp1_es1_s1_a1_b1_gd` printed blank on every one.
 *
 * ── Why two tables and not a JSON column on the activity ────────────────────
 * Because the GRADE is per child. A rubric list on the activity would describe
 * what is asked; it would say nothing about what any child did, and the grades
 * would have to live somewhere anyway. Mirroring `exam_activities` /
 * `exam_activity_marks` means the scope trigger, the RLS shape and the
 * narrowing `iam.scope_map` performs all work the same way on the new tables as
 * on the ones beside them.
 *
 * ── Why a grade and not a mark ──────────────────────────────────────────────
 * A rubric is a judgement, not a score: "consistently", "with help", "not yet".
 * Every HPC cell in this position is a letter. Storing a number would mean
 * inventing a maximum for a statement that has none, and then totalling
 * something no school adds up.
 */

/* -------------------------------------------------------------------------- */
/* 1. The rubric — what is being judged                                       */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_rubrics (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  activity_id uuid not null references public.exam_activities(id) on delete cascade,

  /** The statement itself. "Follows two-step instructions." */
  name        text not null check (length(btrim(name)) > 0),

  /*
    Where it sits under its activity, and what `$!…_b<n>` counts. Same rule as
    `exam_activities.serial_no`: two rubrics under one activity may not claim
    the same place, or a card could not say which of them `b2` meant.
  */
  serial_no   int not null check (serial_no > 0),

  created_at  timestamptz not null default now(),

  unique (activity_id, serial_no)
);

create index if not exists exam_rubrics_activity_idx
  on public.exam_rubrics (activity_id, serial_no);

select public.apply_tenant_rls('exam_rubrics', 'exams');

/* -------------------------------------------------------------------------- */
/* 2. The grade — what one child did                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_rubric_grades (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  rubric_id      uuid not null references public.exam_rubrics(id) on delete cascade,
  student_id     uuid not null references public.students(id) on delete cascade,

  -- Denormalised from the rubric, exactly as `exam_activity_marks` does it, so
  -- a class's grades, the lock guard and the card can be found without walking
  -- back up three joins.
  activity_id    uuid not null references public.exam_activities(id) on delete cascade,
  subject_map_id uuid not null references public.exam_subject_maps(id) on delete cascade,
  exam_id        uuid not null references public.exams(id) on delete cascade,

  -- Scope columns, filled by trigger from the child's record. Same shape as
  -- `exam_marks` and `exam_activity_marks`, so `iam.scope_map` narrows all
  -- three identically.
  class_id       uuid references public.classes(id) on delete set null,
  section_id     uuid references public.sections(id) on delete set null,

  /*
    The judgement, as the school words it. Free text and not a foreign key onto
    a grade scale: a rubric scale is often "Yes / Partly / Not yet" rather than
    the A1–C2 bands the marks card totals into, and forcing the two to be the
    same table would make a school choose between a sensible report card and a
    sensible rubric.
  */
  grade          text check (grade is null or length(btrim(grade)) > 0),

  remark         text,
  entered_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (rubric_id, student_id)
);

create index if not exists exam_rubric_grades_card_idx
  on public.exam_rubric_grades (exam_id, student_id);

/* Scope, filled the same way and for the same reason as 0105's. */
create or replace function public.sync_exam_rubric_grade_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select r.activity_id into new.activity_id
    from public.exam_rubrics r where r.id = new.rubric_id;

  select a.subject_map_id into new.subject_map_id
    from public.exam_activities a where a.id = new.activity_id;

  select m.exam_id into new.exam_id
    from public.exam_subject_maps m where m.id = new.subject_map_id;

  select s.class_id, s.section_id into new.class_id, new.section_id
    from public.students s where s.id = new.student_id;

  return new;
end $$;

drop trigger if exists trg_exam_rubric_grades_1_scope on public.exam_rubric_grades;
create trigger trg_exam_rubric_grades_1_scope
  before insert or update of rubric_id, student_id on public.exam_rubric_grades
  for each row execute function public.sync_exam_rubric_grade_scope();

select public.apply_tenant_rls('exam_rubric_grades', 'exams');

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */
do $$
begin
  if not exists (
    select 1 from pg_trigger
    where tgname = 'trg_exam_rubric_grades_1_scope'
      and tgrelid = 'public.exam_rubric_grades'::regclass
  ) then
    raise exception '0368: the scope trigger did not attach — grades would be invisible to scoped users';
  end if;

  if not exists (
    select 1 from pg_indexes
    where schemaname = 'public' and indexname = 'exam_rubric_grades_card_idx'
  ) then
    raise exception '0368: the card index is missing — every report card would seq-scan the grades';
  end if;
end $$;
