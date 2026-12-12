-- =============================================================================
-- 0194 — SUB-ACTIVITIES: Theory → Paper 1, Paper 2.
--
-- EX-6 / EG-2 of docs/architecture/20-examination-engine-v2.md — §17 of the
-- specification.
--
-- ── What could not be expressed ───────────────────────────────────────────
-- `exam_activities` is one level deep. A school marking Science as
-- Theory 80 + Practical 20 can say so; a school marking Theory as Paper 1 40 +
-- Paper 2 40 cannot, and has to flatten the split away — which loses the thing
-- the report card is supposed to show and makes "how did they do on Paper 2"
-- unanswerable.
--
-- ── The shape ─────────────────────────────────────────────────────────────
-- `parent_id` on the same table, rather than a second `exam_sub_activities`.
-- The child of an activity IS an activity: it has a name, a serial number, a
-- maximum, a conversion and a pass mark, and every one means the same thing. A
-- parallel table would be those columns again, plus a second entry grid, plus a
-- second roll-up that could disagree with the first.
--
-- ── Where marks live ──────────────────────────────────────────────────────
-- **On the leaves, and only the leaves.** A parent's mark is the sum of its
-- children; a mark keyed against it as well would be a second opinion about the
-- same number, and the two would diverge the first time a paper was re-marked.
-- A trigger refuses it rather than the entry screen merely not offering it.
--
-- ── Why the parent's maximum is derived and not typed ─────────────────────
-- Theory out of 80 with papers of 40 and 40 is right; the same Theory left at
-- 80 after Paper 2 is corrected to 30 is a lie the school cannot see. So a
-- parent's `max_marks` is maintained from its children — which also IS §43's
-- weightage-total validation for components: the totals cannot disagree,
-- because there is only one of them.
--
-- It is a real column rather than a view because every existing consumer reads
-- `max_marks` — the analysis view, the workbook header, the frozen max on each
-- mark — and a derived column keeps all of them correct with no change.
--
-- ── Why serial numbers become unique among SIBLINGS ───────────────────────
-- §9.1's rule was `unique (subject_map_id, serial_no)`. Under nesting that
-- makes Theory→Paper 1 and Practical→Lab collide, because both are "first" in
-- the only place a person counts from. The rule becomes "no two children of the
-- same parent share a place", which is what it always meant.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The column                                                              */
/* -------------------------------------------------------------------------- */

alter table public.exam_activities
  add column if not exists parent_id uuid
    references public.exam_activities(id) on delete cascade;

comment on column public.exam_activities.parent_id is
  'The activity this one is a component of. Null is a top-level activity, which '
  'is every activity that existed before 0194. Marks live on the leaves; a '
  'parent''s mark is the sum of its children.';

create index if not exists idx_exam_activities_parent
  on public.exam_activities (parent_id, serial_no) where parent_id is not null;

/* -------------------------------------------------------------------------- */
/* 2. Serial numbers are unique among siblings                                */
/* -------------------------------------------------------------------------- */

alter table public.exam_activities
  drop constraint if exists exam_activities_subject_map_id_serial_no_key;

create unique index if not exists uq_exam_activities_top_serial
  on public.exam_activities (subject_map_id, serial_no) where parent_id is null;

create unique index if not exists uq_exam_activities_child_serial
  on public.exam_activities (parent_id, serial_no) where parent_id is not null;

/* -------------------------------------------------------------------------- */
/* 3. A parent must be in the same subject, and the tree must stay a tree     */
/*                                                                            */
/* Depth is capped at three — an activity, its components, and their papers.   */
/* The specification asks for unlimited nesting "where practical" and for the  */
/* UI to stay simple; three is where a school's own vocabulary runs out, and   */
/* an uncapped depth is an entry grid nobody can lay out.                      */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_exam_activity_parent()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_parent public.exam_activities%rowtype;
  v_depth  int := 1;
  v_cursor uuid;
  v_deepest int;
