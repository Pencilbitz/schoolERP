-- =============================================================================
-- 0105 — MARK ENTRY: the activity mark, the roll-up, and the approval workflow.
--
-- EX-2 of docs/architecture/17-examination-module.md. 0104 said what an
-- assessment is made of; this is where numbers arrive.
--
-- ── Why there are two mark tables and only one place to read a mark ────────
-- 0071's `exam_marks` is a mark for a SUBJECT. §2.4 makes the ACTIVITY the
-- thing a teacher keys — Written 80, Oral 10, Project 10 — so the atom moves
-- down a level. Rather than migrate every existing mark, `exam_marks` is
-- repurposed as the subject-level ROLL-UP:
--
--   * a subject with no activities is keyed straight into `exam_marks`, exactly
--     as it was before this migration existed  (source = 'manual')
--   * a subject with activities is keyed into `exam_activity_marks`, and the
--     engine below writes the subject total back into `exam_marks`
--                                                    (source = 'computed')
--
-- Report cards, rank, pass/fail and the dashboards keep reading `exam_marks`
-- and never learn which of the two produced the number. That is the whole
-- point: one place a subject total can be read from, so two screens cannot
-- disagree about a child's result.
--
-- ── Why absent and exempt are different ───────────────────────────────────
-- §4.1 asks for both. They are not decoration:
--   absent — sat nothing, scores nothing. Counts in the denominator, because a
--            missed paper is marks the child did not get.
--   exempt — excused. Comes OUT of the denominator, so the subject is marked
--            out of less rather than the child being punished for an exemption.
-- A component with no row at all is "not keyed yet" and is also out of the
-- denominator — otherwise a half-entered class shows every child failing.
--
-- ── Why the roll-up row is DELETED rather than zeroed ─────────────────────
-- If every included activity is exempt or unkeyed, the denominator is zero.
-- `exam_marks.max_marks > 0` is a constraint worth keeping, and "out of 0" is
-- not a result. So the engine removes the roll-up instead of inventing one.
--
-- ── Why `custom` computes nothing ─────────────────────────────────────────
-- There is no safe expression evaluator in this database, and inventing one
-- inside a trigger is how a school ends up with a report card nobody can
-- explain. `sum`, `weighted_average` and `best_of` are implemented here;
-- `custom` deliberately leaves the roll-up unwritten, and the entry screen says
-- so, which is honest. It lands with the rank engine in EX-3.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. `exam_marks` grows a second lineage                                     */
/* -------------------------------------------------------------------------- */

alter table public.exam_marks
  add column if not exists subject_map_id uuid
    references public.exam_subject_maps(id) on delete cascade;

alter table public.exam_marks
  add column if not exists source text not null default 'manual';

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'exam_marks_source_check') then
    alter table public.exam_marks add constraint exam_marks_source_check
      check (source in ('manual', 'computed'));
  end if;
end $$;

-- A computed roll-up has no `class_subjects` row behind it: the mapping (0104)
-- is what says this class examines this subject, not the timetable.
alter table public.exam_marks alter column class_subject_id drop not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'exam_marks_has_a_subject'
  ) then
    alter table public.exam_marks add constraint exam_marks_has_a_subject
      check (class_subject_id is not null or subject_map_id is not null);
  end if;
end $$;

-- 0071's `unique (exam_id, student_id, class_subject_id)` no longer covers the
-- computed rows, because a null column makes every row distinct. This does.
create unique index if not exists uq_exam_marks_computed
  on public.exam_marks (exam_id, student_id, subject_map_id)
  where subject_map_id is not null;

create index if not exists idx_exam_marks_map on public.exam_marks (subject_map_id);

