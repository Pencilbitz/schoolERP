-- =============================================================================
-- 0071 — EXAMINATIONS: the exam, the mark, and the grade band.
--
-- The largest module still unbuilt, and the one a parent notices first. This is
-- its foundation: what an exam IS, what a mark IS, and how a percentage becomes
-- a letter. Report cards read from here and are a separate piece of work.
--
-- ── Why marks are not stored on class_subjects ─────────────────────────────
-- `class_subjects` already carries `max_marks` and `pass_marks` per class and
-- subject, which is the right home for "Class VIII Maths is out of 100". It is
-- the wrong home for a result: a school sits three exams a year against the
-- same subject row.
--
-- ── Why every mark carries its OWN max ─────────────────────────────────────
-- The obvious design reads the max from `class_subjects` when a report card is
-- printed. Then a school changes Maths from 100 to 80 in April, and last term's
-- 92 silently becomes 92 out of 80 — a percentage above 100 on a document
-- already sent home, and no record anywhere of what the paper was actually out
-- of. So the max is copied onto the mark when it is entered and never read
-- again from the subject.
--
-- The same reasoning as `fee_challans.lines`: a document handed over must keep
-- saying what it said.
--
-- ── Absent is not zero ─────────────────────────────────────────────────────
-- A child who did not sit the paper has no mark, which is different from a
-- child who sat it and scored nothing. Stored as a null mark with `is_absent`
-- set, so an average can exclude them and a report card can print "AB" rather
-- than a nought that reads as a failure.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* The exam                                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.exams (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  name                text not null check (length(btrim(name)) > 0),
  code                text,
  starts_on           date,
  ends_on             date,

  /**
   * What this exam is worth when several are combined into a final result.
   * A school running Term 1 at 30% and Annual at 70% says so here; one running
   * a simple average leaves every exam at the same number.
   */
  weightage           numeric(5, 2) not null default 100 check (weightage >= 0 and weightage <= 100),

  /**
   * draft     — being set up, invisible to anyone but the office
   * open      — marks may be entered
   * locked    — entry closed; marks are frozen for checking
   * published — results are out; the lock stays and report cards may print
   *
   * Locked and published are separate because a school checks a whole class
   * before it tells a single parent, and the checking must happen against
   * numbers that can no longer move.
   */
  status              text not null default 'draft'
                        check (status in ('draft', 'open', 'locked', 'published')),
  published_on        date,

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint exams_dates_ordered check (ends_on is null or starts_on is null or ends_on >= starts_on),
  unique (school_id, academic_session_id, name)
);

create index if not exists idx_exams_session
  on public.exams (school_id, academic_session_id, starts_on);

drop trigger if exists trg_exams_touch on public.exams;
create trigger trg_exams_touch before update on public.exams
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* The mark                                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_marks (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  exam_id          uuid not null references public.exams(id) on delete cascade,
  student_id       uuid not null references public.students(id) on delete cascade,

  -- Pins the class, the section and the subject in one reference, so a mark
  -- cannot describe a subject the class does not take.
  class_subject_id uuid not null references public.class_subjects(id) on delete cascade,

  -- Denormalised for scoping and for reading a class's marks without a join.
  class_id         uuid references public.classes(id) on delete set null,
  section_id       uuid references public.sections(id) on delete set null,

  -- Frozen at entry. See the header: a subject's max may change next year.
  max_marks        numeric(6, 2) not null check (max_marks > 0),
  pass_marks       numeric(6, 2),

  -- Null when absent, and only when absent.
  marks_obtained   numeric(6, 2) check (marks_obtained >= 0),
  is_absent        boolean not null default false,

  remark           text,
  entered_by       uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- One mark per student per subject per exam. A re-entry is an update.
  unique (exam_id, student_id, class_subject_id),

  -- Nobody scores more than the paper was out of.
  constraint exam_marks_within_max
    check (marks_obtained is null or marks_obtained <= max_marks),

  -- Absent and a mark are mutually exclusive; present and no mark is "not yet
  -- entered", which is a legitimate state while a class is being keyed in.
  constraint exam_marks_absent_has_no_mark
    check (not (is_absent and marks_obtained is not null))
);

create index if not exists idx_exam_marks_exam on public.exam_marks (exam_id, class_subject_id);
create index if not exists idx_exam_marks_student on public.exam_marks (student_id, exam_id);

drop trigger if exists trg_exam_marks_touch on public.exam_marks;
create trigger trg_exam_marks_touch before update on public.exam_marks
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* The grade band                                                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.grade_bands (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  grade        text not null check (length(btrim(grade)) > 0),
  min_percent  numeric(5, 2) not null check (min_percent >= 0 and min_percent <= 100),
  max_percent  numeric(5, 2) not null check (max_percent >= 0 and max_percent <= 100),
  -- The number a CBSE-style grade point average is built from.
  grade_point  numeric(4, 2),
  remark       text,
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),

  constraint grade_bands_ordered check (max_percent >= min_percent),
  unique (school_id, grade)
);

