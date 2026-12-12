-- =============================================================================
-- Verification data for family matching — the demo schools.
--
-- Covers 0228/0229 (siblings), 0259 (staff children, and the decision) and 0260
-- (the same two questions asked about enrolled students).
--
-- ── Why it seeds BOTH demo schools ────────────────────────────────────────
-- There are two, they are not the same tenant, and which one you are looking at
-- depends only on the school code typed at sign-in:
--
--     DEMO    "Demo"                          admin@gmail.com
--     DEMO01  "Greenwood International School" admin@demo.school
--
-- Seeding one and opening the other shows an empty board with no hint as to
-- why — the likeliest way to conclude the feature does not work when it does.
-- So both get the fixture, and the summary at the bottom names the school on
-- every row so it is obvious which one you are reading.
--
-- ── Why classes are read rather than written ──────────────────────────────
-- DEMO runs two classes (LKG, UKG) and DEMO01 runs thirteen. A fixture with
-- "Grade 5" hard-coded puts DEMO's children in a class that school does not
-- teach — they still match, because the matcher never looks at the class, but
-- every list filters them out and the fixture looks broken. So each school's
-- own class list is read and the children are placed in its lowest, middle and
-- highest, whatever those turn out to be.
--
-- ── Why DEMO01's own roll needed a fixture at all ─────────────────────────
-- Its hundred seeded children were generated with one father name per surname
-- — every Sharma child has father "Sharma Kumar" — and unique mobiles. That is
-- the exact shape the matchers are built to distrust, so the roll produces
-- about 1,370 matches and every one is `possible`. Correct, and useless for
-- checking that a STRONG match works, that a staff parent is found, or that
-- confirming one writes what it should.
--
-- Nine families produce every state the boards can draw, including the two
-- easiest to get wrong:
--
--   * a match that must NOT be strong (one parent name, different mobile), and
--   * an applicant that must match NOTHING at all.
--
-- Without the second, a board that claimed every applicant had a sibling would
-- look like it was working.
--
-- ── Why nothing here is answered ──────────────────────────────────────────
-- Every row arrives at "Not answered". Confirming and rejecting is the thing
-- being validated, and a fixture that pre-answers half of it hands back its own
-- test. The board's Undo puts a row back if you overshoot.
--
-- ── Why the marker is in `details` and not in the name ────────────────────
-- Names read as real ones on screen — "ZZFIX Younger Sharma" in a list of
-- children is a fixture nobody can evaluate the design against. Teardown keys
-- on `details ->> 'seed_batch'` instead, which is exact and invisible.
--
--   Apply:    supabase db query --remote -f scripts/seed_family_matching_demo.sql
--   Remove:   supabase db query --remote -f scripts/seed_family_matching_demo_teardown.sql
--
-- Safe to run twice: every row is keyed on a stable reference and skipped if it
-- is already there.
-- =============================================================================

do $$
declare
  v_code    text;
  v_school  uuid;
  v_session uuid;
  v_batch   jsonb := jsonb_build_object('seed_batch', 'family-demo');
  v_classes text[];
  v_low     text;
  v_mid     text;
  v_high    text;
  v_stage   text;
  v_id      uuid;
