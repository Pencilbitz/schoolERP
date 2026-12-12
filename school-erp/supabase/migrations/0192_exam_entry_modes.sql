-- =============================================================================
-- 0192 — ENTRY MODE, AND A GRADE SOMEBODY TYPED.
--
-- EX-5 of docs/architecture/20-examination-engine-v2.md.
--
-- ── What could not be expressed before this ───────────────────────────────
-- Every mark in this module is a number, and every grade is derived from a
-- percentage by `grade_for()`. A school that grades Art as
-- Excellent / Good / Needs Improvement, or prints a grade-only co-scholastic
-- row, had no way to enter one: the only door into `exam_activity_marks` is
-- `marks_obtained numeric`, and the only door out of a grade is arithmetic.
--
-- So two things are added, and nothing existing changes shape:
--   1. `entry_mode` — how a subject or an activity is keyed:
--        marks | grade | marks_and_grade | rating
--   2. `grade` + `grade_source` on both mark tables, so a typed grade is
--      stored as itself and is distinguishable from a computed one (§42's
--      "clearly distinguish calculated grade and manually entered grade").
--
-- ── Why an ordinal scale is the same table as a percentage scale ──────────
-- Excellent / Good / Needs Improvement is a grade scale whose bands have no
-- percentage range — not a second kind of object. `grade_scales.scale_kind`
-- says which it is, and `grade_bands.min_percent` / `max_percent` become
-- nullable so an ordinal band can decline to answer a question it has no view
-- on. `grade_for()` is untouched and stays correct by construction: a null
-- range never satisfies `p_percent between min and max`, so an ordinal band can
-- never be returned by a percentage lookup, and an ordinal scale can never
-- silently start grading marks.
--
-- ── Why a grade-only subject cannot count towards the total ───────────────
-- A grade that was typed has no numerator and no denominator. If such a
-- subject reached `exam_results()` it would arrive with `marks_obtained` null,
-- and that function reads a null mark as "sat it and scored nothing" — which
-- is right for a paper somebody skipped and catastrophic for a subject that
-- has no papers. It would fail every child in the school in Art.
--
-- The product already has the exact concept for this — `counts_to_total`,
-- which is how a co-scholastic subject prints without moving the percentage —
-- so rather than teaching `exam_results()` a new exception, the two facts are
-- tied together by a CHECK: a grade-only subject cannot be counted, and a
-- grade-only activity cannot be included in a calculation. `exam_results()`,
-- `exam_recalc_subject()` and every one of the ten report views therefore need
-- no change and cannot drift from this rule later.
--
-- ── The one function that did have to change ──────────────────────────────
-- `exam_recalc_subject()` deletes the roll-up when a subject has nothing
-- computable under it, which is correct for a numeric subject whose marks were
-- all cleared — and would delete the hand-typed grade of a grade-only subject
-- the moment anybody edited the assessment. It now returns early for those,
-- leaving the row that a person, not the engine, is the author of.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A scale knows what kind of scale it is                                  */
/* -------------------------------------------------------------------------- */

alter table public.grade_scales
  add column if not exists scale_kind text not null default 'percent'
    check (scale_kind in ('percent', 'ordinal'));

comment on column public.grade_scales.scale_kind is
  'percent — bands carry a range and a grade is derived from a percentage. '
  'ordinal — bands are a list somebody picks from (Excellent / Good / …) and '
  'carry no range. grade_for() can only ever return a percent band, so an '
  'ordinal scale is invisible to the calculation engine by construction.';

/* -------------------------------------------------------------------------- */
/* 2. A band says more about itself — §4                                      */
/*                                                                            */
/* `grade_point`, `remark` and `sort_order` already existed. What the spec     */
/* asks for and 0071 did not carry: whether the band is a pass, a longer       */
/* description, and a colour for the screen.                                   */
/*                                                                            */
/* `is_pass` defaults TRUE so no existing band silently becomes a fail on the  */
/* day this runs — a school states its failing bands, and until it does the    */
/* pass/fail verdict continues to come from `exam_passfail_configs` exactly as */
/* it does today. This column records the school's statement; it does not yet  */
/* override the configured verdict, and nothing here reads it but the screens. */
/* -------------------------------------------------------------------------- */