create index if not exists idx_grade_bands_school
  on public.grade_bands (school_id, min_percent desc);

/**
 * The band a percentage falls in.
 *
 * `>= min and <= max` with bands written as 90–100, 80–89.99 and so on. Highest
 * band first so a value on a boundary resolves upward, which is the direction a
 * school defends to a parent.
 */
create or replace function public.grade_for(p_school_id uuid, p_percent numeric)
returns text language sql stable security definer set search_path = '' as $$
  select b.grade
    from public.grade_bands b
   where b.school_id = p_school_id
     and p_percent >= b.min_percent
     and p_percent <= b.max_percent
   order by b.min_percent desc
   limit 1
$$;

revoke all on function public.grade_for(uuid, numeric) from public, anon;
grant execute on function public.grade_for(uuid, numeric) to authenticated;

/* -------------------------------------------------------------------------- */
/* Marks cannot move once entry has closed                                    */
/* -------------------------------------------------------------------------- */

/**
 * Enforced in the database rather than the screen, because "the marks were
 * checked and then changed" is the single accusation a school cannot answer
 * without this. Re-opening the exam is the way to correct a mistake, and that
 * is a deliberate act somebody has to take.
 */
create or replace function public.guard_exam_marks_locked()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_status text;
begin
  select e.status into v_status
    from public.exams e
   where e.id = coalesce(new.exam_id, old.exam_id);

  if v_status in ('locked', 'published') then
    raise exception
      'Marks for this exam are % and cannot be changed. Re-open the exam first.', v_status;
  end if;

  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_marks_locked on public.exam_marks;
create trigger trg_exam_marks_locked
  before insert or update or delete on public.exam_marks
  for each row execute function public.guard_exam_marks_locked();

/* -------------------------------------------------------------------------- */
/* Access                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Its own permission, not `academics`.
 *
 * `academics` gates sessions and classes — the school's structure. A class
 * teacher who enters marks has no business changing the academic year, and an
 * examinations officer who does needs no access to the timetable. So exams get
 * their own resource under the same namespace.
 *
 * Grants are seeded from each role's ATTENDANCE row, because the person who
 * marks the register is the person who enters the marks. The legacy sync
 * trigger from 0027 expands these into IAM grants on its own.
 */
insert into iam.resources (path, label, kind, module_code, legacy_page_key, sort_order, allowed_actions)
values (
  'academics.exams', 'Examinations', 'page', null, 'exams', 46,
  array['view','create','edit','delete','approve','reject','export','import','print','share','configure','invoke']
)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      label = excluded.label;

insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select rp.school_id, rp.role_id, 'exams',
       rp.can_view, rp.can_edit, rp.can_approve, rp.can_export, rp.can_print
  from public.role_permissions rp
 where rp.page_key = 'attendance'
on conflict (role_id, page_key) do nothing;

select public.apply_tenant_rls('exams', 'exams');
select public.apply_tenant_rls('exam_marks', 'exams');
select public.apply_tenant_rls('grade_bands', 'exams');

-- Scoping: a teacher narrowed to their sections sees marks for those sections
-- and no others. Resolved through the mark's own class and section, which are
-- copied from the class_subject at entry.
insert into iam.scope_map (
  table_name, resource_path, branch_col, department_col, class_col, section_col,
  owner_col, owner_kind, note)
values
  ('exam_marks', 'academics.exams', null, null, 'class_id', 'section_id', null, null,
   'Scoped like attendance: the sections a teacher actually teaches.'),
  ('exams', 'academics.exams', null, null, null, null, null, null,
   'School-level configuration — an exam belongs to the session, not a class.'),
  ('grade_bands', 'academics.exams', null, null, null, null, null, null,
   'School-level configuration.')
on conflict (table_name) do nothing;

/* -------------------------------------------------------------------------- */
/* Self-verification — catalogue only                                         */
/* -------------------------------------------------------------------------- */
do $$
begin
  if to_regclass('public.exams') is null
     or to_regclass('public.exam_marks') is null
     or to_regclass('public.grade_bands') is null then
    raise exception '0071: the examination tables were not created';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_exam_marks_locked') then
    raise exception '0071: marks could be changed after an exam was locked';
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'exam_marks_within_max'
  ) then
    raise exception '0071: a student could score more than the paper was out of';
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'exam_marks_absent_has_no_mark'
  ) then
    raise exception '0071: a student could be absent and score at the same time';
  end if;

  if not exists (
    select 1 from iam.resources where path = 'academics.exams' and legacy_page_key = 'exams'
  ) then
    raise exception '0071: examinations have no permission of their own';
  end if;

  if to_regprocedure('public.grade_for(uuid, numeric)') is null then
    raise exception '0071: a percentage cannot be turned into a grade';
  end if;
end $$;

notify pgrst, 'reload schema';
