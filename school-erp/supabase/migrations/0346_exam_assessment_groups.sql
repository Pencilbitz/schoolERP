-- =============================================================================
-- 0346 — ASSESSMENT GROUPS: two unit tests printed as one term column.
--
-- ── What a school asks for, in their words ────────────────────────────────
-- "Unit Test 1 is out of 50 and Unit Test 2 is out of 50. On the Term 1 report
--  card I want one row per subject: the two added together, out of 50."
--
-- 50 + 50 = 100, shown as 50. The marks are already keyed; nothing is re-entered.
--
-- ── Why `exams.weightage` is not this ─────────────────────────────────────
-- 0134 rolls a term up by weightage: each assessment's PERCENTAGE, averaged.
-- That answers "what did the child get for Term 1" as one number, and it is the
-- right answer to that question. It cannot answer this one, for two reasons:
--
--   · it is per STUDENT, not per subject. `exam_term_results` returns a
--     percent, a grade and a rank and nothing subject-shaped, so a term report
--     card has no per-subject line to print at all today; and
--   · it averages percentages. A school asking for "50 + 50 out of 50" is
--     asking for MARKS added and then scaled — which is the same act
--     `exam_activities.converts_to` performs one level down, and produces a
--     mark a parent can check with a pencil.
--
-- So this is a third thing beside the assessment total and the term aggregate,
-- and it is deliberately not either of them.
--
-- ── Why the group carries a sequence, and its members carry one too ───────
-- The group's `sort_order` is where its column sits on the card — a school
-- printing "Unit Tests | Half Yearly | Total" is stating an order, and the
-- table it is drawn from must be able to hold it. The member's `sort_order` is
-- the order the assessments are listed IN the group, which matters when the
-- card names them ("Unit Tests (UT1, UT2)") and when a school reads the setup
-- screen back.
--
-- ── The rule that keeps the arithmetic honest ─────────────────────────────
-- A subject's figure is scaled by the maxima that actually EXIST for it:
--
--     obtained = sum(marks in member assessments)
--     out_of   = sum(max_marks in those same assessments)
--     shown    = obtained * converts_to / out_of
--
-- so a subject sat in only one of the two is scaled over that one's 50, not
-- over 100. The alternative — dividing by the group's nominal total — reports
-- a child who has sat one of two tests as having scored half of what they did,
-- every day until the second test is keyed. That is 0134's renormalisation
-- rule, applied to marks instead of percentages, and it is the same rule for
-- the same reason.
--
-- A subject nobody has keyed at all returns no row rather than a nought: a
-- blank on a report card is "not sat yet" and a nought is "sat and scored
-- nothing", and only one of them is true in October.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The group                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_assessment_groups (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  /** A group belongs to ONE term: it is a column on that term's card. */
  term_id     uuid not null references public.terms(id) on delete cascade,
  name        text not null,
  /**
   * What the combined marks are shown out of. 50 + 50 = 100 printed as 50.
   *
   * Not nullable: a group whose whole purpose is the conversion has no sensible
   * "leave it as it is" — that is simply the assessments themselves, which the
   * card can already print.
   */
  converts_to numeric(6, 2) not null check (converts_to > 0 and converts_to <= 1000),
  /** Where its column sits on the card. */
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  created_by  uuid references auth.users(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  -- Two groups with one name in a term are two columns nobody can tell apart.
  unique (term_id, name)
);

create index if not exists exam_assessment_groups_term_idx
  on public.exam_assessment_groups (term_id, sort_order);

/* -------------------------------------------------------------------------- */
/* 2. What is in it                                                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_assessment_group_members (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  group_id   uuid not null references public.exam_assessment_groups(id) on delete cascade,
  exam_id    uuid not null references public.exams(id) on delete cascade,
  /** The order the assessments are listed in, where the card names them. */
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  -- One assessment cannot be in a group twice; it would count its marks twice.
  unique (group_id, exam_id)
);

create index if not exists exam_assessment_group_members_group_idx
  on public.exam_assessment_group_members (group_id, sort_order);

create index if not exists exam_assessment_group_members_exam_idx
  on public.exam_assessment_group_members (exam_id);

/* -------------------------------------------------------------------------- */
/* 3. A member must belong to the group's own term                            */
/* -------------------------------------------------------------------------- */

/*
 * Nothing in the foreign keys says so: `exam_id` points at any exam and
 * `group_id` at a group of one term, and the two can disagree. A group of Term
 * 1 holding a Term 2 assessment would print Term 2's marks on Term 1's card,
 * which is wrong in a way no reader would suspect — the number looks perfectly
 * ordinary.
 */
create or replace function public.guard_exam_group_member()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_group_term uuid;
  v_exam_term  uuid;
  v_group_name text;
begin
  select g.term_id, g.name into v_group_term, v_group_name
    from public.exam_assessment_groups g where g.id = new.group_id;

  select e.term_id into v_exam_term
    from public.exams e where e.id = new.exam_id;

  if v_group_term is null then
    raise exception 'That assessment group no longer exists';
  end if;

  if v_exam_term is distinct from v_group_term then
    raise exception 'An assessment can only join a group in its own term'
      using hint = format('Move the assessment into the term %L belongs to, or add it to a group of its own term.', v_group_name);
  end if;

  return new;
end $$;