begin
  if new.parent_id is null then
    return new;
  end if;

  if new.parent_id = new.id then
    raise exception 'An activity cannot be a component of itself';
  end if;

  select * into v_parent from public.exam_activities where id = new.parent_id;
  if not found then
    raise exception 'That parent activity no longer exists';
  end if;

  if v_parent.subject_map_id <> new.subject_map_id then
    raise exception 'A component must belong to the same subject as its parent'
      using hint = 'Move the component to the parent''s subject, or give it no parent.';
  end if;

  -- Walk up. A cycle is impossible to reach through the FK on a fresh row, but
  -- an UPDATE that re-points a parent at its own descendant is not, and it
  -- would hang every roll-up that touched the subject.
  v_cursor := new.parent_id;
  while v_cursor is not null loop
    if v_cursor = new.id then
      raise exception 'That would make an activity a component of its own component';
    end if;
    v_depth := v_depth + 1;
    if v_depth > 3 then
      raise exception 'Components may be nested three deep at most'
        using hint = 'An activity, its components, and their papers. Deeper than that is a report card nobody can read.';
    end if;
    select parent_id into v_cursor from public.exam_activities where id = v_cursor;
  end loop;

  -- ... and the row's own descendants must still fit under the new depth.
  with recursive below as (
    select a.id, 1 as d from public.exam_activities a where a.parent_id = new.id
    union all
    select c.id, b.d + 1 from public.exam_activities c
      join below b on c.parent_id = b.id
  )
  select coalesce(max(d), 0) into v_deepest from below;

  if v_depth + v_deepest > 3 then
    raise exception 'Moving this activity would nest its own components too deep';
  end if;

  return new;
end $$;

drop trigger if exists trg_exam_activities_parent on public.exam_activities;
create trigger trg_exam_activities_parent
  before insert or update of parent_id, subject_map_id on public.exam_activities
  for each row execute function public.guard_exam_activity_parent();

/* -------------------------------------------------------------------------- */
/* 4. Marks live on the leaves                                                */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_exam_mark_is_leaf()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.exam_activities c where c.parent_id = new.activity_id) then
    raise exception 'This activity is made of components — key the marks against those'
      using hint = 'A parent''s mark is the sum of its components and is worked out, not typed.';
  end if;
  return new;
end $$;

drop trigger if exists trg_exam_activity_marks_leaf on public.exam_activity_marks;
create trigger trg_exam_activity_marks_leaf
  before insert or update of activity_id on public.exam_activity_marks
  for each row execute function public.guard_exam_mark_is_leaf();

/**
 * The other direction: giving an activity its first component, when marks have
 * already been keyed against it. The marks are the school's, so they are not
 * silently deleted — the change is refused and the message says what to do.
 */
create or replace function public.guard_exam_parent_has_no_marks()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  if new.parent_id is null then return new; end if;

  select count(*) into v_count
    from public.exam_activity_marks am where am.activity_id = new.parent_id;

  if v_count > 0 then
    raise exception 'That activity already has % mark(s) keyed against it', v_count
      using hint = 'Clear its marks before splitting it into components, or add the components to a new activity.';
  end if;
  return new;
end $$;

drop trigger if exists trg_exam_activities_parent_clean on public.exam_activities;
create trigger trg_exam_activities_parent_clean
  before insert or update of parent_id on public.exam_activities
  for each row execute function public.guard_exam_parent_has_no_marks();

/* -------------------------------------------------------------------------- */
/* 5. A parent's maximum is the sum of its components                         */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_sync_parent_max()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_parent uuid := coalesce(new.parent_id, old.parent_id);
  v_total  numeric;
begin
  if v_parent is null then
    return coalesce(new, old);
  end if;

  select sum(coalesce(c.converts_to, c.max_marks)) into v_total
    from public.exam_activities c where c.parent_id = v_parent;

  -- The last component removed leaves the parent a leaf again, holding
  -- whatever maximum it had; a nought would fail the table's own CHECK.
  if v_total is null or v_total <= 0 then
    return coalesce(new, old);
  end if;

  -- Only when it actually differs: this fires the recalculation trigger on
  -- `exam_activities`, and an unconditional write would re-enter it forever.
  update public.exam_activities
     set max_marks = v_total
   where id = v_parent and max_marks is distinct from v_total;

  return coalesce(new, old);
end $$;

drop trigger if exists trg_exam_activities_sync_parent on public.exam_activities;
create trigger trg_exam_activities_sync_parent
  after insert or update of parent_id, max_marks, converts_to or delete
  on public.exam_activities
  for each row execute function public.exam_sync_parent_max();

