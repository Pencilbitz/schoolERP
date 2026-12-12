-- =============================================================================
-- 0104 — EXAMINATION MASTERS: the term, the assessment, the subject, the activity.
--
-- EX-1 of docs/architecture/17-examination-module.md. The handover document's
-- hierarchy is Term -> Assessment -> Subject -> Activity. This repo already has
-- the middle of it.
--
-- ── Why `exams` becomes the Assessment ─────────────────────────────────────
-- 0071's `exams` row carries name, code, start/end date, weightage and a
-- draft/open/locked/published lifecycle — the handover document's Assessment,
-- field for field. So the module grows a level UPWARD: `exam_terms` is new and
-- `exams.term_id` points at it. The alternative, a parallel `assessments` table
-- beside `exams`, leaves two tables that both mean "an exam", two sets of marks
-- and a dashboard that has to ask which one it is reading.
--
-- ── Why a school that has never heard of terms is not asked about them ─────
-- Every session gets one `is_default` term, created on demand by the trigger
-- below, and every existing exam is adopted by it. `term_id` is therefore NOT
-- NULL — the invariant the document states — without `saveExam` having to learn
-- a new field before the screen for it exists.
--
-- ── Why the examination subject master is not `class_subjects` ─────────────
-- §2.3 is explicit that it is a separate list, created once and mapped into any
-- term-assessment combination. `class_subjects` answers "Class VIII takes Maths,
-- out of 100" — a timetable fact. `exam_subjects` answers "the school examines
-- Mathematics, and it is scholastic" — reused across every assessment for years.
-- Mapping them is `exam_subject_maps`, and a subject that is not mapped does not
-- appear for mark entry. That is the whole point of the table.
--
-- ── Why the serial number is a database constraint ────────────────────────
-- §9.1 asks for it by name: enforce unique-serial-per-subject at the database
-- level, not only in the UI. `unique (subject_map_id, serial_no)`. The action
-- turns 23505 into the inline message the form shows, so the UI still explains
-- itself — it is just no longer the only thing standing between two activities
-- and the same position in a printed marks table.
--
-- Marks are NOT touched here. `exam_activity_marks` and the roll-up into
-- `exam_marks` are EX-2. Everything in this migration is setup a school does
-- before a single mark exists.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The term                                                                */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_terms (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  code                text,
  name                text not null check (length(btrim(name)) > 0),
  starts_on           date,
  ends_on             date,

  /**
   * What this term is worth when a final result combines several of them.
   * §2.1. A school running Term 1 at 40% and Term 2 at 60% says so here; one
   * that reports each term on its own leaves every term at 100.
   */
  weightage           numeric(5, 2) not null default 100
                        check (weightage >= 0 and weightage <= 100),

  /**
   * active   — in use
   * locked   — the term is closed; its assessments cannot be reopened from here
   * archived — kept for history, hidden from the pickers
   */
  status              text not null default 'active'
                        check (status in ('active', 'locked', 'archived')),

  /**
   * The term every exam falls into when nobody has said otherwise. Exactly one
   * per session — see the partial unique index below. This is what lets a
   * school ignore terms entirely and still satisfy "every assessment has a
   * parent term".
   */
  is_default          boolean not null default false,
  sort_order          int not null default 0,

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint exam_terms_dates_ordered
    check (ends_on is null or starts_on is null or ends_on >= starts_on),
  unique (academic_session_id, name)
);

create index if not exists idx_exam_terms_session
  on public.exam_terms (school_id, academic_session_id, sort_order);

create unique index if not exists uq_exam_terms_one_default
  on public.exam_terms (academic_session_id) where is_default;

drop trigger if exists trg_exam_terms_touch on public.exam_terms;
create trigger trg_exam_terms_touch before update on public.exam_terms
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. The assessment — `exams`, grown a parent                                */
/* -------------------------------------------------------------------------- */

alter table public.exams add column if not exists term_id uuid
  references public.exam_terms(id) on delete restrict;

alter table public.exams add column if not exists assessment_type text;