alter table public.grade_bands
  add column if not exists is_pass boolean not null default true;
alter table public.grade_bands
  add column if not exists description text;
alter table public.grade_bands
  add column if not exists color text
    check (color is null or color ~ '^#[0-9a-fA-F]{6}$');

comment on column public.grade_bands.is_pass is
  'Whether this band is a pass. Descriptive: the verdict on a report card '
  'still comes from exam_passfail_configs, which knows about aggregates, grace '
  'and compartments that a single band cannot.';

/* An ordinal band has no range to give. */
alter table public.grade_bands alter column min_percent drop not null;
alter table public.grade_bands alter column max_percent drop not null;

/**
 * The range is required on a percent scale and refused on an ordinal one.
 *
 * A trigger rather than a CHECK because the answer lives on the parent scale,
 * and a CHECK may not look at another table. Written as a guard rather than
 * left to the editor because a band with a half-filled range grades nothing
 * and says nothing about why — 0027's lesson, one table over.
 */
create or replace function public.guard_grade_band_shape()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_kind text;
begin
  select s.scale_kind into v_kind from public.grade_scales s where s.id = new.scale_id;

  if v_kind = 'ordinal' then
    if new.min_percent is not null or new.max_percent is not null then
      raise exception 'A band on an ordinal scale has no percentage range'
        using hint = 'Excellent / Good / Needs Improvement are chosen, not calculated. Clear the range, or make the scale a percentage scale.';
    end if;
  else
    if new.min_percent is null or new.max_percent is null then
      raise exception 'A band on a percentage scale needs a range'
        using hint = 'Give % the marks it covers, from and to.', errcode = '23514';
    end if;
  end if;

  return new;
end $$;

drop trigger if exists trg_grade_bands_shape on public.grade_bands;
create trigger trg_grade_bands_shape before insert or update on public.grade_bands
  for each row execute function public.guard_grade_band_shape();

/* -------------------------------------------------------------------------- */
/* 3. Entry mode — §13, §41, §42                                              */
/* -------------------------------------------------------------------------- */

alter table public.exam_subject_maps
  add column if not exists entry_mode text not null default 'marks'
    check (entry_mode in ('marks', 'grade', 'marks_and_grade', 'rating'));

/* Null means "whatever the subject said", which is how grade_scale_id already
   defers upward. One inheritance rule for both, so a school setting a subject
   to grade entry does not have to repeat itself on every activity under it. */
alter table public.exam_activities
  add column if not exists entry_mode text
    check (entry_mode is null or entry_mode in ('marks', 'grade', 'marks_and_grade', 'rating'));

comment on column public.exam_subject_maps.entry_mode is
  'How this subject is keyed. marks — a number. grade — a grade picked from the '
  'scale, entered against the subject itself. marks_and_grade — a number, with '
  'the grade derived unless somebody overrides it. rating — a grade scale used '
  'as a skill rating (Excellent / Good / …), which is grade entry by another name.';

comment on column public.exam_activities.entry_mode is
  'Null inherits the subject''s mode, exactly as a null grade_scale_id does.';

/**
 * The tie described in the header: something that has no number cannot be in
 * the arithmetic. Enforced here so `exam_results()` and `exam_recalc_subject()`
 * stay unaware that grade entry exists.
 */
alter table public.exam_subject_maps
  drop constraint if exists exam_subject_maps_graded_not_counted;
alter table public.exam_subject_maps
  add constraint exam_subject_maps_graded_not_counted
  check (entry_mode in ('marks', 'marks_and_grade') or not counts_to_total);

alter table public.exam_activities
  drop constraint if exists exam_activities_graded_not_included;
alter table public.exam_activities
  add constraint exam_activities_graded_not_included
  check (entry_mode is null or entry_mode in ('marks', 'marks_and_grade') or not calc_included);

/* -------------------------------------------------------------------------- */
/* 4. A grade that was typed                                                  */
/* -------------------------------------------------------------------------- */

alter table public.exam_activity_marks
  add column if not exists grade text;
