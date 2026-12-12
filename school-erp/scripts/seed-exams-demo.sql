/*
 * The examination year for the school coded DEMO, session 2026-2027.
 *
 * Five assessments across two terms, every one of them mapped over all seven
 * classes, all five built to the SAME design — two columns for a scholastic
 * subject (Written 80 + Internal Assessment 20) and one graded column for a
 * co-scholastic one. Nothing about the shape changes from Grade 1 to Grade 5 or
 * from a unit test to the annual: only the subject list differs, because only
 * the subject list actually differs in a school.
 *
 * ── Why five, and why in these five states ──────────────────────────────────
 * The module draws a different screen for every stage an assessment can be at,
 * and a fixture where everything is published proves exactly one of them. As of
 * 10 Sep 2026 the year stands at:
 *
 *   Unit Test I     13–17 Jul   published   marks in, results out
 *   Unit Test II    17–21 Aug   published   marks in, results out
 *   Half-Yearly     24 Aug–1 Sep locked     marks in, being checked, not out
 *   Unit Test III   09–13 Nov   draft       subjects mapped, nothing keyed
 *   Annual          02–12 Mar   draft       subjects mapped, nothing keyed
 *
 * So the list shows four stages at once, the dashboard's "mark entry by exam"
 * panel has something in every row, and "finished with nothing entered" stays
 * honestly empty.
 *
 * Every date is in the past or the future by the right side of 10 Sep 2026: an
 * assessment cannot hold marks for a paper nobody has sat, and the Half-Yearly
 * dated late September with a full set of marks against it was the fixture
 * saying two things that cannot both be true. Locked rather than published is
 * what a school looks like the week after a term paper — the marking is done
 * and the head has not signed it off.
 *
 * ── Why the marks are arithmetic and not random ─────────────────────────────
 * `random()` in a fixture means the second run disagrees with the first about
 * what a child scored, which makes every screenshot unreproducible and every
 * "is the rank right?" question unanswerable. Every mark here is a pure
 * function of (roll number, class, subject, assessment), so a re-run lands on
 * the same numbers and a rank can be checked by hand.
 *
 * ── Re-running this DELETES what sits on top of it ──────────────────────────
 * It clears its own five assessments by name before rebuilding them, which is
 * what makes it re-runnable — but `exam_publications`, `exam_result_runs` and
 * `exam_remarks` all cascade from `exams.id`, and the rebuilt rows get new
 * ids. So a re-run silently takes the school back to "nothing released, no
 * cards built", and leaves the built PDFs orphaned in the `exam-result-cards`
 * bucket (removing those needs the Storage API, not SQL).
 *
 * The whole fixture, in order:
 *
 *   psql "$DATABASE_URL" -f scripts/seed-exams-demo-purge.sql
 *   psql "$DATABASE_URL" -f scripts/seed-school-demo-classes.sql
 *   psql "$DATABASE_URL" -f scripts/seed-exams-demo.sql          # ← this file
 *   psql "$DATABASE_URL" -f scripts/seed-exam-groups-demo.sql
 *   set -a; . ./.env.local; set +a
 *   node --experimental-strip-types --import ./scripts/fixtures/register.mjs \
 *        scripts/seed-report-card-demo.mjs
 *   node --experimental-strip-types --import ./scripts/fixtures/register.mjs \
 *        scripts/seed-exam-publications-demo.mjs
 *
 * The groups go before the cards, and the cards before the publications: a card
 * is pinned to an assessment by id and a publication stamps the card it
 * released on, so both read rows this file has just recreated.
 *
 * Result runs are built from /exams/publish, because building one renders a
 * PDF through headless Chrome and stores it — there is no SQL for that, and a
 * run row without bytes behind it is a state the check constraints refuse.
 */