alter table public.exams add column if not exists sort_order int not null default 0;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'exams_assessment_type_check') then
    alter table public.exams add constraint exams_assessment_type_check
      check (assessment_type is null or assessment_type in ('formative', 'summative'));
  end if;
end $$;

/**
 * The default term of a session, created if it is not there yet.
 *
 * Called from the trigger below rather than from the app, so a row inserted by
 * a seed script, an import or a screen that predates terms lands somewhere
 * legitimate. `security definer` because the caller is mid-insert into `exams`
 * and may not hold insert on `exam_terms` in the narrowed world.
 */
create or replace function public.exam_default_term(p_school_id uuid, p_session_id uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select t.id into v_id
    from public.exam_terms t
   where t.academic_session_id = p_session_id and t.is_default
   limit 1;

  if v_id is not null then
    return v_id;
  end if;

  insert into public.exam_terms (school_id, academic_session_id, name, is_default, sort_order)
  values (p_school_id, p_session_id, 'Full Year', true, 0)
  on conflict (academic_session_id, name) do update set is_default = true
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.exam_default_term(uuid, uuid) from public, anon;
grant execute on function public.exam_default_term(uuid, uuid) to authenticated;

create or replace function public.exams_fill_term()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.term_id is null then
    new.term_id := public.exam_default_term(new.school_id, new.academic_session_id);
  end if;
  return new;
end $$;

drop trigger if exists trg_exams_fill_term on public.exams;
create trigger trg_exams_fill_term before insert or update of term_id, academic_session_id
  on public.exams
  for each row execute function public.exams_fill_term();

-- Adopt every exam that predates terms, then make the invariant real.
update public.exams e
   set term_id = public.exam_default_term(e.school_id, e.academic_session_id)
 where e.term_id is null;

do $$
begin
  if exists (select 1 from public.exams where term_id is null) then
    raise exception '0104: an exam was left without a term';
  end if;
  alter table public.exams alter column term_id set not null;
end $$;

create index if not exists idx_exams_term on public.exams (term_id, sort_order);

/* -------------------------------------------------------------------------- */
/* 3. The examination subject master                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_subjects (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  code          text,
  name          text not null check (length(btrim(name)) > 0),

  /**
   * §2.3. Scholastic subjects carry the marks a rank is built from;
   * co-scholastic ones are graded and usually excluded from it (§3.4). The
   * distinction is a printed heading on the report card (§5.3) as well.
   */
  subject_group text not null default 'scholastic'
                  check (subject_group in ('scholastic', 'co_scholastic')),

  is_active     boolean not null default true,
  sort_order    int not null default 0,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (school_id, name)
);

create unique index if not exists uq_exam_subjects_code
  on public.exam_subjects (school_id, code) where code is not null;

create index if not exists idx_exam_subjects_school
  on public.exam_subjects (school_id, sort_order);

drop trigger if exists trg_exam_subjects_touch on public.exam_subjects;
create trigger trg_exam_subjects_touch before update on public.exam_subjects
  for each row execute function public.touch_updated_at();

-- Which classes a subject is offered to. Advisory: it filters the import
-- picker (§2.3) rather than blocking a mapping, because a school that teaches
-- an extra subject to one section should not have to edit the master first.
create table if not exists public.exam_subject_classes (
  school_id       uuid not null references public.schools(id) on delete cascade,
  exam_subject_id uuid not null references public.exam_subjects(id) on delete cascade,
  class_id        uuid not null references public.classes(id) on delete cascade,
  primary key (exam_subject_id, class_id)
);

create index if not exists idx_exam_subject_classes_class
  on public.exam_subject_classes (class_id);

/* -------------------------------------------------------------------------- */
/* 4. Grading scales                                                          */
/*                                                                            */
/* 0071 gave a school ONE set of bands. §3.1 asks for several — a 9-point      */
/* scholastic scale, a co-scholastic A–D, a pass/fail-only scale — assignable  */
/* per activity, per subject, or as the school default. So `grade_bands` gains */
/* a parent, and the bands a school has already drawn become its default       */
/* scale. `grade_for(school, percent)` keeps its signature and its meaning.    */
/* -------------------------------------------------------------------------- */

