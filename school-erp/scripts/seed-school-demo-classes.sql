/*
 * Grades 1 to 5 for the school coded DEMO, session 2026-2027.
 *
 * DEMO had two real classes — LKG and UKG, seven children between them — which
 * is not enough school to demonstrate an examination with. Every exam screen in
 * the module reports "across N classes", the report card resolver scores cards
 * per class, and rank is computed within a class: none of that says anything
 * with two classes and no subject variation between them.
 *
 * So this adds five graded classes with genuinely different subject lists —
 * Environmental Studies stops at Grade 3, Science and Social Studies start at
 * Grade 4, Music is Grade 4 and 5 only — because "the same assessment design
 * over classes that teach different things" is the case the module exists to
 * handle and the one a two-class school cannot show.
 *
 * It also does two pieces of tidying that the exam seed depends on:
 *
 *   - LKG's allocations were SECTION-scoped (one row per subject per section),
 *     so the subject picker listed English twice and Numbers twice for a class
 *     with four children in it. Section B's copies are dropped and A's are
 *     widened to the whole class, which is what UKG already does.
 *   - The session's single "Full Year" term becomes Term I, and Term II is
 *     added beside it. A year with one term cannot show a term result, and
 *     `exam_term_results()` is what /exams/publish's third tab reads.
 *
 * Safe to re-run: every insert is guarded, and re-running adds nobody.
 *
 *   psql "$DATABASE_URL" -f scripts/seed-school-demo-classes.sql
 */
do $$
declare
  v_school  uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';  -- "Demo"
  v_session uuid := '047fbed6-c879-4150-9e67-5b9e66d405ba';  -- 2026 -2027
  v_lkg     uuid := 'ebb2ce6b-54e8-41ea-927f-78ec5ed5ae58';
  v_lkg_b   uuid := '1fbd91da-f6f8-4154-9588-f74454c77e11';  -- LKG section B

  v_term1   uuid;
  v_class   uuid;
  v_section uuid;
  v_subject uuid;
  v_grade   int;
  v_roll    int;
  v_seq     int;
  v_names   text[];
  v_name    text;
  v_first   text;
  v_last    text;

  /* One surname pool and one given-name pool, indexed by position rather than
     shuffled — a re-run has to land on the same child, and `random()` in a
     fixture means the second run disagrees with the first about who scored
     what. */
  v_given   text[] := array[
    'Aarav','Diya','Vihaan','Ananya','Arjun','Ishita','Kabir','Meera',
    'Rohan','Saanvi','Dhruv','Aditi','Neel','Kavya','Yash','Riya',
    'Advait','Tara','Ved','Anika','Ishaan','Myra','Reyansh','Sara',
    'Aryan','Navya','Kian','Prisha','Om','Zara','Rudra','Aarohi',
    'Vivaan','Siya','Atharv','Nitara','Krish','Ira','Samar','Anvi',
    'Laksh','Pari','Hriday','Amaira','Ansh','Kiara','Shaurya','Mishka',
    'Devansh','Aadhya','Nirvaan','Vanya','Ayaan','Shanaya','Parth','Trisha',
    'Eshan','Naisha','Ranveer','Mahika','Ojas','Rhea','Kairav','Sanvi',
    'Tanish','Avni','Harsh','Jiya'
  ];
  v_family  text[] := array[
    'Sharma','Iyer','Menon','Bhatt','Reddy','Nair','Kulkarni','Chawla',
    'Agarwal','Deshpande','Rao','Kapoor','Sethi','Grewal','Pillai','Joshi',
    'Bansal','Malhotra','Trivedi','Shetty','Chauhan','Dutta','Ghosh','Saxena'
  ];

  /* Subject → the classes that teach it. The point of the fixture. */
  v_catalogue jsonb := jsonb_build_object(
    'English',                 jsonb_build_array(1,2,3,4,5),
    'Mathematics',             jsonb_build_array(1,2,3,4,5),
    'Hindi',                   jsonb_build_array(1,2,3,4,5),
    'Environmental Studies',   jsonb_build_array(1,2,3),
    'Science',                 jsonb_build_array(4,5),
    'Social Studies',          jsonb_build_array(4,5),
    'Computer Science',        jsonb_build_array(3,4,5),
    'Art & Craft',             jsonb_build_array(1,2,3,4,5),
    'Physical Education',      jsonb_build_array(1,2,3,4,5),
    'Music',                   jsonb_build_array(4,5)
  );
  v_key text;
