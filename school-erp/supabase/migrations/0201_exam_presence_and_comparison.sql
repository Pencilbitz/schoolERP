-- =============================================================================
-- 0197 — MORE WAYS TO MISS A PAPER, AND CLASS-AGAINST-CLASS.
--
-- EX-9 / EG-8 and EG-6 of docs/architecture/20-examination-engine-v2.md —
-- §40 and §25–§29.
--
-- ── §40's statuses, and the decision each one forces ──────────────────────
-- The specification asks for Present / Absent / Medical / Exempted /
-- Malpractice / Not Applicable, and insists none of them is stored as a mark of
-- zero. This module has had three since 0105. Adding the other three is one
-- constraint — but each new status silently answers an arithmetic question, and
-- getting it wrong changes children's results:
--
--   Does it score a zero and stay in the denominator (like `absent`),
--   or does it come out of the denominator altogether (like `exempt`)?
--
--   medical        — out. A child in hospital did not decline to sit the paper.
--                    Marking them out of it and awarding nothing would fail
--                    them for being ill.
--   not_applicable — out. The component does not apply to this child at all,
--                    so there is nothing for it to be part of.
--   malpractice    — IN, scoring zero. This is the one status that is a
--                    finding against the child rather than a circumstance, and
--                    removing the paper from their total would make cheating
--                    on it strictly better than sitting it badly.
--
-- That rule lives in `exam_presence_scores_zero()` — one function, so the
-- roll-up, the report card and any future report cannot each decide separately.
--
-- ── §25–§29, and the trap in building them ────────────────────────────────
-- Comparison is class against class, section against section, stream against
-- stream. All three are `vw_exam_rank_list` grouped differently — which also
-- means they agree with the rank list and the pass/fail summary by
-- construction, rather than being a second opinion about the same children.
--
-- But that view's scope is `distinct (exam, class, section)` from `exam_marks`,
-- and `students.section_id` is nullable. A class where some children have no
-- section produces BOTH a (class, section A) scope row and a (class, null) one
-- — and `exam_results(exam, class, null)` returns the whole class, section A
-- included. Grouping naively would count those children twice and quietly move
-- every average. So each comparison de-duplicates to one row per student
-- first, preferring the row that names a section.
--
-- Streams need no new axis: `classes.stream_id` has meant "this class is the
-- Science stream" since 0015, so a stream comparison is a join, not a table.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The statuses — §40                                                      */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_name text;
begin
  -- Found by shape rather than assumed by name: the constraint was written
  -- inline in 0105 and its generated name is not something to guess at.
  select con.conname into v_name
    from pg_constraint con
   where con.conrelid = 'public.exam_activity_marks'::regclass
     and con.contype = 'c'
     and pg_get_constraintdef(con.oid) like '%exempt%'
     and pg_get_constraintdef(con.oid) like '%presence%';

  if v_name is not null then
    execute format('alter table public.exam_activity_marks drop constraint %I', v_name);
  end if;
end $$;

alter table public.exam_activity_marks
  add constraint exam_activity_marks_presence_check
  check (presence in ('present', 'absent', 'exempt', 'medical', 'malpractice', 'not_applicable'));

comment on column public.exam_activity_marks.presence is
  'Why there is no mark. Never stored as a mark of zero (§40). Whether the '
  'component still counts in the denominator is exam_presence_scores_zero().';

/**
 * The one place the arithmetic question is answered.
 *
 * True  — the child scores nothing for it and the component stays in the total.
 * False — the component comes out of the total on both sides.
 *
 * `present` is neither: it means there IS a mark, and this is never asked.
 */
create or replace function public.exam_presence_scores_zero(p_presence text)
returns boolean language sql immutable set search_path = '' as $$
  select p_presence in ('absent', 'malpractice')
$$;