do $$
declare
  v_school   uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- "Demo"
  v_session  uuid := '047fbed6-c879-4150-9e67-5b9e66d405ba';  -- 2026 -2027
  v_scale    uuid;   -- CBSE scholastic, percent bands
  v_rating   uuid;   -- Co-scholastic rating, ordinal bands
  v_term1    uuid;
  v_term2    uuid;

  v_exam     uuid;
  v_map      uuid;
  v_written  uuid;
  v_internal uuid;
  v_graded   uuid;

  v_plan     record;
  v_class    record;
  v_alloc    record;
  v_student  record;

  v_order    int;
  v_pct      numeric;
  v_ability  numeric;
  v_marks    int := 0;

  /* The calendar. `drift` is what the cohort does over the year — a school
     whose every assessment averages the same figure has no story on the
     dashboard's "average by exam" panel. */
  v_calendar jsonb := jsonb_build_array(
    jsonb_build_object('name','Unit Test I','code','UT1','term',1,'type','formative',
                       'from','2026-07-13','to','2026-07-17','seq',1,'weight',20,
                       'status','published','drift',-3,'marked','all'),
    jsonb_build_object('name','Unit Test II','code','UT2','term',1,'type','formative',
                       'from','2026-08-17','to','2026-08-21','seq',2,'weight',20,
                       'status','published','drift',0,'marked','all'),
    jsonb_build_object('name','Half-Yearly Examination','code','HY','term',1,'type','summative',
                       'from','2026-08-24','to','2026-09-01','seq',3,'weight',60,
                       'status','locked','drift',2,'marked','all'),
    jsonb_build_object('name','Unit Test III','code','UT3','term',2,'type','formative',
                       'from','2026-11-09','to','2026-11-13','seq',1,'weight',25,
                       'status','draft','drift',3,'marked','none'),
    jsonb_build_object('name','Annual Examination','code','ANN','term',2,'type','summative',
                       'from','2027-03-02','to','2027-03-12','seq',2,'weight',75,
                       'status','draft','drift',5,'marked','none')
  );