alter table public.exam_activity_marks
  add column if not exists grade_source text
    check (grade_source is null or grade_source in ('entered', 'computed'));

alter table public.exam_marks
  add column if not exists grade text;
alter table public.exam_marks
  add column if not exists grade_source text
    check (grade_source is null or grade_source in ('entered', 'computed'));

do $$
begin
  -- A grade without a lineage is the ambiguity §42 asks us to remove.
  alter table public.exam_activity_marks
    drop constraint if exists exam_activity_marks_grade_has_source;
  alter table public.exam_activity_marks
    add constraint exam_activity_marks_grade_has_source
    check ((grade is null) = (grade_source is null));

  alter table public.exam_marks
    drop constraint if exists exam_marks_grade_has_source;
  alter table public.exam_marks
    add constraint exam_marks_grade_has_source
    check ((grade is null) = (grade_source is null));
end $$;

comment on column public.exam_marks.grade_source is
  'entered — a person chose it. computed — derived from the percentage. The '
  'roll-up never overwrites an entered grade, so a teacher''s override of a '
  'calculated grade survives the next recalculation.';

/* -------------------------------------------------------------------------- */
/* 5. Which scale applies, and whether a grade is on it                       */
/*                                                                            */
/* activity → subject → school default, the resolution order 0104 established. */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_scale_for_map(p_map_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
           m.grade_scale_id,
           (select d.id from public.grade_scales d
             where d.school_id = m.school_id and d.is_default limit 1))
    from public.exam_subject_maps m where m.id = p_map_id
$$;

