-- =============================================================================
-- 0372 — THE HIERARCHY IS A THING YOU CONFIGURE, NOT ONLY A THING YOU READ.
--
-- ── What the screen could not say ─────────────────────────────────────────
-- /exams/hierarchy draws the examination year at five levels:
--
--     Term                 (public.terms)
--       Assessment         (public.exams)
--         Subject          (public.exam_subject_maps)
--           Sub activity   (public.exam_activities)
--             Rubric       (public.exam_rubrics)
--
-- Every one of those rows can be *read*. What a school wants to SET on one —
-- standing at that node, without leaving the map — mostly had nowhere to go:
--
--   · "this node must be passed for the child to pass"     — nowhere
--   · "this one is out of 80, and 33% is the cut off"      — nowhere above the
--                                                            subject level
--   · "this assessment is co-scholastic"                   — nowhere; the only
--     statement of scholastic-vs-not was `subjects.subject_type`, one level
--     DOWN, so a whole co-scholastic assessment had to be inferred from what
--     happened to be mapped under it and read wrong the moment a school mapped
--     one ordinary subject into it
--   · "the term runs Apr–Sep but attendance is counted Jun–Sep"  — nowhere
--   · "if the child was absent, print a hyphen, not a nought"    — nowhere
--
-- So this adds the columns those sentences need, at the level each sentence is
-- actually about.
--
-- ── Why the term's settings are a side table and not columns on `terms` ────
-- `public.terms` is an ACADEMIC master (0015, 0131). The timetable reads it,
-- attendance reads it, fees read it. "Show a hyphen in the term total for an
-- absentee" is a sentence about a report card and about nothing else, and
-- hanging it on the shared row invites the next module to read it and mean
-- something different. 0337 already made this call for result rules and 0348
-- for rank rules; `exam_term_configs` is the same call, one level up.
--
-- ── Why terms get groups of their own instead of reusing 0346's ───────────
-- 0346's `exam_assessment_groups` combines ASSESSMENTS inside one term, and
-- three readers built since (0354, 0355, 0357) depend on exactly that: a
-- group's members are `exams` rows and its parent is a `term_id`. A school
-- asking for a "Total" card that combines Term 1 and Term 2 is asking for the
-- same act one level up, and the honest way to say it is a second pair of
-- tables with the same shape — not a nullable `term_id` and a `level`
-- discriminator that every existing reader would have to learn to skip.
--
-- ── Why the total method is a row and not a school setting ────────────────
-- Horizontal vs vertical total (§ the method dialog) changes the arithmetic of
-- every card a class prints, and a school running CBSE in the senior school and
-- a state board in the primary genuinely needs two answers. One row per class,
-- with a school-wide row (`class_id is null`) as the fallback.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The assessment learns what it is and what it is worth                   */
/* -------------------------------------------------------------------------- */

alter table public.exams
  add column if not exists scholastic_type text not null default 'scholastic'
    check (scholastic_type in ('scholastic', 'co_scholastic'));

alter table public.exams
  add column if not exists is_mandatory boolean not null default false;

alter table public.exams
  add column if not exists max_marks numeric(6, 2)
    check (max_marks is null or max_marks > 0);

alter table public.exams
  add column if not exists cut_off_percent numeric(5, 2)
    check (cut_off_percent is null or (cut_off_percent >= 0 and cut_off_percent <= 100));

alter table public.exams
  add column if not exists hyphen_for_absentees boolean not null default false;

comment on column public.exams.scholastic_type is
  'Scholastic or co-scholastic, stated ON the assessment (0372). Before this '
  'the only statement was subjects.subject_type one level down, so an '
  'assessment was co-scholastic only by accident of what was mapped into it.';
comment on column public.exams.is_mandatory is
  'The child must pass this assessment to pass the term. Off is the old '
  'behaviour, where only the subject-level rule in exam_passfail_configs ran.';
comment on column public.exams.max_marks is
  'What the assessment as a whole is out of, when a school states it rather '
  'than letting it fall out of the subjects mapped under it. Null means '
  '"add up the subjects", which is what every assessment did before 0372.';
comment on column public.exams.cut_off_percent is
  'The pass mark for the assessment total, as a percentage. Null defers to the '
  'class rule in exam_passfail_configs.';
comment on column public.exams.hyphen_for_absentees is
  'A child absent from any subject of this assessment gets a hyphen for the '
  'assessment total rather than a number computed from the papers they sat.';