begin
  select id into v_scale  from grade_scales where school_id = v_school and name = 'CBSE scholastic';
  select id into v_rating from grade_scales where school_id = v_school and name = 'Co-scholastic rating';
  select id into v_term1  from terms where academic_session_id = v_session and name = 'Term I';
  select id into v_term2  from terms where academic_session_id = v_session and name = 'Term II';

  if v_scale is null or v_rating is null or v_term1 is null or v_term2 is null then
    raise exception 'Run seed-school-demo-classes.sql first — a term or a grade scale is missing.';
  end if;

  ---------------------------------------------------------------------------
  -- Clear this fixture's own assessments, so the script is re-runnable.
  -- Re-opened first: the guards refuse a cascade through a published exam.
  ---------------------------------------------------------------------------
  update exams set status = 'open'
   where school_id = v_school
     and name in (select x ->> 'name' from jsonb_array_elements(v_calendar) x);
  delete from exams
   where school_id = v_school
     and name in (select x ->> 'name' from jsonb_array_elements(v_calendar) x);

  ---------------------------------------------------------------------------
  -- One assessment at a time: the exam, its subjects, its columns, its marks.
  ---------------------------------------------------------------------------
  for v_plan in select * from jsonb_array_elements(v_calendar) as x(j) loop
    insert into exams (
      school_id, academic_session_id, term_id, name, code,
      starts_on, ends_on, weightage, assessment_type, sort_order, status,
      default_entry_mode, default_grade_scale_id
    )
    values (
      v_school, v_session,
      case when (v_plan.j ->> 'term')::int = 1 then v_term1 else v_term2 end,
      v_plan.j ->> 'name', v_plan.j ->> 'code',
      (v_plan.j ->> 'from')::date, (v_plan.j ->> 'to')::date,
      (v_plan.j ->> 'weight')::numeric, v_plan.j ->> 'type',
      (v_plan.j ->> 'seq')::int,
      -- Built open regardless of where it ends up: `guard_exam_activity_marks_locked`
      -- refuses a mark against a draft as firmly as against a published exam,
      -- so the final status is set at the end, once the marks are in.
      'open',
      'marks', v_scale
    )
    returning id into v_exam;

    v_order := 0;

    -------------------------------------------------------------------------
    -- Subjects, class by class, in the school's own class and subject order.
    -------------------------------------------------------------------------
    for v_class in
      select c.id, c.name, c.sort_order
        from classes c
       where c.school_id = v_school and c.academic_session_id = v_session
       order by c.sort_order, c.name
    loop
      for v_alloc in
        select cs.id as class_subject_id, s.name, s.sort_order,
               s.subject_type = 'co_scholastic' as co_scholastic
          from class_subjects cs
          join subjects s on s.id = cs.subject_id
         where cs.class_id = v_class.id
         order by s.sort_order, s.name
      loop
        insert into exam_subject_maps (
          school_id, exam_id, class_subject_id, counts_to_total,
          entry_mode, grade_scale_id, pass_marks, calc_method, sort_order
        )
        values (
          v_school, v_exam, v_alloc.class_subject_id,
          not v_alloc.co_scholastic,
          case when v_alloc.co_scholastic then 'grade' else 'marks' end,
          case when v_alloc.co_scholastic then v_rating else v_scale end,
          case when v_alloc.co_scholastic then null else 33 end,
          'sum', v_order
        )
        returning id into v_map;

        v_order := v_order + 1;

        if v_alloc.co_scholastic then
          /* One graded column. `max_marks` is NOT NULL and > 0 even for a
             grade-only component, and `calc_included` must be false or
             `exam_activities_graded_not_included` refuses the row. */
          insert into exam_activities (
            school_id, subject_map_id, name, serial_no, max_marks,
            entry_mode, grade_scale_id, calc_included
          )
          values (v_school, v_map, 'Grade', 1, 100, 'grade', v_rating, false)
          returning id into v_graded;
        else
          insert into exam_activities (
            school_id, subject_map_id, name, serial_no, max_marks,
            min_pass_marks, entry_mode, grade_scale_id, calc_included
          )
          values (v_school, v_map, 'Written', 1, 80, 26, 'marks', v_scale, true)
          returning id into v_written;

          insert into exam_activities (
            school_id, subject_map_id, name, serial_no, max_marks,
            min_pass_marks, entry_mode, grade_scale_id, calc_included
          )
          values (v_school, v_map, 'Internal Assessment', 2, 20, 7, 'marks', v_scale, true)
          returning id into v_internal;
        end if;

        -----------------------------------------------------------------------
        -- Marks, where the calendar says the paper has been sat. `seniors`
        -- keys only Grade 4 and 5, for a half-marked assessment — unused by
        -- the current calendar and kept because "the office is halfway through
        -- this one" is a state worth being able to seed in one word.
        -----------------------------------------------------------------------
        continue when v_plan.j ->> 'marked' = 'none';
        continue when v_plan.j ->> 'marked' = 'seniors' and v_class.sort_order < 80;

        for v_student in
          select st.id, st.roll_no
            from students st
           where st.class_id = v_class.id and st.status = 'active'
             and st.academic_session_id = v_session
           order by st.roll_no nulls last, st.first_name
        loop
          /* The child's own level, then what this subject does to it, then
             what the year does to the cohort. Roll 12 is deliberately in
             trouble — without one the pass/fail labels never print "Fail" and
             the compartment rule is never exercised. */
          v_ability := 48 + ((coalesce(v_student.roll_no, 1) * 37
                              + v_class.sort_order * 11) % 45);
          if coalesce(v_student.roll_no, 1) = 12 then
            v_ability := v_ability - 26;
          end if;

          v_pct := v_ability
                 + (((v_alloc.sort_order * 13 + coalesce(v_student.roll_no, 1) * 5) % 15) - 7)
                 + (v_plan.j ->> 'drift')::numeric;
          v_pct := least(greatest(v_pct, 12), 99);

          if v_alloc.co_scholastic then
            insert into exam_activity_marks (
              school_id, activity_id, student_id, subject_map_id, exam_id,
              max_marks, grade, grade_source
            )
            values (
              v_school, v_graded, v_student.id, v_map, v_exam, 100,
              case when v_pct >= 85 then 'Excellent'
                   when v_pct >= 70 then 'Very good'
                   when v_pct >= 55 then 'Good'
                   when v_pct >= 40 then 'Developing'
                   else 'Needs improvement' end,
              'entered'
            );
            v_marks := v_marks + 1;
          else
            /* One absence per class in Unit Test II, in the child's first
               subject. `exam_activity_marks_flag_has_no_mark` is why the mark
               has to be null rather than zero, and the average excludes it
               rather than counting it as nought. */
            if v_plan.j ->> 'code' = 'UT2'
               and coalesce(v_student.roll_no, 1) = 5
               and v_alloc.sort_order = 1 then
              insert into exam_activity_marks (
                school_id, activity_id, student_id, subject_map_id, exam_id,
                max_marks, presence
              )
              values (v_school, v_written, v_student.id, v_map, v_exam, 80, 'absent'),
                     (v_school, v_internal, v_student.id, v_map, v_exam, 20, 'absent');
            else
              insert into exam_activity_marks (
                school_id, activity_id, student_id, subject_map_id, exam_id,
                max_marks, marks_obtained
              )
              values
                (v_school, v_written, v_student.id, v_map, v_exam, 80,
                 round(80 * v_pct / 100)),
                -- Internals run generous, as they do everywhere.
                (v_school, v_internal, v_student.id, v_map, v_exam, 20,
                 round(20 * least(v_pct + 10, 100) / 100));
            end if;
            v_marks := v_marks + 2;
          end if;
        end loop;
      end loop;
    end loop;

    -------------------------------------------------------------------------
    -- Where the assessment actually stands. Last, because everything above
    -- needs it open.
    -------------------------------------------------------------------------
    update exams
       set status = v_plan.j ->> 'status',
           published_on = case when v_plan.j ->> 'status' = 'published'
                               then (v_plan.j ->> 'to')::date + 7 end
     where id = v_exam;

    raise notice '% (%) — % subject-classes.',
      v_plan.j ->> 'name', v_plan.j ->> 'status', v_order;
  end loop;

  ---------------------------------------------------------------------------
  -- The result rules. One row each, scoped to the whole school — 0337's
  -- per-class and per-assessment overrides exist, but a school states its rule
  -- once and overrides it where it differs, and DEMO does not differ.
  ---------------------------------------------------------------------------
  insert into exam_passfail_configs (
    school_id, exam_id, class_id, mode, min_subject_percent, min_aggregate_percent,
    grace_max_marks, grace_max_subjects, compartment_max_subjects,
    label_pass, label_fail, label_compartment, round_mode, round_decimals
  )
  select v_school, null, null, 'each_subject', 33, 33, 5, 1, 1,
         'Pass', 'Fail', 'Compartment', 'half_up', 2
   where not exists (
     select 1 from exam_passfail_configs
      where school_id = v_school and exam_id is null and class_id is null);

  insert into exam_grade_scale_rules (school_id, term_id, class_id, exam_id, scale_id)
  select v_school, null, null, null, v_scale
   where not exists (
     select 1 from exam_grade_scale_rules
      where school_id = v_school and term_id is null and class_id is null and exam_id is null);

  raise notice 'Seeded % component marks across % assessments.',
    v_marks, jsonb_array_length(v_calendar);