create or replace function public.exam_scale_for_activity(p_activity_id uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(a.grade_scale_id, public.exam_scale_for_map(a.subject_map_id))
    from public.exam_activities a where a.id = p_activity_id
$$;

/** The mode an activity is really in, once inheritance is applied. */
create or replace function public.exam_entry_mode_for_activity(p_activity_id uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(a.entry_mode, m.entry_mode, 'marks')
    from public.exam_activities a
    join public.exam_subject_maps m on m.id = a.subject_map_id
   where a.id = p_activity_id
$$;

revoke all on function public.exam_scale_for_map(uuid) from public, anon;
revoke all on function public.exam_scale_for_activity(uuid) from public, anon;
revoke all on function public.exam_entry_mode_for_activity(uuid) from public, anon;
grant execute on function public.exam_scale_for_map(uuid) to authenticated;
grant execute on function public.exam_scale_for_activity(uuid) to authenticated;
grant execute on function public.exam_entry_mode_for_activity(uuid) to authenticated;

/**
 * A grade must exist on the scale it claims to be from.
 *
 * §41: "Allow configured grades only. Do not allow invalid grades." An import
 * or a stale dropdown is exactly how a 'B+' arrives at a scale that stops at
 * 'B', and a report card would print it without complaint.
 */
create or replace function public.guard_exam_activity_mark_grade()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_mode  text;
  v_scale uuid;
begin
  if new.grade is null then return new; end if;

  new.grade := btrim(new.grade);
  v_mode := public.exam_entry_mode_for_activity(new.activity_id);

  if v_mode = 'marks' then
    raise exception 'This component is marked out of a number, not graded'
      using hint = 'Change the activity''s entry mode before entering a grade against it.';
  end if;

  v_scale := public.exam_scale_for_activity(new.activity_id);

  if not exists (select 1 from public.grade_bands b
                  where b.scale_id = v_scale and b.grade = new.grade) then
    raise exception '% is not a grade on this component''s scale', new.grade
      using hint = 'Pick a grade from the scale, or add it in Examination settings.';
  end if;

  if new.grade_source is null then new.grade_source := 'entered'; end if;
  return new;
end $$;

drop trigger if exists trg_exam_activity_marks_grade on public.exam_activity_marks;
create trigger trg_exam_activity_marks_grade
  before insert or update of grade on public.exam_activity_marks
  for each row execute function public.guard_exam_activity_mark_grade();

create or replace function public.guard_exam_mark_grade()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_mode  text;
  v_scale uuid;
begin
  if new.grade is null then return new; end if;

  new.grade := btrim(new.grade);

  -- A subject-level grade is only checkable when the mark came in through a
  -- subject map; the 0071 lineage has no scale of its own to check against.
  if new.subject_map_id is null then
    if new.grade_source is null then new.grade_source := 'entered'; end if;
    return new;
  end if;

  select m.entry_mode, public.exam_scale_for_map(m.id)
    into v_mode, v_scale
    from public.exam_subject_maps m where m.id = new.subject_map_id;

  -- The same rule the activity guard applies one level down: a subject keyed
  -- as a number has no grade of its own to hold. `marks_and_grade` is the mode
  -- a school picks when it wants to override a calculated grade — §42.
  if v_mode = 'marks' then
    raise exception 'This subject is marked out of a number, not graded'
      using hint = 'Set the subject''s entry mode to "Marks and grade" to record a grade against it.';
  end if;

  if not exists (select 1 from public.grade_bands b
                  where b.scale_id = v_scale and b.grade = new.grade) then
    raise exception '% is not a grade on this subject''s scale', new.grade
      using hint = 'Pick a grade from the scale, or add it in Examination settings.';
  end if;

  if new.grade_source is null then new.grade_source := 'entered'; end if;
  return new;
end $$;

drop trigger if exists trg_exam_marks_grade on public.exam_marks;
create trigger trg_exam_marks_grade
  before insert or update of grade on public.exam_marks
  for each row execute function public.guard_exam_mark_grade();

/* -------------------------------------------------------------------------- */
/* 6. The roll-up leaves a hand-typed grade alone                             */
/*                                                                            */
/* 0106's body, with one guard added at the top. Everything else — custom      */
/* formulas, best-of denominators, exempt leaving the denominator, absent      */
/* staying in it — is unchanged, and the do-block below re-proves it rather    */
/* than assuming the copy was faithful.                                        */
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

  /**
   * 0192: a graded subject's mark is somebody's opinion, not this function's
   * output. Deleting it because there is nothing to add up would erase a
   * teacher's entry every time the assessment was edited.
   */
  if m.entry_mode in ('grade', 'rating') then
    return;
  end if;

  if m.calc_method = 'custom' then
    select
      count(*),
      count(*) filter (where am.id is not null and am.presence <> 'exempt'),
      coalesce(jsonb_object_agg('a' || a.serial_no,
        case when am.presence = 'absent' then 0
             else round(coalesce(am.marks_obtained, 0)
                        * coalesce(a.converts_to, a.max_marks) / a.max_marks, 4) end)
        filter (where am.id is not null), '{}'::jsonb)
      || coalesce(jsonb_object_agg('m' || a.serial_no, coalesce(a.converts_to, a.max_marks)), '{}'::jsonb),
      bool_and(am.presence = 'absent') filter (where am.id is not null)
      into v_expected, v_counted, v_vars, v_all_absent
      from public.exam_activities a
      left join public.exam_activity_marks am
        on am.activity_id = a.id and am.student_id = p_student_id
     where a.subject_map_id = p_map_id
       and a.calc_included;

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
      select
        a.id,
        coalesce(a.converts_to, a.max_marks)                                 as weight,
        case
          when am.presence = 'exempt' then null
          when am.presence = 'absent' then 0
          when am.marks_obtained is null then null
          else am.marks_obtained * coalesce(a.converts_to, a.max_marks) / a.max_marks
        end                                                                  as value,
        am.presence
        from public.exam_activities a
        left join public.exam_activity_marks am
          on am.activity_id = a.id and am.student_id = p_student_id
       where a.subject_map_id = p_map_id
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
        where value is not null and (m.calc_method <> 'best_of' or by_weight <= m.best_of_n)), 0),
      bool_and(presence = 'absent') filter (where value is not null),
      count(*) filter (where value is not null)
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
  -- `grade` is deliberately absent from the update list: an override typed by
  -- a teacher outlives the next recalculation. §42.
end $$;