/* -------------------------------------------------------------------------- */
/* 2. The term learns the same things, on a table of its own                  */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_term_configs (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete cascade,
  term_id               uuid not null references public.terms(id) on delete cascade,

  /*
    The attendance window, when it is not the term's own.

    A school whose classes start in June but whose Term 1 is dated from April
    would otherwise print an attendance figure over a period the child could
    not have attended. Both null — the ordinary case — means "use the term's
    own start_date and end_date", so no row and an empty row say the same thing.
  */
  attendance_starts_on  date,
  attendance_ends_on    date,

  is_mandatory          boolean not null default false,
  hyphen_for_absentees  boolean not null default false,

  max_marks             numeric(6, 2) check (max_marks is null or max_marks > 0),
  cut_off_percent       numeric(5, 2)
                          check (cut_off_percent is null
                                 or (cut_off_percent >= 0 and cut_off_percent <= 100)),
  grade_scale_id        uuid references public.grade_scales(id) on delete set null,

  created_by            uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  /* One statement per term. A second row would be a second answer. */
  unique (term_id),

  /* A window that ends before it starts is not a window. */
  check (attendance_starts_on is null
         or attendance_ends_on is null
         or attendance_ends_on >= attendance_starts_on)
);

create index if not exists exam_term_configs_school_idx
  on public.exam_term_configs (school_id, term_id);

select public.apply_tenant_rls('exam_term_configs', 'exams');

/* -------------------------------------------------------------------------- */
/* 3. Terms combine into a total, the way assessments already do              */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_term_groups (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  name                text not null check (length(btrim(name)) > 0),
  short_name          text,

  /** What the combined figure is scaled to. Same rule as 0346's. */
  converts_to         numeric(6, 2) not null default 100 check (converts_to > 0),

  calc_method         text not null default 'sum'
                        check (calc_method in ('sum', 'average', 'best_of')),
  best_of_n           int check (best_of_n is null or best_of_n > 0),

  /*
    Round each term's figure and then add, or add and then round once.
    4.6 + 3.7 is 9 the first way and 8 the second, and a school that has
    printed one of them for thirty years will notice the other.
  */
  rounding            text not null default 'round_add'
                        check (rounding in ('round_add', 'add_round')),
  decimals            int not null default 0 check (decimals >= 0 and decimals <= 3),

  cut_off_percent     numeric(5, 2)
                        check (cut_off_percent is null
                               or (cut_off_percent >= 0 and cut_off_percent <= 100)),
  grade_scale_id      uuid references public.grade_scales(id) on delete set null,

  /*
    Off, the group is a card in the Terms lane beside the terms it combines.
    On, it is the year's own figure — the node a session-level report card
    prints — and there is at most one of those per session.
  */
  is_session_level    boolean not null default false,

  sort_order          int not null default 0,
  is_active           boolean not null default true,

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  unique (academic_session_id, name),

  /* "Best of N" without an N is not a method. */
  check (calc_method <> 'best_of' or best_of_n is not null)
);

create unique index if not exists exam_term_groups_one_session_level_idx
  on public.exam_term_groups (academic_session_id)
  where is_session_level;

create table if not exists public.exam_term_group_members (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  group_id   uuid not null references public.exam_term_groups(id) on delete cascade,
  term_id    uuid not null references public.terms(id) on delete cascade,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),

  unique (group_id, term_id)
);

create index if not exists exam_term_group_members_group_idx
  on public.exam_term_group_members (group_id, sort_order);

/*
  A member must be a term of the group's own session — the mirror of 0346's
  rule, and refused for the same reason: a group that reached across years
  would total two different cohorts of the same child.
*/
create or replace function public.check_exam_term_group_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  group_session uuid;
  term_session  uuid;
begin
  select g.academic_session_id into group_session
    from public.exam_term_groups g where g.id = new.group_id;

  select t.academic_session_id into term_session
    from public.terms t where t.id = new.term_id;

  if group_session is distinct from term_session then
    raise exception 'That term belongs to another academic year, so it cannot be part of this total.';
  end if;

  return new;
end $$;

drop trigger if exists trg_exam_term_group_members_1_session on public.exam_term_group_members;
create trigger trg_exam_term_group_members_1_session
  before insert or update of group_id, term_id on public.exam_term_group_members
  for each row execute function public.check_exam_term_group_member();

select public.apply_tenant_rls('exam_term_groups', 'exams');
select public.apply_tenant_rls('exam_term_group_members', 'exams');