end $$;

/*
 * Remarks on the two released assessments.
 *
 * Separate block because it depends on the marks the block above computed: the
 * sentence a class teacher writes follows the child's percentage, and picking
 * one before `exam_recalc_subject` has run would be picking it from nothing.
 *
 * Only the class teacher's and the principal's voices, and the principal only
 * where there is something worth a head's sentence — a card where all three
 * boxes are filled for all 75 children is a fixture that has never met a
 * school. The empty ones print a ruled line to write on, which is the state
 * the card design exists to handle.
 */
do $$
declare
  v_school uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';
  v_row    record;
  v_n      int := 0;
begin
  for v_row in
    select r.exam_id, r.student_id, r.class_id, r.section_id,
           round(100.0 * sum(r.marks_obtained) / nullif(sum(r.max_marks), 0), 1) as pct
      from exam_marks r
      join exams e on e.id = r.exam_id
     where r.school_id = v_school
       and e.code in ('UT1', 'UT2')
       and not r.is_absent and r.marks_obtained is not null
     group by r.exam_id, r.student_id, r.class_id, r.section_id
  loop
    insert into exam_remarks (school_id, exam_id, student_id, class_id, section_id,
                              remark_type, text)
    select v_school, v_row.exam_id, v_row.student_id, v_row.class_id, v_row.section_id,
           'class_teacher',
           case
             when v_row.pct >= 85 then 'Consistently strong work and a pleasure to teach. Keep reading widely.'
             when v_row.pct >= 70 then 'A good term. More care over written presentation would lift these marks further.'
             when v_row.pct >= 55 then 'Steady progress. Daily revision at home would make the difference.'
             when v_row.pct >= 40 then 'Finding some subjects hard. Please go over the weaker papers together at home.'
             else 'Needs sustained support. The class teacher will call to arrange a meeting.'
           end
     where not exists (
       select 1 from exam_remarks x
        where x.exam_id = v_row.exam_id and x.student_id = v_row.student_id
          and x.remark_type = 'class_teacher');

    if v_row.pct < 45 or v_row.pct >= 92 then
      insert into exam_remarks (school_id, exam_id, student_id, class_id, section_id,
                                remark_type, text)
      select v_school, v_row.exam_id, v_row.student_id, v_row.class_id, v_row.section_id,
             'principal',
             case when v_row.pct >= 92
                  then 'An outstanding result. Congratulations from the whole school.'
                  else 'We would like to meet the family before the next assessment.' end
       where not exists (
         select 1 from exam_remarks x
          where x.exam_id = v_row.exam_id and x.student_id = v_row.student_id
            and x.remark_type = 'principal');
    end if;

    v_n := v_n + 1;
  end loop;

  raise notice 'Remarks written for % child-assessments.', v_n;
end $$;