revoke all on function public.exam_recalc_subject(uuid, uuid) from public, anon;
grant execute on function public.exam_recalc_subject(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Verification — by round trip                                            */
/*                                                                            */
/* Every claim above is performed, asserted and undone: the band-shape guard   */
/* in both directions, the graded-cannot-count tie, an invalid grade refused,  */
/* a valid one accepted and stamped, a grade refused against a numeric         */
/* component, a hand-typed subject grade surviving a recalculation, and — the  */
/* one this migration could most easily have broken — 0105's conversion        */
/* arithmetic still producing 24 out of 30 after the function was rewritten.   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_cs      uuid;
  v_cs_b    uuid;
  v_student uuid;
  v_exam    uuid;
  v_map     uuid;
  v_map_b   uuid;
  v_written uuid;
  v_oral    uuid;
  v_art     uuid;
  v_scale   uuid;
  v_mark    public.exam_marks%rowtype;
  v_amark   public.exam_activity_marks%rowtype;
  v_blocked boolean;
begin
  /**
   * Chosen by JOIN rather than by four independent `limit 1`s. Picking the
   * first school and then the first class and then a student of that class
   * finds nothing the moment the first school is the empty demo tenant — and
   * the block would print "structure only" and prove none of what follows.
   */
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
    raise notice '0192: no school, session, class, student or two class subjects to verify against; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- An ordinal scale, and the band-shape guard in both directions.
  ---------------------------------------------------------------------------
  insert into public.grade_scales (school_id, name, scale_kind)
  values (v_school, '0192 verification scale', 'ordinal')
  returning id into v_scale;

  v_blocked := false;
  begin
    insert into public.grade_bands (school_id, scale_id, grade, min_percent, max_percent)
    values (v_school, v_scale, 'Excellent', 90, 100);
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0192: an ordinal band was allowed a percentage range';
  end if;

  insert into public.grade_bands (school_id, scale_id, grade, is_pass, sort_order)
  values (v_school, v_scale, 'Excellent', true, 1),
         (v_school, v_scale, 'Good',      true, 2),
         (v_school, v_scale, 'Needs work', false, 3);

  -- ... and a percent band still insists on its range.
  v_blocked := false;
  begin
    update public.grade_scales set scale_kind = 'percent' where id = v_scale;
    insert into public.grade_bands (school_id, scale_id, grade)
    values (v_school, v_scale, 'Z0192');
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0192: a percentage band was accepted without a range';
  end if;
  update public.grade_scales set scale_kind = 'ordinal' where id = v_scale;

  -- An ordinal band must stay invisible to a percentage lookup, or a school
  -- adding a rating scale would start seeing 'Excellent' on its mark sheets.
  if public.grade_for(v_school, 95, v_scale) is not null then
    raise exception '0192: grade_for answered from an ordinal scale';
  end if;

  ---------------------------------------------------------------------------
  -- Set-up: one numeric subject, one graded subject.
  ---------------------------------------------------------------------------
  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0192 verification exam', 'open')
  returning id into v_exam;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_exam, v_cs)
  returning id into v_map;

  -- A graded subject that still claims to count is the mistake that would fail
  -- every child in the school in Art.
  v_blocked := false;
  begin
    insert into public.exam_subject_maps
      (school_id, exam_id, class_subject_id, entry_mode, counts_to_total)
    values (v_school, v_exam, v_cs_b, 'grade', true);
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0192: a grade-only subject was allowed to count towards the total';
  end if;

  insert into public.exam_subject_maps
    (school_id, exam_id, class_subject_id, entry_mode, counts_to_total, grade_scale_id)
  values (v_school, v_exam, v_cs_b, 'grade', false, v_scale)
  returning id into v_map_b;

  ---------------------------------------------------------------------------
  -- 0105's arithmetic, re-proved against the rewritten function.
  ---------------------------------------------------------------------------
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  values (v_school, v_map, 'Written', 1, 100, 20)
  returning id into v_written;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 10)
  returning id into v_oral;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_written, v_student, v_map, v_exam, 100, 80),
         (v_school, v_oral,    v_student, v_map, v_exam, 10, 8);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if not found or v_mark.max_marks <> 30 or v_mark.marks_obtained <> 24 then
    raise exception '0192: the rewritten roll-up changed 0105''s arithmetic (% out of %)',
      coalesce(v_mark.marks_obtained, -1), coalesce(v_mark.max_marks, -1);
  end if;

  ---------------------------------------------------------------------------
  -- A grade may not be typed against a component keyed as a number.
  ---------------------------------------------------------------------------
  v_blocked := false;
  begin
    update public.exam_activity_marks set grade = 'Good'
     where activity_id = v_oral and student_id = v_student;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0192: a grade was accepted against a marks-only component';
  end if;

  ---------------------------------------------------------------------------
  -- A graded activity: invalid grade refused, valid grade stamped.
  ---------------------------------------------------------------------------
  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks,
     entry_mode, calc_included, grade_scale_id)
  values (v_school, v_map, 'Class participation', 3, 100, 'rating', false, v_scale)
  returning id into v_art;

  v_blocked := false;
  begin
    insert into public.exam_activity_marks
      (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, grade)
    values (v_school, v_art, v_student, v_map, v_exam, 100, 'B+');
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0192: a grade that is not on the scale was accepted';
  end if;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, grade)
  values (v_school, v_art, v_student, v_map, v_exam, 100, 'Good');

  select * into v_amark from public.exam_activity_marks
   where activity_id = v_art and student_id = v_student;

  if v_amark.grade_source is distinct from 'entered' then
    raise exception '0192: a typed grade was not stamped as entered (got %)',
      coalesce(v_amark.grade_source, 'null');
  end if;

  -- ... and it did not disturb the subject total, because it is not included.
  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;
  if v_mark.max_marks <> 30 or v_mark.marks_obtained <> 24 then
    raise exception '0192: a rated component moved the subject total (% out of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  ---------------------------------------------------------------------------
  -- A hand-typed subject grade survives a recalculation.
  ---------------------------------------------------------------------------
  insert into public.exam_marks
    (school_id, exam_id, student_id, subject_map_id, class_id, max_marks, grade)
  select v_school, v_exam, v_student, v_map_b, v_class, 100, 'Excellent';

  perform public.exam_recalc_subject(v_map_b, v_student);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map_b and student_id = v_student;

  if not found then
    raise exception '0192: recalculation deleted a hand-typed subject grade';
  end if;
  if v_mark.grade is distinct from 'Excellent' or v_mark.grade_source is distinct from 'entered' then
    raise exception '0192: a hand-typed subject grade came back as % / %',
      coalesce(v_mark.grade, 'null'), coalesce(v_mark.grade_source, 'null');
  end if;

  ---------------------------------------------------------------------------
  -- An override on a computed subject outlives the next recalculation.
  ---------------------------------------------------------------------------
  -- A marks-only subject refuses a grade, for the reason the activity guard
  -- refuses one: there is nowhere for it to have come from.
  v_blocked := false;
  begin
    update public.exam_marks set grade = 'Good'
     where subject_map_id = v_map and student_id = v_student;
  exception when others then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0192: a grade was accepted against a marks-only subject';
  end if;

  update public.exam_subject_maps
     set entry_mode = 'marks_and_grade', grade_scale_id = v_scale
   where id = v_map;

  update public.exam_marks set grade = 'Good'
   where subject_map_id = v_map and student_id = v_student;

  perform public.exam_recalc_subject(v_map, v_student);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_student;

  if v_mark.grade is distinct from 'Good' then
    raise exception '0192: recalculation overwrote a teacher''s grade override (got %)',
      coalesce(v_mark.grade, 'null');
  end if;
  if v_mark.marks_obtained <> 24 then
    raise exception '0192: the override stopped the marks recalculating (got %)',
      v_mark.marks_obtained;
  end if;

  ---------------------------------------------------------------------------
  -- Undo.
  ---------------------------------------------------------------------------
  delete from public.exams where id = v_exam;
  delete from public.grade_bands where scale_id = v_scale;
  delete from public.grade_scales where id = v_scale;

  if exists (select 1 from public.exam_marks where subject_map_id in (v_map, v_map_b)) then
    raise exception '0192: marks outlived the exam they belonged to';
  end if;

  raise notice '0192: verified — band shape, ordinal invisibility, graded-cannot-count, grade validation, entered-grade survival, 0105 arithmetic intact';
end $$;

notify pgrst, 'reload schema';