/* -------------------------------------------------------------------------- */
/* 4. The subject learns its own cut off, and what to print for an absentee   */
/* -------------------------------------------------------------------------- */

alter table public.exam_subject_maps
  add column if not exists max_marks numeric(6, 2)
    check (max_marks is null or max_marks > 0);

alter table public.exam_subject_maps
  add column if not exists cut_off_percent numeric(5, 2)
    check (cut_off_percent is null or (cut_off_percent >= 0 and cut_off_percent <= 100));

alter table public.exam_subject_maps
  add column if not exists is_mandatory boolean not null default false;

alter table public.exam_subject_maps
  add column if not exists add_distinction boolean not null default false;

alter table public.exam_subject_maps
  add column if not exists hyphen_for_absentees boolean not null default false;

comment on column public.exam_subject_maps.max_marks is
  'What this subject is out of in THIS assessment, when it differs from the '
  'class allocation. Null means class_subjects.max_marks, which is what every '
  'row meant before 0372.';
comment on column public.exam_subject_maps.is_mandatory is
  'The child must pass this subject to pass the assessment, regardless of the '
  'aggregate rule.';
comment on column public.exam_subject_maps.add_distinction is
  'Print a distinction marker beside the mark when it clears the scale''s top '
  'band. Off everywhere until a school asks for it.';

/* -------------------------------------------------------------------------- */
/* 5. The sub activity learns whether it has to be passed                     */
/* -------------------------------------------------------------------------- */

alter table public.exam_activities
  add column if not exists is_mandatory boolean not null default false;

alter table public.exam_activities
  add column if not exists cut_off_percent numeric(5, 2)
    check (cut_off_percent is null or (cut_off_percent >= 0 and cut_off_percent <= 100));

comment on column public.exam_activities.is_mandatory is
  'The child must pass this component to pass the subject. min_pass_marks says '
  'what passing it means; this says whether failing it matters.';

/* -------------------------------------------------------------------------- */
/* 6. Horizontal or vertical — one answer per class                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_total_methods (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  /** Null is the school-wide answer, used by every class without one. */
  class_id            uuid references public.classes(id) on delete cascade,

  /*
    horizontal — total each assessment's subjects, then combine those totals
    vertical   — combine each subject across assessments, then total those

    They differ by a mark or two wherever rounding happens, and the difference
    compounds across a year. §the calculation-method dialog.
  */
  method              text not null default 'horizontal'
                        check (method in ('horizontal', 'vertical')),

  updated_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

/* One answer per class, and one school-wide answer. Two partial indexes
   because a plain unique treats every null class_id as distinct, which would
   let a school accumulate a dozen contradictory school-wide rows. */
create unique index if not exists exam_total_methods_class_idx
  on public.exam_total_methods (academic_session_id, class_id)
  where class_id is not null;

create unique index if not exists exam_total_methods_school_idx
  on public.exam_total_methods (academic_session_id)
  where class_id is null;

select public.apply_tenant_rls('exam_total_methods', 'exams');

/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/* -------------------------------------------------------------------------- */
do $$
declare
  missing text;
begin
  select string_agg(wanted.col, ', ')
    into missing
    from (values
      ('exams',              'scholastic_type'),
      ('exams',              'is_mandatory'),
      ('exams',              'max_marks'),
      ('exams',              'cut_off_percent'),
      ('exams',              'hyphen_for_absentees'),
      ('exam_subject_maps',  'max_marks'),
      ('exam_subject_maps',  'cut_off_percent'),
      ('exam_subject_maps',  'is_mandatory'),
      ('exam_subject_maps',  'add_distinction'),
      ('exam_subject_maps',  'hyphen_for_absentees'),
      ('exam_activities',    'is_mandatory'),
      ('exam_activities',    'cut_off_percent')
    ) as wanted(tbl, col)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name = wanted.tbl
        and c.column_name = wanted.col
   );

  if missing is not null then
    raise exception '0372: columns never landed — %', missing;
  end if;

  if not exists (
    select 1 from pg_trigger
     where tgname = 'trg_exam_term_group_members_1_session'
       and tgrelid = 'public.exam_term_group_members'::regclass
  ) then
    raise exception '0372: the session guard did not attach — a total could combine two years';
  end if;

  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public' and indexname = 'exam_total_methods_school_idx'
  ) then
    raise exception '0372: the school-wide total method is not unique — a class could get two answers';
  end if;
end $$;