drop trigger if exists trg_exam_group_member on public.exam_assessment_group_members;
create trigger trg_exam_group_member
  before insert or update of group_id, exam_id
  on public.exam_assessment_group_members
  for each row execute function public.guard_exam_group_member();

/* -------------------------------------------------------------------------- */
/* 4. What a child got for the group, subject by subject                      */
/* -------------------------------------------------------------------------- */

/*
 * One row per subject the child has a mark for in ANY member assessment.
 *
 * ── Why subjects are gathered by NAME ─────────────────────────────────────
 * The two assessments are two different sets of `exam_subject_maps` rows: Maths
 * in Unit Test 1 and Maths in Unit Test 2 are different map ids — and, in a
 * school that re-allocated a class, possibly different `class_subjects` rows
 * too — pointing at the same subject. Grouping by either id returns two rows
 * that never add up. The name is what the card prints and what a school means
 * by "the same subject".
 *
 * ── Why an absentee counts and an unkeyed subject does not ────────────────
 * `is_absent` is a child who SAT the assessment and scored nothing: 0105 gives
 * them a result of zero, and a zero is a real mark that belongs in the sum —
 * its maximum stays in the denominator, which is what makes missing the second
 * unit test cost something. A subject with no row at all has not been keyed,
 * and returns no row rather than a nought: a blank on a card reads "not sat
 * yet" and a nought reads "sat and scored nothing", and only one is true in
 * October.
 */
create or replace function public.exam_group_subject_lines(
  p_group_id   uuid,
  p_student_id uuid
)
returns table (
  subject        text,
  sort_order     int,
  /** The group's own maximum — the same for every subject in it. */
  max_marks      numeric,
  /** Scaled into that maximum. */
  marks_obtained numeric,
  /** What the child actually sat, before scaling, so a card can show its work. */
  raw_obtained   numeric,
  raw_out_of     numeric,
  /** How many of the group's assessments this subject has a mark in. */
  counted        int,
  /** How many the group holds, so a card can say "1 of 2". */
  in_group       int
)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_converts numeric;
  v_members  int;
  v_school   uuid;
begin
  select g.converts_to, g.school_id into v_converts, v_school
    from public.exam_assessment_groups g
   where g.id = p_group_id and g.is_active;

  if v_converts is null then return; end if;

  /*
   * `security definer` reaches past RLS, so the school is checked by hand —
   * 0287's lesson, and the hole every module built since has re-introduced.
   * Without it, any signed-in caller could read another school's marks by
   * guessing a group id.
   */
  if v_school is distinct from (select public.current_school_id()) then
    return;
  end if;

  select count(*) into v_members
    from public.exam_assessment_group_members m
   where m.group_id = p_group_id;

  if v_members = 0 then return; end if;

  return query
  with lines as (
    /*
     * `exam_marks` is the per-subject result 0105 maintains — the same row the
     * assessment's own card prints — so this composes that arithmetic rather
     * than re-deriving it from the activities underneath. 0106's rule again:
     * one answer to "what did this child get", and everything else reads it.
     */
    select
      coalesce(sub.name, 'Subject')                    as subject,
      coalesce(map.sort_order, cs.sort_order, 0)       as sort_order,
      case when em.is_absent then 0 else em.marks_obtained end as obtained,
      em.max_marks
      from public.exam_assessment_group_members mem
      join public.exam_marks em
        on em.exam_id = mem.exam_id and em.student_id = p_student_id
      left join public.class_subjects cs on cs.id = em.class_subject_id
      left join public.subjects sub on sub.id = cs.subject_id
      left join public.exam_subject_maps map on map.id = em.subject_map_id
     where mem.group_id = p_group_id
       and em.max_marks > 0
       and (em.is_absent or em.marks_obtained is not null)
  ),
  gathered as (
    select
      l.subject,
      min(l.sort_order)::int   as sort_order,
      sum(l.obtained)          as raw_obtained,
      sum(l.max_marks)         as raw_out_of,
      count(*)::int            as counted
      from lines l
     group by l.subject
  )
  select
    g.subject,
    g.sort_order,
    v_converts                                                     as max_marks,
    -- Scaled over the maxima that exist for THIS subject, not over the
    -- group's nominal total. See the header.
    round(g.raw_obtained * v_converts / nullif(g.raw_out_of, 0), 2) as marks_obtained,
    g.raw_obtained,
    g.raw_out_of,
    g.counted,
    v_members                                                      as in_group
    from gathered g
   order by g.sort_order, g.subject;
end $$;

revoke all on function public.exam_group_subject_lines(uuid, uuid) from public, anon;
grant execute on function public.exam_group_subject_lines(uuid, uuid) to authenticated, service_role;

comment on function public.exam_group_subject_lines(uuid, uuid) is
  'One row per subject for an assessment group: the member assessments'' marks added and scaled into the group''s own maximum (0346).';

/* -------------------------------------------------------------------------- */
/* 5. The tenant boundary                                                     */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('exam_assessment_groups', 'exams');
select public.apply_tenant_rls('exam_assessment_group_members', 'exams');

comment on table public.exam_assessment_groups is
  'A term-level column combining several assessments'' marks and scaling them into one maximum (0346).';
comment on table public.exam_assessment_group_members is
  'Which assessments an 0346 group adds together, and in what order.';