/* -------------------------------------------------------------------------- */
/* 6. What one activity is worth, however deep it goes                        */
/*                                                                            */
/* One function, called for each TOP-LEVEL activity. A leaf answers from its   */
/* own mark; a parent answers by asking its children the same question. Every  */
/* rule 0105 established is preserved at each level, and therefore at every    */
/* level: conversion is applied, exempt leaves the denominator, absent stays   */
/* in it, and a component nobody has keyed yet is simply not counted.          */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_activity_score(p_activity uuid, p_student uuid)
returns table (value numeric, weight numeric, keyed boolean, all_absent boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  a          public.exam_activities%rowtype;
  v_children int;
  v_mark     public.exam_activity_marks%rowtype;
  v_value    numeric := 0;
  v_weight   numeric := 0;
  v_keyed    int := 0;
  v_absent   int := 0;
  child      record;
begin
  select * into a from public.exam_activities where id = p_activity;
  if not found then
    return;
  end if;

  select count(*) into v_children
    from public.exam_activities c where c.parent_id = p_activity;

  ---------------------------------------------------------------------------
  -- A leaf: 0105's arithmetic, unchanged.
  ---------------------------------------------------------------------------
  if v_children = 0 then
    weight := coalesce(a.converts_to, a.max_marks);

    select * into v_mark from public.exam_activity_marks
     where activity_id = p_activity and student_id = p_student;

    if not found or v_mark.presence = 'exempt'
       or (v_mark.presence = 'present' and v_mark.marks_obtained is null) then
      value := null; keyed := false; all_absent := false;
      return next; return;
    end if;

    if v_mark.presence = 'absent' then
      value := 0; keyed := true; all_absent := true;
      return next; return;
    end if;

    value := v_mark.marks_obtained * weight / a.max_marks;
    keyed := true; all_absent := false;
    return next; return;
  end if;

  ---------------------------------------------------------------------------
  -- A parent: the sum of its components, then scaled into its own conversion.
  ---------------------------------------------------------------------------
  for child in
    select c.id from public.exam_activities c
     where c.parent_id = p_activity and c.calc_included
     order by c.serial_no
  loop
    declare
      s record;
    begin
      select * into s from public.exam_activity_score(child.id, p_student);
      if s.keyed then
        v_value  := v_value + coalesce(s.value, 0);
        v_weight := v_weight + s.weight;
        v_keyed  := v_keyed + 1;
        if s.all_absent then v_absent := v_absent + 1; end if;
      end if;
    end;
  end loop;

  if v_keyed = 0 or v_weight <= 0 then
    value := null; weight := coalesce(a.converts_to, a.max_marks);
    keyed := false; all_absent := false;
    return next; return;
  end if;

  if a.converts_to is not null then
    value  := v_value * a.converts_to / v_weight;
    weight := a.converts_to;
  else
    value  := v_value;
    weight := v_weight;
  end if;

  keyed := true;
  all_absent := (v_absent = v_keyed);
  return next;
end $$;

revoke all on function public.exam_activity_score(uuid, uuid) from public, anon;
grant execute on function public.exam_activity_score(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. The roll-up totals TOP-LEVEL activities only                            */
/*                                                                            */
/* 0192's body, with the `scored` CTE and the custom-formula variables now     */
/* asking `exam_activity_score()` instead of reading one mark row. Everything   */
/* else — best-of denominators, the weighted-average rebase, the early return   */
/* for a graded subject, leaving an entered grade alone — is untouched, and     */
/* the do-block below re-proves each rather than trusting the copy.            */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_recalc_subject(p_map_id uuid, p_student_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  m            public.exam_subject_maps%rowtype;
  v_total      numeric := 0;
  v_out_of     numeric := 0;
  v_all_absent boolean := true;
  v_counted    int := 0;
  v_expected   int := 0;
  v_vars       jsonb := '{}'::jsonb;
begin
  select * into m from public.exam_subject_maps where id = p_map_id;
  if not found then
    delete from public.exam_marks
     where subject_map_id = p_map_id and student_id = p_student_id;
    return;
  end if;

  -- 0192: a graded subject's mark is somebody's opinion, not this function's.
  if m.entry_mode in ('grade', 'rating') then
    return;
  end if;

  if m.calc_method = 'custom' then
    select
      count(*),
      count(*) filter (where s.keyed),
      coalesce(jsonb_object_agg('a' || a.serial_no,
        round(case when s.all_absent then 0 else coalesce(s.value, 0) end, 4))
        filter (where s.keyed), '{}'::jsonb)
      || coalesce(jsonb_object_agg('m' || a.serial_no, s.weight), '{}'::jsonb),
      bool_and(s.all_absent) filter (where s.keyed)
      into v_expected, v_counted, v_vars, v_all_absent
      from public.exam_activities a
      cross join lateral public.exam_activity_score(a.id, p_student_id) s
     where a.subject_map_id = p_map_id
       and a.parent_id is null
       and a.calc_included;

    -- Every included component must be keyed, or the formula has a hole in it.
    if v_expected = 0 or v_counted <> v_expected then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    v_total  := public.exam_eval_formula(m.custom_formula, v_vars);
    v_out_of := m.custom_out_of;

    if v_total is null then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    v_total := least(greatest(v_total, 0), v_out_of);
  else
    with scored as (
      select s.value, s.weight, s.keyed, s.all_absent
        from public.exam_activities a
        cross join lateral public.exam_activity_score(a.id, p_student_id) s
       where a.subject_map_id = p_map_id
         and a.parent_id is null
         and a.calc_included
    ),
    ranked as (
      select *, row_number() over (order by value desc nulls last) as by_value,
                row_number() over (order by weight desc)           as by_weight
        from scored
    )
    select
      coalesce(sum(value) filter (
        where m.calc_method <> 'best_of' or by_value <= m.best_of_n), 0),
      coalesce(sum(weight) filter (
        where keyed and (m.calc_method <> 'best_of' or by_weight <= m.best_of_n)), 0),
      bool_and(all_absent) filter (where keyed),
      count(*) filter (where keyed)
      into v_total, v_out_of, v_all_absent, v_counted
      from ranked;

    if v_out_of is null or v_out_of <= 0 or v_counted = 0 then
      delete from public.exam_marks
       where subject_map_id = p_map_id and student_id = p_student_id;
      return;
    end if;

    if m.calc_method = 'weighted_average' then
      v_total  := round(v_total * 100 / v_out_of, 2);
      v_out_of := 100;
    end if;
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
  -- `grade` stays out of the update list. 0192.
end $$;

revoke all on function public.exam_recalc_subject(uuid, uuid) from public, anon;
grant execute on function public.exam_recalc_subject(uuid, uuid) to authenticated;


/* -------------------------------------------------------------------------- */
/* 8. Verification — by round trip                                            */
/*                                                                            */
/* The nesting is new, so it is proved; the arithmetic underneath it is old,   */
/* so it is proved AGAIN, because this migration rewrote the function that     */
/* performs it. Fixtures are chosen by JOIN, for 0192's reason: four separate  */
/* `limit 1`s find nothing the moment the first school is an empty tenant, and */
/* the block would print "structure only" and prove none of this.              */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_cs      uuid;
  v_cs_b    uuid;
  v_exam    uuid;
  v_map     uuid;
  v_map_b   uuid;
  v_written uuid;
  v_oral    uuid;
  v_theory  uuid;
  v_p1      uuid;
  v_p2      uuid;
  v_deep    uuid;
  v_mark    public.exam_marks%rowtype;
  v_act     public.exam_activities%rowtype;
  v_blocked boolean;
begin
  select st.school_id, st.class_id, st.id
    into v_school, v_class, v_student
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

  if v_school is null or v_session is null or v_class is null
     or v_student is null or v_cs is null or v_cs_b is null then
    raise notice '0194: no school, session, class, student or two class subjects; structure only';
    return;
  end if;

  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0194 verification exam', 'open')
  returning id into v_exam;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_exam, v_cs) returning id into v_map;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_exam, v_cs_b) returning id into v_map_b;

  ---------------------------------------------------------------------------
  -- 0105's arithmetic, re-proved against the rewritten roll-up.
  -- Written 80/100 converted to 20 = 16, plus Oral 8/10, out of 30.
  ---------------------------------------------------------------------------
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  values (v_school, v_map, 'Written', 1, 100, 20) returning id into v_written;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 10) returning id into v_oral;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_written, v_student, v_map, v_exam, 100, 80),
         (v_school, v_oral,    v_student, v_map, v_exam, 10, 8);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if not found or v_mark.max_marks <> 30 or v_mark.marks_obtained <> 24 then
    raise exception '0194: the rewritten roll-up changed 0105''s arithmetic (% out of %)',
      coalesce(v_mark.marks_obtained, -1), coalesce(v_mark.max_marks, -1);
  end if;

  ---------------------------------------------------------------------------
  -- Exempt leaves the denominator; absent stays in it. Both again.
  ---------------------------------------------------------------------------
  update public.exam_activity_marks set presence = 'exempt', marks_obtained = null
   where activity_id = v_oral and student_id = v_student;
  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;
  if v_mark.max_marks <> 20 or v_mark.marks_obtained <> 16 then
    raise exception '0194: exempt no longer leaves the denominator (% of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  update public.exam_activity_marks set presence = 'absent'
   where activity_id = v_oral and student_id = v_student;
  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;
  if v_mark.max_marks <> 30 or v_mark.marks_obtained <> 16 then
    raise exception '0194: absent no longer stays in the denominator (% of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  ---------------------------------------------------------------------------
  -- Splitting an activity that already carries marks is refused.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    insert into public.exam_activities
      (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
    values (v_school, v_map, 'Part A', 1, 50, v_written);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0194: an activity with marks was split into components';
  end if;

  ---------------------------------------------------------------------------
  -- The nesting itself. Theory out of 80, worth 70, split into two papers.
  ---------------------------------------------------------------------------
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  values (v_school, v_map_b, 'Theory', 1, 80, 70) returning id into v_theory;

  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
  values (v_school, v_map_b, 'Paper 1', 1, 40, v_theory) returning id into v_p1;

  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
  values (v_school, v_map_b, 'Paper 2', 2, 40, v_theory) returning id into v_p2;

  -- The parent's maximum is now its components', not the 80 that was typed.
  select * into v_act from public.exam_activities where id = v_theory;
  if v_act.max_marks <> 80 then
    raise exception '0194: the parent maximum was not derived (got %)', v_act.max_marks;
  end if;

  update public.exam_activities set max_marks = 30 where id = v_p2;
  select * into v_act from public.exam_activities where id = v_theory;
  if v_act.max_marks <> 70 then
    raise exception '0194: correcting a paper did not re-derive the parent (got %)', v_act.max_marks;
  end if;
  update public.exam_activities set max_marks = 40 where id = v_p2;

  ---------------------------------------------------------------------------
  -- A mark may not be keyed against a parent.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    insert into public.exam_activity_marks
      (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
    values (v_school, v_theory, v_student, v_map_b, v_exam, 80, 60);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0194: a mark was accepted against a parent activity';
  end if;

  ---------------------------------------------------------------------------
  -- The arithmetic through a level: 30 + 34 = 64 out of 80, scaled to 70 = 56.
  ---------------------------------------------------------------------------
  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_p1, v_student, v_map_b, v_exam, 40, 30),
         (v_school, v_p2, v_student, v_map_b, v_exam, 40, 34);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map_b and student_id = v_student;

  if not found then
    raise exception '0194: nesting produced no subject total at all';
  end if;
  if v_mark.max_marks <> 70 or v_mark.marks_obtained <> 56 then
    raise exception '0194: the nested total is % out of %, expected 56 out of 70',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  ---------------------------------------------------------------------------
  -- One paper unkeyed drops out of both sides: 30/40 scaled to 70 = 52.5.
  ---------------------------------------------------------------------------
  delete from public.exam_activity_marks
   where activity_id = v_p2 and student_id = v_student;

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map_b and student_id = v_student;
  if v_mark.marks_obtained <> 52.5 then
    raise exception '0194: an unkeyed paper did not leave the denominator (got %)',
      v_mark.marks_obtained;
  end if;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_p2, v_student, v_map_b, v_exam, 40, 34);

  ---------------------------------------------------------------------------
  -- Sibling serials: 1 under a different parent is fine, 1 twice is not.
  ---------------------------------------------------------------------------
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map_b, 'Practical', 2, 30) returning id into v_deep;

  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
  values (v_school, v_map_b, 'Lab', 1, 20, v_deep);

  v_blocked := false;
  begin
    insert into public.exam_activities
      (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
    values (v_school, v_map_b, 'Paper 1 again', 1, 10, v_theory);
  exception when unique_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0194: two components of one activity shared a serial number';
  end if;

  ---------------------------------------------------------------------------
  -- Depth stops at three, and a parent from another subject is refused.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    insert into public.exam_activities
      (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
    values (v_school, v_map_b, 'Section A', 1, 20,
            (select id from public.exam_activities where parent_id = v_theory and serial_no = 1));
    -- three deep is allowed; a fourth is not
    insert into public.exam_activities
      (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
    values (v_school, v_map_b, 'Question 1', 1, 10,
            (select id from public.exam_activities where name = 'Section A'));
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0194: components were nested four deep';
  end if;

  v_blocked := false;
  begin
    insert into public.exam_activities
      (school_id, subject_map_id, name, serial_no, max_marks, parent_id)
    values (v_school, v_map, 'Wrong subject', 9, 10, v_theory);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0194: a component was accepted under a parent in another subject';
  end if;

  ---------------------------------------------------------------------------
  -- An activity cannot become a component of its own component.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    update public.exam_activities set parent_id = v_p1 where id = v_theory;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0194: a cycle was accepted';
  end if;

  ---------------------------------------------------------------------------
  -- Undo.
  ---------------------------------------------------------------------------
  delete from public.exams where id = v_exam;

  if exists (select 1 from public.exam_activities where subject_map_id in (v_map, v_map_b)) then
    raise exception '0194: activities outlived the exam they belonged to';
  end if;

  raise notice '0194: verified — nesting arithmetic, derived parent max, leaf-only marks, sibling serials, depth cap, cycle guard, 0105 arithmetic intact';
end $$;

notify pgrst, 'reload schema';