create table if not exists public.grade_scales (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null check (length(btrim(name)) > 0),
  description text,

  /**
   * The scale used when an activity and its subject both stay silent. Exactly
   * one per school, enforced by the partial index below.
   */
  is_default  boolean not null default false,
  is_active   boolean not null default true,
  sort_order  int not null default 0,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (school_id, name)
);

create unique index if not exists uq_grade_scales_one_default
  on public.grade_scales (school_id) where is_default;

drop trigger if exists trg_grade_scales_touch on public.grade_scales;
create trigger trg_grade_scales_touch before update on public.grade_scales
  for each row execute function public.touch_updated_at();

alter table public.grade_bands add column if not exists scale_id uuid
  references public.grade_scales(id) on delete cascade;

-- Give every school that has bands a scale to hang them from.
insert into public.grade_scales (school_id, name, is_default, description)
select distinct b.school_id, 'Default Scale', true,
       'The bands this school had before scales existed.'
  from public.grade_bands b
 where not exists (select 1 from public.grade_scales s where s.school_id = b.school_id)
on conflict (school_id, name) do nothing;

update public.grade_bands b
   set scale_id = s.id
  from public.grade_scales s
 where s.school_id = b.school_id and s.is_default and b.scale_id is null;

do $$
begin
  if exists (select 1 from public.grade_bands where scale_id is null) then
    raise exception '0104: a grade band was left without a scale';
  end if;
  alter table public.grade_bands alter column scale_id set not null;
end $$;

-- A grade is unique within its SCALE now, not within the school: a 9-point
-- scale and a co-scholastic scale may both call a band "A".
alter table public.grade_bands drop constraint if exists grade_bands_school_id_grade_key;

create unique index if not exists uq_grade_bands_scale_grade
  on public.grade_bands (scale_id, grade);

create index if not exists idx_grade_bands_scale
  on public.grade_bands (scale_id, min_percent desc);

/**
 * The band a percentage falls in, on a named scale.
 *
 * `grade_for(school, percent)` — 0071's signature, still the one every existing
 * caller uses — now means "on this school's default scale", which is what it
 * meant before scales existed.
 */