begin
  ---------------------------------------------------------------------------
  -- 1. Terms. The session had one, called "Full Year".
  ---------------------------------------------------------------------------
  update terms
     set name = 'Term I', code = 'T1',
         start_date = date '2026-04-01', end_date = date '2026-09-30',
         weightage = 50, sort_order = 1
   where school_id = v_school and academic_session_id = v_session
     and name = 'Full Year'
  returning id into v_term1;

  if v_term1 is not null then
    raise notice 'Renamed "Full Year" to Term I.';
  end if;

  insert into terms (school_id, academic_session_id, name, code,
                     start_date, end_date, weightage, sort_order)
  select v_school, v_session, 'Term II', 'T2',
         date '2026-10-01', date '2027-03-31', 50, 2
   where not exists (
     select 1 from terms
      where academic_session_id = v_session and name = 'Term II');

  ---------------------------------------------------------------------------
  -- 2. Subjects the graded classes need. `subjects` is unique on
  --    (school_id, name), so the four that already exist are left alone.
  ---------------------------------------------------------------------------
  insert into subjects (school_id, name, code, subject_type, is_graded, sort_order)
  values
    (v_school, 'Mathematics',           'MAT',  'core',          true,   2),
    (v_school, 'Hindi',                 'HIN',  'language',      true,   3),
    (v_school, 'Environmental Studies', 'EVST', 'core',          true,   4),
    (v_school, 'Science',               'SCI',  'core',          true,   5),
    (v_school, 'Social Studies',        'SST',  'core',          true,   6),
    (v_school, 'Computer Science',      'CSC',  'core',          true,   7),
    (v_school, 'Music',                 'MUS',  'co_scholastic', false, 22)
  on conflict (school_id, name) do nothing;

  /* Order the whole catalogue so the co-scholastic subjects sit at the end.
     This is the order a report card prints its rows in, and Art & Craft
     arrived at 5 — ahead of Mathematics — because the KG seed numbered a
     six-subject school. */
  update subjects set sort_order = v.pos
    from (values
      ('English', 1), ('Mathematics', 2), ('Hindi', 3),
      ('Environmental Studies', 4), ('Science', 5), ('Social Studies', 6),
      ('Computer Science', 7), ('Numbers', 8), ('Environmental Awareness', 9),
      ('Rhymes & Stories', 10),
      ('Art & Craft', 20), ('Physical Education', 21), ('Music', 22)
    ) as v(name, pos)
   where subjects.school_id = v_school and subjects.name = v.name
     and subjects.sort_order is distinct from v.pos;

  ---------------------------------------------------------------------------
  -- 3. LKG's section-scoped allocations, widened to the class.
  --
  --    Only reachable once the junk assessments are gone: section B's English
  --    row carried six subject maps, and `guard_exam_subject_map_has_marks`
  --    would have refused the cascade. Run the purge first.
  ---------------------------------------------------------------------------
  delete from class_subjects where class_id = v_lkg and section_id = v_lkg_b;
  update class_subjects set section_id = null where class_id = v_lkg;

  ---------------------------------------------------------------------------
  -- 4. Grades 1 to 5, one section each, twelve children each.
  ---------------------------------------------------------------------------
  for v_grade in 1..5 loop
    insert into classes (school_id, academic_session_id, name, class_type,
                         total_capacity, sort_order, board)
    select v_school, v_session, 'Grade ' || v_grade, 'primary', 40,
           40 + v_grade * 10, 'CBSE'
     where not exists (
       select 1 from classes
        where school_id = v_school and academic_session_id = v_session
          and name = 'Grade ' || v_grade);

    select id into v_class from classes
     where school_id = v_school and academic_session_id = v_session
       and name = 'Grade ' || v_grade;

    insert into sections (school_id, class_id, name, capacity, sort_order)
    select v_school, v_class, 'A', 40, 1
     where not exists (select 1 from sections where class_id = v_class and name = 'A');

    select id into v_section from sections where class_id = v_class and name = 'A';

    -- Subjects, from the catalogue above.
    for v_key in select jsonb_object_keys(v_catalogue) loop
      if v_catalogue -> v_key @> to_jsonb(v_grade) then
        select id into v_subject from subjects
         where school_id = v_school and name = v_key;

        insert into class_subjects (school_id, academic_session_id, class_id,
                                    subject_id, max_marks, pass_marks,
                                    weekly_periods, sort_order)
        select v_school, v_session, v_class, v_subject, 100, 33, 5,
               coalesce((select sort_order from subjects where id = v_subject), 0)
         where not exists (
           select 1 from class_subjects
            where class_id = v_class and subject_id = v_subject);
      end if;
    end loop;

    -- Children. Twelve per grade, drawn from the pools by position.
    for v_roll in 1..12 loop
      v_seq   := (v_grade - 1) * 12 + v_roll;          -- 1..60
      v_first := v_given[v_seq];
      v_last  := v_family[1 + ((v_seq * 7) % array_length(v_family, 1))];

      insert into students (
        school_id, academic_session_id, admission_no, first_name, last_name,
        gender, dob, class_name, section, roll_no, status,
        father_name, mother_name, guardian_name, guardian_phone,
        date_of_admission
      )
      select
        v_school, v_session,
        'DMS' || lpad(v_seq::text, 4, '0'),
        v_first, v_last,
        case when v_seq % 2 = 0 then 'female' else 'male' end,
        -- Roughly the right age for the grade, spread across the year.
        (date '2020-01-05' - (v_grade - 1) * 365) + (v_roll * 23),
        'Grade ' || v_grade, 'A', v_roll, 'active',
        'Mr. ' || v_last, 'Mrs. ' || v_last, 'Mr. ' || v_last,
        '98' || lpad((40000000 + v_seq * 137)::text, 8, '0'),
        date '2026-04-06'
       where not exists (
         select 1 from students
          where school_id = v_school and admission_no = 'DMS' || lpad(v_seq::text, 4, '0'));
    end loop;
  end loop;

  ---------------------------------------------------------------------------
  -- 5. Eight children into LKG section B, which had none.
  --
  --    A class whose second section is empty cannot show section-wise mark
  --    entry or a per-section result run, and those are two of the three
  --    things /exams/publish does.
  ---------------------------------------------------------------------------
  for v_roll in 1..8 loop
    v_seq   := 60 + v_roll;
    v_first := v_given[v_seq];
    v_last  := v_family[1 + ((v_seq * 7) % array_length(v_family, 1))];

    insert into students (
      school_id, academic_session_id, admission_no, first_name, last_name,
      gender, dob, class_name, section, roll_no, status,
      father_name, mother_name, guardian_name, guardian_phone, date_of_admission
    )
    select
      v_school, v_session,
      'DMS' || lpad(v_seq::text, 4, '0'),
      v_first, v_last,
      case when v_seq % 2 = 0 then 'female' else 'male' end,
      date '2022-03-11' + (v_roll * 19),
      'LKG', 'B', v_roll, 'active',
      'Mr. ' || v_last, 'Mrs. ' || v_last, 'Mr. ' || v_last,
      '98' || lpad((40000000 + v_seq * 137)::text, 8, '0'),
      date '2026-04-06'
     where not exists (
       select 1 from students
        where school_id = v_school and admission_no = 'DMS' || lpad(v_seq::text, 4, '0'));
  end loop;

  ---------------------------------------------------------------------------
  -- 6. Every allocation follows its subject's place in the catalogue, so all
  --    seven classes list their subjects in the same order — including the two
  --    KG classes, whose rows were numbered before Mathematics existed.
  ---------------------------------------------------------------------------
  update class_subjects cs
     set sort_order = s.sort_order
    from subjects s
   where s.id = cs.subject_id
     and cs.school_id = v_school
     and cs.sort_order is distinct from s.sort_order;

  raise notice 'DEMO now has % classes, % sections and % active students.',
    (select count(*) from classes where school_id = v_school and academic_session_id = v_session),
    (select count(*) from sections s join classes c on c.id = s.class_id
      where c.school_id = v_school and c.academic_session_id = v_session),
    (select count(*) from students where school_id = v_school
       and academic_session_id = v_session and status = 'active');
end $$;