/* -------------------------------------------------------------------------- */
/* 2. The activity mark                                                       */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_activity_marks (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  activity_id    uuid not null references public.exam_activities(id) on delete cascade,
  student_id     uuid not null references public.students(id) on delete cascade,

  -- Denormalised from the activity so a class's marks, the lock guard and the
  -- roll-up can all be found without three joins.
  subject_map_id uuid not null references public.exam_subject_maps(id) on delete cascade,
  exam_id        uuid not null references public.exams(id) on delete cascade,

  -- Scope columns, filled by trigger from the child's record. Same shape as
  -- `exam_marks`, so `iam.scope_map` narrows both the same way.
  class_id       uuid references public.classes(id) on delete set null,
  section_id     uuid references public.sections(id) on delete set null,

  /**
   * Frozen at entry, for 0071's reason: a school that changes the Written paper
   * from 80 to 70 in April must not turn last term's 76 into 76-out-of-70 on a
   * report card already sent home.
   */
  max_marks      numeric(6, 2) not null check (max_marks > 0),

  marks_obtained numeric(6, 2) check (marks_obtained >= 0),

  /**
   * present — sat it. A null mark here means "not keyed yet".
   * absent  — did not sit it. Scores nothing, still counted in the total.
   * exempt  — excused. Comes out of the total altogether.
   */
  presence       text not null default 'present'
                   check (presence in ('present', 'absent', 'exempt')),

  remark         text,
  entered_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (activity_id, student_id),

  constraint exam_activity_marks_within_max
    check (marks_obtained is null or marks_obtained <= max_marks),

  -- A child who was away or excused has no mark, and a mark means they sat it.
  constraint exam_activity_marks_flag_has_no_mark
    check (presence = 'present' or marks_obtained is null)
);

create index if not exists idx_exam_activity_marks_map
  on public.exam_activity_marks (subject_map_id, section_id);
create index if not exists idx_exam_activity_marks_student
  on public.exam_activity_marks (student_id, exam_id);

drop trigger if exists trg_exam_activity_marks_touch on public.exam_activity_marks;
create trigger trg_exam_activity_marks_touch before update on public.exam_activity_marks
  for each row execute function public.touch_updated_at();

/**
 * The class and section a mark belongs to, and the map and exam it hangs off.
 *
 * Filled here rather than trusted from the payload: an entry screen that posts
 * its own `section_id` can post the wrong one, and every row-level grant in
 * this product resolves against that column.
 */
create or replace function public.sync_exam_activity_mark_scope()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  select a.subject_map_id into new.subject_map_id
    from public.exam_activities a where a.id = new.activity_id;

  select m.exam_id into new.exam_id
    from public.exam_subject_maps m where m.id = new.subject_map_id;

  select s.class_id, s.section_id into new.class_id, new.section_id
    from public.students s where s.id = new.student_id;

  return new;
end $$;

-- ── Why this trigger is numbered ───────────────────────────────────────────
-- Postgres fires same-timing triggers in NAME order, and the lock guard below
-- reads `exam_id` and `section_id` — the columns this one fills. Named
-- `_1_scope` and `_2_lock` so the order is declared rather than inherited from
-- the accident that `l` sorts before `s`.
drop trigger if exists trg_exam_activity_marks_scope on public.exam_activity_marks;
drop trigger if exists trg_exam_activity_marks_1_scope on public.exam_activity_marks;
create trigger trg_exam_activity_marks_1_scope
  before insert or update of activity_id, student_id on public.exam_activity_marks
  for each row execute function public.sync_exam_activity_mark_scope();