begin
  foreach v_code in array array['DEMO', 'DEMO01'] loop

    select id into v_school from public.schools where code = v_code;
    if v_school is null then
      raise notice 'No school with code % — skipped.', v_code;
      continue;
    end if;

    select id into v_session
      from public.academic_sessions
     where school_id = v_school and is_active
     order by start_date desc nulls last
     limit 1;

    if v_session is null then
      raise notice '% has no active academic session — skipped.', v_code;
      continue;
    end if;

    /* ---- The classes this school actually teaches ---------------------- */

    select array_agg(c.name order by c.sort_order, c.name)
      into v_classes
      from public.classes c
     where c.academic_session_id = v_session;

    -- A school with no classes set up still gets a usable fixture: the columns
    -- are free text, and an empty class reads better than a wrong one.
    if v_classes is null or cardinality(v_classes) = 0 then
      v_low := null; v_mid := null; v_high := null;
    else
      v_low  := v_classes[1];
      v_mid  := v_classes[greatest(1, (cardinality(v_classes) + 1) / 2)];
      v_high := v_classes[cardinality(v_classes)];
    end if;

    -- Where this school starts records. 0082 refuses an insert at any other
    -- stage, so it is read rather than assumed.
    select coalesce(entry_stages[1], 'enquiry') into v_stage
      from public.admission_settings where school_id = v_school;
    v_stage := coalesce(v_stage, 'enquiry');

    /* ---- The settings the matchers are gated on ------------------------ */
    --
    -- Both matchers write nothing at all while their switch is off (0228 §3,
    -- 0259 §2), so a fixture that did not set these would seed perfectly and
    -- produce an empty board — the most confusing way for this to fail.

    insert into public.admission_settings (school_id) values (v_school)
      on conflict (school_id) do nothing;

    update public.admission_settings
       set options = coalesce(options, '{}'::jsonb)
                     || '{"enable_siblings": true, "enable_staff_children": true}'::jsonb
     where school_id = v_school;

    /* ==================================================================== */
    /* 1. Staff who are also parents                                        */
    /* ==================================================================== */
    --
    -- Deepa carries a spouse name and Sanjay does not, on purpose. The spouse
    -- is what lets a staff match be strong on names alone (0259): a teacher
    -- whose name matches the mother AND whose spouse matches the father is a
    -- couple, not a coincidence. Sanjay can therefore only ever be a guess,
    -- which is what makes him the control for "one name is not a family".

    insert into public.staff
      (school_id, employee_no, first_name, last_name, gender, phone, email,
       designation, department, date_of_joining, status, details)
    select v_school, t.emp, t.first, t.last, t.gender, t.phone, t.email,
           t.designation, t.dept, current_date - interval '3 years', 'active',
           v_batch || t.extra
      from (values
        ('FAM-T01', 'Deepa',  'Raghavan', 'F', '+91 98451 12233', 'deepa.raghavan@example.com',
         'Senior Teacher', 'Academics',
         jsonb_build_object('spouse_name', 'Arun Raghavan', 'alternate_phone', '+91 98451 12234')),
        ('FAM-T02', 'Ramesh', 'Iyengar',  'M', '+91 98452 23344', 'ramesh.iyengar@example.com',
         'Lab Assistant',  'Science',
         jsonb_build_object('spouse_name', 'Lakshmi Iyengar')),
        -- No spouse, and no mobile shared with any child. A name and nothing else.
        ('FAM-T03', 'Sanjay', 'Grewal',   'M', '+91 98453 34455', 'sanjay.grewal@example.com',
         'Librarian',      'Library', '{}'::jsonb)
      ) as t(emp, first, last, gender, phone, email, designation, dept, extra)
     where not exists (
       select 1 from public.staff s
        where s.school_id = v_school and s.employee_no = t.emp);

    /* ==================================================================== */
    /* 2. Children already on the roll                                      */
    /* ==================================================================== */
    --
    --   FAM001 Aarav Kapoor    — elder brother of an APPLICANT (admission board)
    --   FAM002 Kabir Bhatt     — shares only a father's NAME with an applicant
    --   FAM003 Vivaan Chawla  ┐ one household, one mobile, both parents —
    --   FAM004 Anaya Chawla   ┘ the strong pair the STUDENT board must find
    --   FAM005 Aditya Iyengar  — his father is on the staff, same mobile
    --   FAM006 Nisha Grewal    — her father's NAME is on the staff, nothing else

    insert into public.students
      (school_id, academic_session_id, admission_no, first_name, last_name, gender, dob,
       class_name, section, father_name, mother_name, guardian_name, phone, guardian_phone,
       email, date_of_admission, status, details)
    select v_school, v_session, t.adm, t.first, t.last, t.gender, t.dob,
           t.class_name,
           (select sec.name
              from public.sections sec
              join public.classes c on c.id = sec.class_id
             where c.academic_session_id = v_session and c.name = t.class_name
             order by sec.name limit 1),
           t.father, t.mother, t.father, t.phone, t.phone,
           t.email, current_date - interval '2 years', 'active',
           v_batch || jsonb_build_object('current_address', t.address)
      from (values
        ('FAM001', 'Aarav',  'Kapoor',  'Male',   date '2015-04-12', v_high,
         'Rajeev Kapoor',  'Sunita Kapoor',   '+91 98200 11001', 'rajeev.kapoor@example.com',
         '14 Rose Villa, Anand Nagar'),
        ('FAM002', 'Kabir',  'Bhatt',   'Male',   date '2013-09-03', v_high,
         'Mohan Bhatt',    'Rekha Bhatt',     '+91 98200 22002', 'mohan.bhatt@example.com',
         '7 Lake View, Shanti Road'),
        ('FAM003', 'Vivaan', 'Chawla',  'Male',   date '2016-01-22', v_mid,
         'Nikhil Chawla',  'Pooja Chawla',    '+91 98200 33003', 'nikhil.chawla@example.com',
         '22 Palm Grove, Sector 9'),
        ('FAM004', 'Anaya',  'Chawla',  'Female', date '2018-07-30', v_low,
         'Nikhil Chawla',  'Pooja Chawla',    '+91 98200 33003', 'nikhil.chawla@example.com',
         '22 Palm Grove, Sector 9'),
        -- The mobile is Ramesh Iyengar's own, which is what makes this strong.
        ('FAM005', 'Aditya', 'Iyengar', 'Male',   date '2014-11-08', v_mid,
         'Ramesh Iyengar', 'Lakshmi Iyengar', '+91 98452 23344', 'ramesh.iyengar@example.com',
         '3 Temple Street, Old Town'),
        -- A different mobile from the librarian's. Name only, therefore a guess.
        ('FAM006', 'Nisha',  'Grewal',  'Female', date '2012-02-17', v_high,
         'Sanjay Grewal',  'Harleen Grewal',  '+91 98200 44004', 'harleen.grewal@example.com',
         '58 Mill Lane, Civil Lines')
      ) as t(adm, first, last, gender, dob, class_name, father, mother, phone, email, address)
     where not exists (
       select 1 from public.students s
        where s.school_id = v_school and s.admission_no = t.adm);

    /* ==================================================================== */
    /* 3. This season's applicants                                          */
    /* ==================================================================== */
    --
    -- The sibling and staff-parent triggers fire on this insert, so these six
    -- are matched before the statement returns — the admission board needs no
    -- sweep afterwards.

    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, class_applied, gender, dob,
       parent_name, phone, email, address, source, status, details)
    select v_school, v_session, t.name, t.class_applied, t.gender, t.dob,
           t.father, t.phone, t.email, t.address, 'walk-in', v_stage,
           v_batch || jsonb_build_object('father_name', t.father, 'mother_name', t.mother)
      from (values
        -- STRONG sibling: same mobile, same father, same mother as Aarav Kapoor.
        ('Ishita Kapoor',  v_low, 'Female', date '2020-06-15',
         'Rajeev Kapoor',  'Sunita Kapoor',  '+91 98200 11001', 'rajeev.kapoor@example.com',
         '14 Rose Villa, Anand Nagar'),
        -- POSSIBLE sibling: Kabir Bhatt's father's name, a different mobile and
        -- no mother recorded. Exactly one signal, and it must not read as a fact.
        ('Naina Bhatt',    v_low, 'Female', date '2017-10-02',
         'Mohan Bhatt',    null,             '+91 98200 99009', null,
         '7 Lake View, Shanti Road'),
        -- STRONG sibling, and TWO of them: the Chawlas already have Vivaan and
        -- Anaya here, so this row proves the board lists a FAMILY rather than
        -- picking one child out of it.
        ('Kiara Chawla',   v_low, 'Female', date '2021-03-19',
         'Nikhil Chawla',  'Pooja Chawla',   '+91 98200 33003', 'nikhil.chawla@example.com',
         '22 Palm Grove, Sector 9'),
        -- STRONG staff child: the mother IS Deepa Raghavan, the father is the
        -- spouse named on her staff record, and the mobile is hers.
        ('Meera Raghavan', v_low, 'Female', date '2021-08-25',
         'Arun Raghavan',  'Deepa Raghavan', '+91 98451 12233', 'deepa.raghavan@example.com',
         '11 Garden Road, Ashok Vihar'),
        -- POSSIBLE staff child: the librarian's name and nothing else.
        ('Rohit Grewal',   v_low, 'Male',   date '2018-12-11',
         'Sanjay Grewal',  null,             '+91 97000 00123', null,
         '58 Mill Lane, Civil Lines'),
        -- THE CONTROL. No sibling, no staff parent, nothing shared with anybody.
        -- If this one acquires a match, the matcher is claiming too much.
        ('Devansh Sodhi',  v_low, 'Male',   date '2020-05-04',
         'Harpreet Sodhi', 'Manjit Sodhi',   '+91 98200 55005', 'h.sodhi@example.com',
         '90 Canal Road, New Colony')
      ) as t(name, class_applied, gender, dob, father, mother, phone, email, address)
     where not exists (
       select 1 from public.admission_enquiries e
        where e.school_id = v_school and e.student_name = t.name
          and e.details ->> 'seed_batch' = 'family-demo');

    /* ==================================================================== */
    /* 4. The student board's matches                                       */
    /* ==================================================================== */
    --
    -- Nothing computes these on a write, deliberately — 0260's header explains
    -- why a trigger on `students` would make every bulk upload pay for a scan
    -- of the roll. The board's "Check every record" is the normal way to run
    -- them; done here for the six new children only, so seeding does not
    -- rewrite the whole roll's matches as a side effect.

    for v_id in
      select id from public.students
       where school_id = v_school and details ->> 'seed_batch' = 'family-demo'
    loop
      perform public.match_student_siblings(v_id);
      perform public.match_student_staff_parents(v_id);
    end loop;

    raise notice 'Family fixture seeded for % (classes: %, %, %).', v_code, v_low, v_mid, v_high;
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* What it produced — read this rather than trusting the insert counts.        */
/* -------------------------------------------------------------------------- */