revoke all on function public.exam_presence_scores_zero(text) from public, anon;
grant execute on function public.exam_presence_scores_zero(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The scorer learns the new statuses                                      */
/*                                                                            */
/* 0194's body, with the two `presence` tests replaced by the function above.  */
/* Nothing else changes, and the do-block re-proves the arithmetic rather than */
/* trusting the copy.                                                          */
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

  if v_children = 0 then
    weight := coalesce(a.converts_to, a.max_marks);

    select * into v_mark from public.exam_activity_marks
     where activity_id = p_activity and student_id = p_student;

    -- Nothing keyed, or a status that takes the component out of the total.
    if not found
       or (v_mark.presence <> 'present' and not public.exam_presence_scores_zero(v_mark.presence))
       or (v_mark.presence = 'present' and v_mark.marks_obtained is null) then
      value := null; keyed := false; all_absent := false;
      return next; return;
    end if;

    if public.exam_presence_scores_zero(v_mark.presence) then
      value := 0; keyed := true; all_absent := true;
      return next; return;
    end if;

    value := v_mark.marks_obtained * weight / a.max_marks;
    keyed := true; all_absent := false;
    return next; return;
  end if;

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
/* 3. Comparison — §25 to §29                                                 */
/* -------------------------------------------------------------------------- */

/**
 * One row per student per assessment, whatever the scope rows did. See the
 * header: without this a class with unsectioned children is counted twice.
 * `nulls last` keeps the row that names a section, which is the one whose
 * rank and section average mean something.
 */
/**
 * ── Why the verdict is resolved against the school's own labels ────────────
 * `result_status` is a LABEL, not a code: `exam_passfail_configs` lets a school
 * call a failure "Fail", "Not promoted" or anything else, and 0106 prints it
 * as written. Counting failures with `result_status ilike 'fail%'` therefore
 * works for the default and silently reports zero failures for any school that
 * renamed it — the worst kind of wrong, because the number still looks
 * plausible. The config that produced the label is asked instead.
 *
 * Compartment is deliberately neither a pass nor a fail: it is the third
 * outcome a school configured on purpose, and folding it into either would
 * misreport exactly the children it was invented for.
 */
create or replace view public.vw_exam_student_result
with (security_invoker = true) as
select distinct on (rl.exam_id, rl.student_id)
  rl.school_id, rl.exam_id, rl.exam_name, rl.class_id, rl.class_name,
  rl.section_id, rl.section_name, rl.student_id, rl.student_name,
  rl.percent, rl.grade, rl.result_status,
  (rl.result_status is not null
     and rl.result_status = coalesce(pf.label_pass, 'Pass'))          as is_pass,
  (rl.result_status is not null
     and rl.result_status = coalesce(pf.label_fail, 'Fail'))          as is_fail,
  (rl.result_status is not null
     and rl.result_status = coalesce(pf.label_compartment, 'Compartment')) as is_compartment
  from public.vw_exam_rank_list rl
  left join lateral public.exam_passfail_config(rl.exam_id, rl.class_id) pf on true
 order by rl.exam_id, rl.student_id, rl.section_id nulls last;

comment on view public.vw_exam_student_result is
  'One row per student per assessment, with the verdict resolved against the '
  'school''s own pass/fail labels — the de-duplicated base every comparison in '
  '§25–§29 is grouped from (0197).';

create or replace view public.vw_exam_class_comparison
with (security_invoker = true) as
select
  r.school_id, r.exam_id, r.exam_name, r.class_id, r.class_name,
  count(*)::int                                                    as students,
  round(avg(r.percent), 2)                                         as average_percent,
  max(r.percent)                                                   as highest_percent,
  min(r.percent)                                                   as lowest_percent,
  round(percentile_cont(0.5) within group (order by r.percent)::numeric, 2) as median_percent,
  count(*) filter (where r.is_pass)::int                            as passed,
  count(*) filter (where r.is_fail)::int                            as failed,
  count(*) filter (where r.is_compartment)::int                     as compartment,
  round(count(*) filter (where r.is_pass) * 100.0
        / nullif(count(*) filter (where r.result_status is not null), 0), 2) as pass_percent
  from public.vw_exam_student_result r
 group by r.school_id, r.exam_id, r.exam_name, r.class_id, r.class_name;

create or replace view public.vw_exam_section_comparison
with (security_invoker = true) as
select
  r.school_id, r.exam_id, r.exam_name, r.class_id, r.class_name,
  r.section_id, r.section_name,
  count(*)::int                                                    as students,
  round(avg(r.percent), 2)                                         as average_percent,
  max(r.percent)                                                   as highest_percent,
  min(r.percent)                                                   as lowest_percent,
  count(*) filter (where r.is_pass)::int                            as passed,
  count(*) filter (where r.is_fail)::int                            as failed,
  count(*) filter (where r.is_compartment)::int                     as compartment,
  round(count(*) filter (where r.is_pass) * 100.0
        / nullif(count(*) filter (where r.result_status is not null), 0), 2) as pass_percent
  from public.vw_exam_student_result r
 where r.section_id is not null
 group by r.school_id, r.exam_id, r.exam_name, r.class_id, r.class_name,
          r.section_id, r.section_name;

/**
 * §27. A stream is `classes.stream_id`, which has meant "this class is the
 * Science stream" since 0015 — so Class 11 Science and Class 11 Commerce are
 * already separate classes and this is a join rather than a new axis.
 */
create or replace view public.vw_exam_stream_comparison
with (security_invoker = true) as
select
  r.school_id, r.exam_id, r.exam_name,
  s.id   as stream_id,
  s.name as stream_name,
  count(*)::int                                                    as students,
  count(distinct r.class_id)::int                                  as classes,
  round(avg(r.percent), 2)                                         as average_percent,
  max(r.percent)                                                   as highest_percent,
  min(r.percent)                                                   as lowest_percent,
  count(*) filter (where r.is_pass)::int                            as passed,
  count(*) filter (where r.is_fail)::int                            as failed,
  count(*) filter (where r.is_compartment)::int                     as compartment,
  round(count(*) filter (where r.is_pass) * 100.0
        / nullif(count(*) filter (where r.result_status is not null), 0), 2) as pass_percent
  from public.vw_exam_student_result r
  join public.classes c on c.id = r.class_id
  join public.streams s on s.id = c.stream_id
 group by r.school_id, r.exam_id, r.exam_name, s.id, s.name;


/* -------------------------------------------------------------------------- */
/* 4. Verification — by round trip, and through a signed-in caller            */
/*                                                                            */
/* The comparison views run `exam_results()`, which refuses a caller without   */
/* `exams` access — and the migration owner has no `auth.uid()`, so querying   */
/* them as the owner would raise rather than answer. 0040's trick is used: act */
/* as a real administrator for the second half, which also means the views are */
/* proved through the same gate a screen goes through.                         */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_cs      uuid;
  v_a       uuid;
  v_b       uuid;
  v_b_sec   uuid;
  v_exam    uuid;
  v_map     uuid;
  v_written uuid;
  v_oral    uuid;
  v_actor   uuid;
  v_mark    public.exam_marks%rowtype;
  v_rank    int;
  v_dedup   int;
  v_roll    int;
  v_row     record;
  v_blocked boolean;
begin
  select st.school_id, st.class_id
    into v_school, v_class
    from public.students st
   where st.status = 'active'
     and st.section_id is not null
     and (select count(*) from public.class_subjects cs where cs.class_id = st.class_id) >= 1
     and (select count(*) from public.students o
           where o.class_id = st.class_id and o.status = 'active' and o.section_id is not null) >= 2
   limit 1;

  if v_school is null then
    raise notice '0197: no class with two sectioned students; structure only';
    return;
  end if;

  select a.id into v_session
    from public.academic_sessions a where a.school_id = v_school limit 1;
  select cs.id into v_cs
    from public.class_subjects cs where cs.class_id = v_class order by cs.id limit 1;

  select id into v_a from public.students
   where class_id = v_class and status = 'active' and section_id is not null order by id limit 1;
  select id, section_id into v_b, v_b_sec from public.students
   where class_id = v_class and status = 'active' and section_id is not null and id <> v_a
   order by id limit 1;

  if v_session is null or v_cs is null or v_b is null then
    raise notice '0197: no session, allocation or second student; structure only';
    return;
  end if;

  ---------------------------------------------------------------------------
  -- PART A — what each status does to the arithmetic.
  ---------------------------------------------------------------------------
  insert into public.exams (school_id, academic_session_id, name, status)
  values (v_school, v_session, '0197 verification exam', 'open')
  returning id into v_exam;

  insert into public.exam_subject_maps (school_id, exam_id, class_subject_id)
  values (v_school, v_exam, v_cs) returning id into v_map;

  insert into public.exam_activities
    (school_id, subject_map_id, name, serial_no, max_marks, converts_to)
  values (v_school, v_map, 'Written', 1, 100, 20) returning id into v_written;

  insert into public.exam_activities (school_id, subject_map_id, name, serial_no, max_marks)
  values (v_school, v_map, 'Oral', 2, 10) returning id into v_oral;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_written, v_a, v_map, v_exam, 100, 80),
         (v_school, v_oral,    v_a, v_map, v_exam, 10, 8);

  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_a;
  if v_mark.max_marks <> 30 or v_mark.marks_obtained <> 24 then
    raise exception '0197: the rewritten scorer changed the arithmetic (% of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  -- medical: out of the denominator. A child in hospital is not marked out of
  -- a paper they were never able to sit.
  update public.exam_activity_marks set presence = 'medical', marks_obtained = null
   where activity_id = v_oral and student_id = v_a;
  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_a;
  if v_mark.max_marks <> 20 or v_mark.marks_obtained <> 16 then
    raise exception '0197: medical did not leave the denominator (% of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  -- not_applicable: also out.
  update public.exam_activity_marks set presence = 'not_applicable'
   where activity_id = v_oral and student_id = v_a;
  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_a;
  if v_mark.max_marks <> 20 then
    raise exception '0197: not_applicable did not leave the denominator (out of %)',
      v_mark.max_marks;
  end if;

  -- malpractice: scores nothing and STAYS in. Otherwise cheating on a paper
  -- would be strictly better than sitting it badly.
  update public.exam_activity_marks set presence = 'malpractice'
   where activity_id = v_oral and student_id = v_a;
  select * into v_mark from public.exam_marks
   where subject_map_id = v_map and student_id = v_a;
  if v_mark.max_marks <> 30 or v_mark.marks_obtained <> 16 then
    raise exception '0197: malpractice did not score zero inside the total (% of %)',
      v_mark.marks_obtained, v_mark.max_marks;
  end if;

  v_blocked := false;
  begin
    update public.exam_activity_marks set presence = 'sulking'
     where activity_id = v_oral and student_id = v_a;
  exception when check_violation then
    v_blocked := true;
  end;
  if not v_blocked then
    raise exception '0197: the presence check stopped refusing nonsense';
  end if;

  ---------------------------------------------------------------------------
  -- PART B — the comparison views, through a signed-in administrator.
  ---------------------------------------------------------------------------
  select p.id into v_actor
    from public.profiles p
   where p.school_id = v_school and p.role in ('admin', 'super_admin')
   order by p.role limit 1;

  if v_actor is null then
    delete from public.exams where id = v_exam;
    raise notice '0197: no administrator to act as; part A verified, comparison views not';
    return;
  end if;

  -- The second child has no section, which is what makes the rank list count
  -- the FIRST one twice. Restored below.
  update public.students set section_id = null where id = v_b;

  insert into public.exam_activity_marks
    (school_id, activity_id, student_id, subject_map_id, exam_id, max_marks, marks_obtained)
  values (v_school, v_written, v_b, v_map, v_exam, 100, 40);

  -- A failure the school does not call "Fail".
  insert into public.exam_passfail_configs
    (school_id, exam_id, mode, min_aggregate_percent, label_fail)
  values (v_school, v_exam, 'aggregate', 99, 'Not promoted');

  perform set_config('request.jwt.claims', json_build_object('sub', v_actor)::text, true);

  if public.current_school_id() is distinct from v_school then
    raise exception '0197: could not establish a school context to verify against';
  end if;

  /**
   * The expectation is the CLASS ROLL, not the number of children with marks:
   * `exam_results()` returns every active child in the class, because a report
   * on an assessment has to be able to say who has nothing yet.
   */
  select count(*) into v_roll
    from public.students where class_id = v_class and status = 'active';

  select count(*) into v_rank from public.vw_exam_rank_list where exam_id = v_exam;
  select count(*) into v_dedup from public.vw_exam_student_result where exam_id = v_exam;

  -- The hazard is real: the unsectioned child produces a second scope row,
  -- and `exam_results(exam, class, null)` returns the whole class again.
  if v_rank <= v_dedup then
    raise exception '0197: expected the rank list to double-count (rank %, deduped %)',
      v_rank, v_dedup;
  end if;

  -- ... and the comparison base removes it: one row per child on the roll.
  if v_dedup <> v_roll then
    raise exception '0197: the comparison base holds % row(s) for a roll of %', v_dedup, v_roll;
  end if;

  select * into v_row from public.vw_exam_class_comparison
   where exam_id = v_exam and class_id = v_class;

  if not found then
    raise exception '0197: the class comparison returned nothing';
  end if;
  if v_row.students <> v_roll then
    raise exception '0197: the class comparison counted % children, expected %',
      v_row.students, v_roll;
  end if;

  -- The renamed verdict is still recognised as a failure. Nobody can pass a
  -- 99%% aggregate rule here, so a single pass would mean the label comparison
  -- had fallen back to something that does not match.
  if v_row.failed < 1 then
    raise exception '0197: a fail labelled "Not promoted" was not counted as a failure (failed = %)',
      v_row.failed;
  end if;
  if v_row.passed <> 0 then
    raise exception '0197: % child(ren) counted as passing a 99%% aggregate rule', v_row.passed;
  end if;

  ---------------------------------------------------------------------------
  -- Undo, and put the child's section back.
  ---------------------------------------------------------------------------
  perform set_config('request.jwt.claims', '', true);
  update public.students set section_id = v_b_sec where id = v_b;
  delete from public.exams where id = v_exam;

  if (select section_id from public.students where id = v_b) is distinct from v_b_sec then
    raise exception '0197: a child was left without the section they started with';
  end if;

  raise notice '0197: verified — medical and not_applicable leave the denominator, malpractice scores zero inside it, nonsense refused, the rank list double-counts and the comparison base does not, a renamed fail label is still a failure';
end $$;

notify pgrst, 'reload schema';