/* -------------------------------------------------------------------------- */
/* 3. The approval batch — §4.3                                               */
/*                                                                            */
/* One row per subject-map per section: "Grade 5A's Mathematics marks for the  */
/* Mid Term". That is the unit a subject teacher submits and a class teacher   */
/* approves, and it is the unit that locks.                                    */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_mark_batches (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  exam_id        uuid not null references public.exams(id) on delete cascade,
  subject_map_id uuid not null references public.exam_subject_maps(id) on delete cascade,

  -- Null means the whole class, for a subject not split by section.
  class_id       uuid references public.classes(id) on delete set null,
  section_id     uuid references public.sections(id) on delete cascade,

  /**
   * draft     — being keyed; editable
   * submitted — with the reviewer; still editable by the reviewer, not the
   *             teacher, which the app enforces (the database only knows the
   *             marks are not yet frozen)
   * sent_back — returned with a remark; editable again
   * approved  — checked. FROZEN: the guard below refuses every write
   * locked    — approved and explicitly locked; identical to the entry guard,
   *             kept distinct so a report can tell "signed off" from "sealed"
   */
  status         text not null default 'draft'
                   check (status in ('draft', 'submitted', 'sent_back', 'approved', 'locked')),

  submitted_by   uuid references public.profiles(id) on delete set null,
  submitted_at   timestamptz,
  reviewed_by    uuid references public.profiles(id) on delete set null,
  reviewed_at    timestamptz,
  review_note    text,
  unlocked_by    uuid references public.profiles(id) on delete set null,
  unlocked_at    timestamptz,
  unlock_reason  text,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

-- One batch per subject-map per section, and one for the sectionless case.
-- Two partial indexes rather than `nulls not distinct`, so the intent is
-- readable and the constraint does not depend on a Postgres 15 nicety.
create unique index if not exists uq_exam_mark_batches_section
  on public.exam_mark_batches (subject_map_id, section_id) where section_id is not null;
create unique index if not exists uq_exam_mark_batches_whole_class
  on public.exam_mark_batches (subject_map_id) where section_id is null;

create index if not exists idx_exam_mark_batches_exam
  on public.exam_mark_batches (exam_id, status);

drop trigger if exists trg_exam_mark_batches_touch on public.exam_mark_batches;
create trigger trg_exam_mark_batches_touch before update on public.exam_mark_batches
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. Marks stop moving when they have been checked                           */
/*                                                                            */
/* 0071 put this in the database for the exam as a whole, because "the marks   */
/* were checked and then changed" is the one accusation a school cannot answer */
/* without it. The batch is the finer-grained version of the same promise.     */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_batch_status(p_map_id uuid, p_section_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select b.status
    from public.exam_mark_batches b
   where b.subject_map_id = p_map_id
     and (b.section_id = p_section_id or b.section_id is null)
   order by (b.section_id is not null) desc
   limit 1
$$;

revoke all on function public.exam_batch_status(uuid, uuid) from public, anon;
grant execute on function public.exam_batch_status(uuid, uuid) to authenticated;

create or replace function public.guard_exam_activity_marks_locked()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_row    public.exam_activity_marks%rowtype := coalesce(new, old);
  v_exam   text;
  v_batch  text;
begin
  select e.status into v_exam from public.exams e where e.id = v_row.exam_id;

  if v_exam in ('locked', 'published') then
    raise exception
      'Marks for this exam are % and cannot be changed. Re-open the exam first.', v_exam;
  end if;
  if v_exam = 'draft' then
    raise exception
      'This exam is still a draft. Open it for marks before entering any.';
  end if;

  v_batch := public.exam_batch_status(v_row.subject_map_id, v_row.section_id);

  if v_batch in ('approved', 'locked') then
    raise exception
      'These marks have been approved and are locked. They must be unlocked before they can change.';
  end if;

  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_activity_marks_lock on public.exam_activity_marks;
drop trigger if exists trg_exam_activity_marks_2_lock on public.exam_activity_marks;
create trigger trg_exam_activity_marks_2_lock
  before insert or update or delete on public.exam_activity_marks
  for each row execute function public.guard_exam_activity_marks_locked();

/* -------------------------------------------------------------------------- */
/* 5. The calculation engine — §3.3                                           */
/* -------------------------------------------------------------------------- */

/**
 * Recompute one child's total in one mapped subject, and write it to
 * `exam_marks`.
 *
 * Conversion (§2.4) is applied first: an activity out of 100 that converts to
 * 20 contributes `mark * 20 / 100`, and 20 to the denominator. An activity with
 * no conversion contributes its raw mark and its own max.
 *
 * The roll-up row is REPLACED, never accumulated, so re-running this is safe —
 * which matters, because it runs on every keystroke's save.
 */
create or replace function public.exam_recalc_subject(p_map_id uuid, p_student_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m            public.exam_subject_maps%rowtype;
  v_total      numeric := 0;
  v_out_of     numeric := 0;
  v_all_absent boolean := true;
  v_counted    int := 0;
begin
  select * into m from public.exam_subject_maps where id = p_map_id;
  -- The map is gone: this is the cascade from removing a subject, and there is
  -- nothing left to total.
  if not found then
    delete from public.exam_marks
     where subject_map_id = p_map_id and student_id = p_student_id;
    return;
  end if;

  -- No safe evaluator, so no answer. See the header.
  if m.calc_method = 'custom' then
    return;
  end if;

  with scored as (
    select
      a.id,
      -- What this component is worth once conversion is applied.
      coalesce(a.converts_to, a.max_marks)                                   as weight,
      case
        when am.presence = 'exempt' then null
        when am.presence = 'absent' then 0
        when am.marks_obtained is null then null
        else am.marks_obtained * coalesce(a.converts_to, a.max_marks) / a.max_marks
      end                                                                    as value,
      am.presence
      from public.exam_activities a
      left join public.exam_activity_marks am
        on am.activity_id = a.id and am.student_id = p_student_id
     where a.subject_map_id = p_map_id
       and a.calc_included
  ),
  -- best_of takes the N best scores; the denominator is the N LARGEST weights,
  -- which is the same number for every child in the class. A per-child
  -- denominator would mean two children marked out of different totals.
  ranked as (
    select *, row_number() over (order by value desc nulls last) as by_value,
              row_number() over (order by weight desc)           as by_weight
      from scored
  )
  select
    coalesce(sum(value) filter (
      where m.calc_method <> 'best_of' or by_value <= m.best_of_n), 0),
    coalesce(sum(weight) filter (
      where value is not null and (m.calc_method <> 'best_of' or by_weight <= m.best_of_n)), 0),
    bool_and(presence = 'absent') filter (where value is not null),
    count(*) filter (where value is not null)
    into v_total, v_out_of, v_all_absent, v_counted
    from ranked;

  -- Nothing keyed, or everything excused: there is no result to state.
  if v_out_of is null or v_out_of <= 0 or v_counted = 0 then
    delete from public.exam_marks
     where subject_map_id = p_map_id and student_id = p_student_id;
    return;
  end if;

  -- A weighted average is reported out of 100 rather than out of the paper.
  if m.calc_method = 'weighted_average' then
    v_total  := round(v_total * 100 / v_out_of, 2);
    v_out_of := 100;
  end if;

  insert into public.exam_marks (
    school_id, exam_id, student_id, subject_map_id, class_subject_id,
    class_id, section_id, max_marks, pass_marks, marks_obtained, is_absent, source
  )
  select
    m.school_id, m.exam_id, p_student_id, m.id, null,
    s.class_id, s.section_id,
    round(v_out_of, 2), m.pass_marks,
    case when coalesce(v_all_absent, false) then null else round(v_total, 2) end,
    coalesce(v_all_absent, false),
    'computed'
    from public.students s where s.id = p_student_id
  on conflict (exam_id, student_id, subject_map_id) where subject_map_id is not null
  do update set
    max_marks      = excluded.max_marks,
    pass_marks     = excluded.pass_marks,
    marks_obtained = excluded.marks_obtained,
    is_absent      = excluded.is_absent,
    class_id       = excluded.class_id,
    section_id     = excluded.section_id,
    source         = 'computed';
end $$;

revoke all on function public.exam_recalc_subject(uuid, uuid) from public, anon;
grant execute on function public.exam_recalc_subject(uuid, uuid) to authenticated;

/**
 * §3.3: "recalculation is automatic whenever an activity mark is edited".
 *
 * Row-level rather than statement-level because the recalculation is scoped to
 * one child in one subject — keying a class of 40 runs 40 small totals, not one
 * pass over the school.
 */
create or replace function public.exam_activity_marks_recalc()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.exam_recalc_subject(
    coalesce(new.subject_map_id, old.subject_map_id),
    coalesce(new.student_id, old.student_id));
  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_activity_marks_recalc on public.exam_activity_marks;
create trigger trg_exam_activity_marks_recalc
  after insert or update or delete on public.exam_activity_marks
  for each row execute function public.exam_activity_marks_recalc();

/**
 * Changing the shape of a subject changes every total under it — a max mark
 * corrected from 80 to 100, an activity taken out of the calculation, the
 * method switched from sum to best-of-3. Recomputed for the whole map rather
 * than left stale until somebody edits a mark.
 */
create or replace function public.exam_recalc_map(p_map_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_student uuid;
  v_count   int := 0;
begin
  for v_student in
    select distinct am.student_id
      from public.exam_activity_marks am
     where am.subject_map_id = p_map_id
  loop
    perform public.exam_recalc_subject(p_map_id, v_student);
    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

revoke all on function public.exam_recalc_map(uuid) from public, anon;
grant execute on function public.exam_recalc_map(uuid) to authenticated;

create or replace function public.exam_activities_recalc()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform public.exam_recalc_map(coalesce(new.subject_map_id, old.subject_map_id));
  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_activities_recalc on public.exam_activities;
create trigger trg_exam_activities_recalc
  after insert or update or delete on public.exam_activities
  for each row execute function public.exam_activities_recalc();

drop trigger if exists trg_exam_subject_maps_recalc on public.exam_subject_maps;
create trigger trg_exam_subject_maps_recalc
  after update of calc_method, best_of_n, pass_marks on public.exam_subject_maps
  for each row execute function public.exam_activities_recalc();

/* -------------------------------------------------------------------------- */
/* 6. The audit trail — §4.3 and §7's Audit Log Report                        */
/*                                                                            */
/* 0011's `audit_logs` already exists and is append-only. Its action list is   */
/* widened rather than a second trail being invented, so one report can show   */
/* every mark edit, approval, unlock and publish in one list.                  */
/* -------------------------------------------------------------------------- */

alter table public.audit_logs drop constraint if exists audit_logs_action_check;

alter table public.audit_logs
  add constraint audit_logs_action_check
  check (action in ('create', 'update', 'delete', 'restore', 'approve', 'reject',
                    'submit', 'lock', 'unlock', 'publish', 'unpublish'));

do $$
begin
  if exists (
    select 1 from unnest(array['create', 'update', 'delete', 'restore', 'approve', 'reject']) as v(a)
     where pg_get_constraintdef(
             (select oid from pg_constraint where conname = 'audit_logs_action_check')
           ) not like '%''' || v.a || '''%'
  ) then
    raise exception '0105: an existing audit action was dropped from the constraint';
  end if;
end $$;

/* -------------------------------------------------------------------------- */
/* 7. Row-level security                                                      */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('exam_activity_marks', 'academics.exams', null, null, 'class_id', 'section_id', null, null,
   'Narrowed exactly like exam_marks — a teacher who may see a child''s subject total may see the components it was built from.'),
  ('exam_mark_batches', 'academics.exams', null, null, 'class_id', 'section_id', null, null,
   'The submit/approve unit follows the class and section whose marks it holds.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('exam_activity_marks', 'exams');
select public.apply_tenant_rls('exam_mark_batches', 'exams');

/* -------------------------------------------------------------------------- */
/* 8. Verification — by round trip                                            */
/*                                                                            */
/* Every claim this migration makes is performed, asserted and undone: the     */
/* roll-up appears, conversion is applied, exempt leaves the denominator,      */
/* absent stays in it, and an approved batch refuses a write.                  */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_exam    uuid;
  v_subject uuid;
  v_map     uuid;
  v_written uuid;
  v_oral    uuid;
  v_mark    public.exam_marks%rowtype;
  v_blocked boolean := false;
begin
  select s.id into v_school from public.schools s limit 1;
  select a.id into v_session from public.academic_sessions a where a.school_id = v_school limit 1;
  select c.id into v_class from public.classes c where c.school_id = v_school limit 1;
  select st.id into v_student
    from public.students st where st.school_id = v_school and st.class_id = v_class limit 1;

  if v_school is null or v_session is null or v_class is null or v_student is null then
    raise notice '0105: no school, session, class or student to verify against; structure only';
    return;
  end if;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0105 verification exam', 'open')
  returning id into v_exam;

  insert into public.exam_subjects (school_id, name, code)
  values (v_school, '0105 verification subject', 'V0105')
  returning id into v_subject;

  insert into public.exam_subject_maps (school_id, exam_id, exam_subject_id, class_id)
  values (v_school, v_exam, v_subject, v_class)
  returning id into v_map;

  -- Written is out of 100 but worth 20; Oral is out of 10 and worth 10.
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  values (v_school, v_map, 'Written', 1, 100, 20)
  returning id into v_written;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 10)
  returning id into v_oral;

  ---------------------------------------------------------------------------
  -- Conversion: 80/100 scaled to 20 is 16, plus 8/10, out of 30.
  ---------------------------------------------------------------------------
  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_written, v_student, v_map, v_exam, 100, 80),
         (v_school, v_oral,    v_student, v_map, v_exam, 10, 8);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if not found then
    raise exception '0105: no roll-up was written';
  end if;
  if v_mark.max_marks <> 30 then
    raise exception '0105: the roll-up is out of % rather than 30', v_mark.max_marks;
  end if;
  if v_mark.marks_obtained <> 24 then
    raise exception '0105: conversion was not applied (got % rather than 24)', v_mark.marks_obtained;
  end if;
  if v_mark.source <> 'computed' then
    raise exception '0105: the roll-up is not marked computed';
  end if;

  ---------------------------------------------------------------------------
  -- Exempt leaves the denominator: 16 out of 20.
  ---------------------------------------------------------------------------
  update public.exam_activity_marks
     set presence = 'exempt', marks_obtained = null
   where activity_id = v_oral and student_id = v_student;

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if v_mark.max_marks <> 20 or v_mark.marks_obtained <> 16 then
    raise exception '0105: exempt did not leave the denominator (% out of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  ---------------------------------------------------------------------------
  -- Absent stays in it: 16 out of 30, not 16 out of 20.
  ---------------------------------------------------------------------------
  update public.exam_activity_marks
     set presence = 'absent'
   where activity_id = v_oral and student_id = v_student;

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if v_mark.max_marks <> 30 or v_mark.marks_obtained <> 16 then
    raise exception '0105: absent left the denominator (% out of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  ---------------------------------------------------------------------------
  -- Changing the shape of the subject re-totals what is already there.
  ---------------------------------------------------------------------------
  update public.exam_activities set calc_included = false where id = v_oral;

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if v_mark.max_marks <> 20 then
    raise exception '0105: excluding an activity did not re-total (out of %)', v_mark.max_marks;
  end if;

  ---------------------------------------------------------------------------
  -- An approved batch refuses a write.
  ---------------------------------------------------------------------------
  insert into public.exam_mark_batches
    (school_id, exam_id, subject_map_id, class_id, status)
  values (v_school, v_exam, v_map, v_class, 'approved');

  begin
    update public.exam_activity_marks set marks_obtained = 90
     where activity_id = v_written and student_id = v_student;
  exception when others then
    v_blocked := true;
  end;

  if not v_blocked then
    raise exception '0105: an approved batch accepted a change';
  end if;

  -- ... and releasing it lets the correction through, or an unlock would be
  -- a button that does nothing.
  update public.exam_mark_batches set status = 'draft' where subject_map_id = v_map;
  update public.exam_activity_marks set marks_obtained = 90
   where activity_id = v_written and student_id = v_student;

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;
  if v_mark.marks_obtained <> 18 then
    raise exception '0105: the correction did not re-total (got %)', v_mark.marks_obtained;
  end if;

  ---------------------------------------------------------------------------
  -- Undo. The exam cascades the map, its activities, their marks and the
  -- batch; the roll-up must go with them.
  ---------------------------------------------------------------------------
  delete from public.exams where id = v_exam;
  delete from public.exam_subjects where id = v_subject;

  if exists (select 1 from public.exam_marks where subject_map_id = v_map) then
    raise exception '0105: a roll-up outlived the exam it belonged to';
  end if;

  raise notice '0105: verified — roll-up, conversion, exempt, absent, re-total, batch lock';
end $$;

notify pgrst, 'reload schema';