select sc.code as school, 'admission · sibling' as board, e.student_name as subject,
       s.first_name || ' ' || coalesce(s.last_name, '') as matched_to,
       m.confidence, m.matched_on::text as why
  from public.admission_enquiry_siblings m
  join public.admission_enquiries e on e.id = m.enquiry_id
  join public.students s on s.id = m.student_id
  join public.schools sc on sc.id = m.school_id
 where e.details ->> 'seed_batch' = 'family-demo'

union all
select sc.code, 'admission · staff child', e.student_name,
       t.first_name || ' ' || coalesce(t.last_name, ''), m.confidence, m.matched_on::text
  from public.admission_enquiry_staff_parents m
  join public.admission_enquiries e on e.id = m.enquiry_id
  join public.staff t on t.id = m.staff_id
  join public.schools sc on sc.id = m.school_id
 where e.details ->> 'seed_batch' = 'family-demo'

union all
select sc.code, 'student · sibling', a.first_name || ' ' || coalesce(a.last_name, ''),
       b.first_name || ' ' || coalesce(b.last_name, ''), m.confidence, m.matched_on::text
  from public.student_sibling_matches m
  join public.students a on a.id = m.student_id
  join public.students b on b.id = m.sibling_id
  join public.schools sc on sc.id = m.school_id
 where a.details ->> 'seed_batch' = 'family-demo'

union all
select sc.code, 'student · staff child', a.first_name || ' ' || coalesce(a.last_name, ''),
       t.first_name || ' ' || coalesce(t.last_name, ''), m.confidence, m.matched_on::text
  from public.student_staff_parents m
  join public.students a on a.id = m.student_id
  join public.staff t on t.id = m.staff_id
  join public.schools sc on sc.id = m.school_id
 where a.details ->> 'seed_batch' = 'family-demo'

order by 1, 2, 5 desc, 3;