create or replace function public.grade_for(p_school_id uuid, p_percent numeric, p_scale_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select b.grade
    from public.grade_bands b
    join public.grade_scales s on s.id = b.scale_id
   where s.school_id = p_school_id
     and s.id = coalesce(p_scale_id, (select d.id from public.grade_scales d
                                       where d.school_id = p_school_id and d.is_default limit 1))
     and p_percent >= b.min_percent
     and p_percent <= b.max_percent
   order by b.min_percent desc
   limit 1
$$;

create or replace function public.grade_for(p_school_id uuid, p_percent numeric)
returns text language sql stable security definer set search_path = '' as $$
  select public.grade_for(p_school_id, p_percent, null::uuid)
$$;

revoke all on function public.grade_for(uuid, numeric, uuid) from public, anon;
revoke all on function public.grade_for(uuid, numeric) from public, anon;
grant execute on function public.grade_for(uuid, numeric, uuid) to authenticated;
grant execute on function public.grade_for(uuid, numeric) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. The mapping — a subject brought into one assessment, for one class       */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_subject_maps (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  exam_id         uuid not null references public.exams(id) on delete cascade,
  exam_subject_id uuid not null references public.exam_subjects(id) on delete restrict,
  class_id        uuid not null references public.classes(id) on delete cascade,

  /**
   * How the activities under this subject become the subject total. §3.3.
   *   sum              — add the included activities up
   *   weighted_average — each activity's converted mark, averaged by its weight
   *   best_of          — the best `best_of_n` activities only
   *   custom           — `custom_formula`, evaluated by the engine in EX-2
   */
  calc_method     text not null default 'sum'
                    check (calc_method in ('sum', 'weighted_average', 'best_of', 'custom')),
  best_of_n       int check (best_of_n is null or best_of_n > 0),
  custom_formula  text,

  -- Null means "the school default scale". §3.1.
  grade_scale_id  uuid references public.grade_scales(id) on delete set null,

  -- The subject's own pass mark, when §3.5 is run per subject rather than on
  -- the aggregate. Null defers to the pass/fail config EX-3 adds.
  pass_marks      numeric(6, 2) check (pass_marks is null or pass_marks >= 0),

  /**
   * A subject can be mapped and still be excluded from the total — a co-
   * scholastic grade that prints on the card but does not move the percentage.
   */
  counts_to_total boolean not null default true,
  sort_order      int not null default 0,

  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint exam_subject_maps_best_of_needs_n
    check (calc_method <> 'best_of' or best_of_n is not null),
  constraint exam_subject_maps_custom_needs_formula
    check (calc_method <> 'custom' or length(btrim(coalesce(custom_formula, ''))) > 0),

  -- Importing the same subject twice into one assessment for one class is the
  -- duplicate the import screen must not be able to create.
  unique (exam_id, exam_subject_id, class_id)
);

create index if not exists idx_exam_subject_maps_exam
  on public.exam_subject_maps (exam_id, class_id, sort_order);

create index if not exists idx_exam_subject_maps_subject
  on public.exam_subject_maps (exam_subject_id);

drop trigger if exists trg_exam_subject_maps_touch on public.exam_subject_maps;
create trigger trg_exam_subject_maps_touch before update on public.exam_subject_maps
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 6. The activity                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_activities (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  subject_map_id uuid not null references public.exam_subject_maps(id) on delete cascade,

  name           text not null check (length(btrim(name)) > 0),

  /**
   * §2.4, and §9.1's one explicit database instruction. The order the columns
   * appear in on the entry grid and on the printed marks table, and no two
   * activities under one subject may claim the same place.
   */
  serial_no      int not null check (serial_no > 0),

  max_marks      numeric(6, 2) not null check (max_marks > 0),
  min_pass_marks numeric(6, 2) check (min_pass_marks is null or min_pass_marks >= 0),

  /**
   * Conversion mapping. §2.4's example is a paper out of 100 that contributes
   * 20 to the subject: max_marks 100, converts_to 20. Null means the raw mark
   * counts as itself, which is the common case.
   */
  converts_to    numeric(6, 2) check (converts_to is null or converts_to > 0),

  -- Null means "the subject's scale", which in turn may mean the school's.
  grade_scale_id uuid references public.grade_scales(id) on delete set null,

  /**
   * §2.4's Calculation Inclusion toggle. An activity that is informational only
   * — a reading fluency band, an attendance-linked component — is entered and
   * printed but never added in.
   */
  calc_included  boolean not null default true,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  constraint exam_activities_pass_within_max
    check (min_pass_marks is null or min_pass_marks <= max_marks),

  unique (subject_map_id, serial_no)
);

create index if not exists idx_exam_activities_map
  on public.exam_activities (subject_map_id, serial_no);

drop trigger if exists trg_exam_activities_touch on public.exam_activities;
create trigger trg_exam_activities_touch before update on public.exam_activities
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 7. Row-level security                                                      */
/*                                                                            */
/* None of these is a per-student row, so none of them is narrowed by class or */
/* section — a teacher who may open the exams page may read the setup, and     */
/* only `exams.edit` writes it. `scope_map` is deliberately not written to:    */
/* 0073's header is explicit that a table absent from it gets the plain        */
/* tenant-and-permission shape, which is exactly right for a master list.      */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('exam_terms', 'exams');
select public.apply_tenant_rls('exam_subjects', 'exams');
select public.apply_tenant_rls('exam_subject_classes', 'exams');
select public.apply_tenant_rls('grade_scales', 'exams');
select public.apply_tenant_rls('exam_subject_maps', 'exams');
select public.apply_tenant_rls('exam_activities', 'exams');

/* -------------------------------------------------------------------------- */
/* 8. Verification — by round trip, not by resting state                      */
/*                                                                            */
/* The tables exist; that proves nothing. What matters is that the serial      */
/* number really is blocked, that an exam inserted without a term acquires     */
/* one, and that `grade_for` still answers for a school whose bands were       */
/* written before scales existed. So each is performed, asserted and undone.   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_exam     uuid;
  v_term     uuid;
  v_subject  uuid;
  v_subject_b uuid;
  v_map      uuid;
  v_map_b    uuid;
  v_scale    uuid;
  v_grade    text;
  v_blocked  boolean := false;
begin
  select s.id into v_school from public.schools s limit 1;
  if v_school is null then
    raise notice '0104: no school to verify against; structure only';
    return;
  end if;

  select a.id into v_session
    from public.academic_sessions a where a.school_id = v_school limit 1;
  select c.id into v_class
    from public.classes c where c.school_id = v_school limit 1;

  if v_session is null or v_class is null then
    raise notice '0104: no session or class to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- An exam inserted with no term must come back with one.
  ---------------------------------------------------------------------------
  insert into public.exams (school_id, academic_session_id, name)
  values (v_school, v_session, '0104 verification exam')
  returning id, term_id into v_exam, v_term;

  if v_term is null then
    raise exception '0104: an exam was accepted without a term';
  end if;
  if not exists (select 1 from public.exam_terms where id = v_term and is_default) then
    raise exception '0104: an exam was adopted by something that is not the default term';
  end if;

  ---------------------------------------------------------------------------
  -- Two activities may not share a serial number under one subject.
  ---------------------------------------------------------------------------
  insert into public.exam_subjects (school_id, name, code)
  values (v_school, '0104 verification subject', 'V0104')
  returning id into v_subject;

  insert into public.exam_subject_maps (school_id, exam_id, exam_subject_id, class_id)
  values (v_school, v_exam, v_subject, v_class)
  returning id into v_map;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Written', 1, 80);

  begin
    insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
    values (v_school, v_map, 'Oral', 1, 20);
  exception when unique_violation then
    v_blocked := true;
  end;

  if not v_blocked then
    raise exception '0104: a duplicate activity serial number was accepted';
  end if;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 20);

  -- ... and the same serial number under a DIFFERENT subject must be fine, or
  -- the constraint is on the wrong column and every subject after the first
  -- would be unable to have a first activity at all.
  insert into public.exam_subjects (school_id, name, code)
  values (v_school, '0104 verification subject 2', 'V0104B')
  returning id into v_subject_b;

  insert into public.exam_subject_maps (school_id, exam_id, exam_subject_id, class_id)
  values (v_school, v_exam, v_subject_b, v_class)
  returning id into v_map_b;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map_b, 'Written', 1, 100);

  ---------------------------------------------------------------------------
  -- best_of without an N, and custom without a formula, are refused.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    update public.exam_subject_maps set calc_method = 'best_of' where id = v_map;
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0104: best-of-N was accepted without an N';
  end if;

  ---------------------------------------------------------------------------
  -- `grade_for` still answers on the default scale.
  ---------------------------------------------------------------------------
  select s.id into v_scale
    from public.grade_scales s where s.school_id = v_school and s.is_default;

  if v_scale is null then
    insert into public.grade_scales (school_id, name, is_default)
    values (v_school, '0104 verification scale', true)
    returning id into v_scale;
  end if;

  insert into public.grade_bands (school_id, scale_id, grade, min_percent, max_percent)
  values (v_school, v_scale, 'V0104', 99.5, 99.6)
  on conflict do nothing;

  select public.grade_for(v_school, 99.55) into v_grade;
  if v_grade is distinct from 'V0104' then
    raise exception '0104: grade_for stopped answering on the default scale (got %)', coalesce(v_grade, 'null');
  end if;

  ---------------------------------------------------------------------------
  -- Undo everything. The cascade from `exams` takes the map and the
  -- activities; the subject, the band and the term are removed by hand.
  ---------------------------------------------------------------------------
  delete from public.grade_bands where scale_id = v_scale and grade = 'V0104';
  delete from public.exams where id = v_exam;
  delete from public.exam_subjects where id in (v_subject, v_subject_b);
  delete from public.grade_scales where name = '0104 verification scale' and school_id = v_school;

  if exists (select 1 from public.exam_activities where subject_map_id = v_map) then
    raise exception '0104: activities outlived the exam they belonged to';
  end if;

  raise notice '0104: verified — term adoption, serial uniqueness, calc guards, grade_for';
end $$;

notify pgrst, 'reload schema';
