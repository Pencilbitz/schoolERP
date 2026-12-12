-- =============================================================================
-- Verification data for the Admission module — AY 2026-2027, Greenwood
-- International School. Five candidates parked in each of the four live
-- pipeline stages (Registration was removed by 0234).
--
-- Every record is CREATED at 'enquiry' and then walked forward one step at a
-- time, because `admission_entry_stages` for this school is ['enquiry'] and the
-- forward guard refuses a skipped step. That also gives each record a real
-- history trail rather than a single "created" line.
-- =============================================================================

create temp table seed_map (k text primary key, id uuid, target text) on commit drop;

do $$
declare
  v_school  uuid := '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d';
  v_session uuid := '2c88a1c0-4980-4170-bbe2-11e939aa935f';
  r  record;
  v_id uuid;
begin
  for r in
    select * from (values
      -- ── Stage 1: ENQUIRY ────────────────────────────────────────────────
      ('e1','enquiry','Aarav Sharma','Rohit Sharma','9845010011','rohit.sharma@example.com','Nursery',
       'walk-in','2020-06-12'::date,'Male','12 Lakeview Layout, Whitefield, Bengaluru 560066',
       null,'2026-09-05'::date,'Walked in with grandparents. Asked about the school bus on the Whitefield route and the Nursery timings.',
       'Rohit Sharma','Kavya Sharma','9845010012','Hindu','B+'),
      ('e2','enquiry','Diya Nair','Suresh Nair','9845010021','suresh.nair@example.com','LKG',
       'website','2021-05-20'::date,'Female','Flat 402, Palm Meadows, Marathahalli, Bengaluru 560037',
       'Little Angels Play School','2026-09-02'::date,'Enquired through the website form. Wants a campus visit on a Saturday.',
       'Suresh Nair','Lakshmi Nair','9845010022','Hindu','O+'),
      ('e3','enquiry','Kabir Menon','Anil Menon','9845010031','anil.menon@example.com','Grade 1',
       'referral','2019-11-03'::date,'Male','7 Rose Garden Road, Indiranagar, Bengaluru 560038',
       'St. Judes Primary','2026-08-25'::date,'Referred by an existing parent (Grade 4). Follow-up call is overdue.',
       'Anil Menon','Divya Menon','9845010032','Christian','A+'),
      ('e4','enquiry','Anaya Gupta','Manish Gupta','9845010041','manish.gupta@example.com','Grade 5',
       'phone','2015-08-17'::date,'Female','221 Sunrise Apartments, HSR Layout, Bengaluru 560102',
       'Vidya Mandir School','2026-09-10'::date,'Telephone enquiry. Family relocating from Pune in December; asked for the mid-term transfer process.',
       'Manish Gupta','Sneha Gupta','9845010042','Hindu','AB+'),
      ('e5','enquiry','Vihaan Reddy','Prakash Reddy','9845010051','prakash.reddy@example.com','Grade 9',
       'social-media','2011-02-25'::date,'Male','9 Green Valley Road, Koramangala, Bengaluru 560034',
       'National Public School','2026-09-08'::date,'Came through the Instagram campaign. Asked about the science lab and the Grade 9 subject options.',
       'Prakash Reddy','Sunita Reddy','9845010052','Hindu','O-'),

      -- ── Stage 2: APPLICATION ────────────────────────────────────────────
      ('a1','application','Ishaan Verma','Rakesh Verma','9845010061','rakesh.verma@example.com','Grade 1',
       'walk-in','2019-09-14'::date,'Male','44 Church Street Extension, Ashok Nagar, Bengaluru 560025',
       'Bright Beginnings School','2026-09-04'::date,'Application form handed in at the counter. Fee paid in cash.',
       'Rakesh Verma','Pooja Verma','9845010062','Hindu','B+'),
      ('a2','application','Myra Iyer','Ganesh Iyer','9845010071','ganesh.iyer@example.com','UKG',
       'website','2020-12-02'::date,'Female','18 Temple Road, Malleshwaram, Bengaluru 560003',
       'Kidzee Malleshwaram','2026-09-06'::date,'Applied online, fee paid by UPI. Documents to be brought on the campus visit.',
       'Ganesh Iyer','Meenakshi Iyer','9845010072','Hindu','A-'),
      ('a3','application','Reyansh Patel','Jignesh Patel','9845010081','jignesh.patel@example.com','Grade 5',
       'advertisement','2015-04-08'::date,'Male','303 Silver Oak Residency, Bellandur, Bengaluru 560103',
       'Gujarat Vidyalaya, Surat','2026-09-01'::date,'Form submitted, application fee still outstanding. Family asked to pay at the front office next week.',
       'Jignesh Patel','Hetal Patel','9845010082','Hindu','O+'),
      ('a4','application','Saanvi Deshmukh','Vikram Deshmukh','9845010091','vikram.deshmukh@example.com','Grade 6',
       'referral','2014-07-21'::date,'Female','56 Hillside Colony, JP Nagar, Bengaluru 560078',
       'Deccan International','2026-09-09'::date,'Sibling of a Grade 9 student. Fee paid by cheque, cheque number on the receipt.',
       'Vikram Deshmukh','Anjali Deshmukh','9845010092','Hindu','B-'),
      ('a5','application','Arjun Krishnan','Ramesh Krishnan','9845010101','ramesh.krishnan@example.com','Grade 2',
       'walk-in','2018-10-30'::date,'Male','8 MG Road, Cooke Town, Bengaluru 560005',
       'Holy Cross Convent','2026-09-03'::date,'Form complete, transfer certificate from the previous school still awaited. Fee not yet collected.',
       'Ramesh Krishnan','Shanti Krishnan','9845010102','Hindu','A+'),

      -- ── Stage 3: EVALUATION ─────────────────────────────────────────────
      ('v1','evaluation','Aditi Rao','Suhas Rao','9845010111','suhas.rao@example.com','Grade 1',
       'referral','2019-06-18'::date,'Female','25 Jayanagar 4th Block, Bengaluru 560011',
       'Sunshine Montessori',null,'Sat the entrance assessment on 22 Aug. Strong on language.',
       'Suhas Rao','Nandini Rao','9845010112','Hindu','O+'),
      ('v2','evaluation','Neel Joshi','Amit Joshi','9845010121','amit.joshi@example.com','Grade 5',
       'website','2015-01-27'::date,'Male','11 Banaswadi Main Road, Bengaluru 560043',
       'Presidency School',null,'Assessment written on 22 Aug. Interview with the coordinator pending.',
       'Amit Joshi','Rupali Joshi','9845010122','Hindu','B+'),
      ('v3','evaluation','Zara Khan','Imran Khan','9845010131','imran.khan@example.com','Grade 6',
       'walk-in','2014-03-11'::date,'Female','62 Richmond Road, Bengaluru 560025',
       'Al Ameen Public School',null,'Assessment written on 23 Aug. Scored well across all three papers.',
       'Imran Khan','Farida Khan','9845010132','Muslim','AB-'),
      ('v4','evaluation','Rudra Singh','Jaspal Singh','9845010141','jaspal.singh@example.com','Grade 9',
       'advertisement','2011-05-09'::date,'Male','5 Defence Colony, Rajajinagar, Bengaluru 560010',
       'Army Public School',null,'Absent for the Science paper — a re-sit was offered for 05 Sep.',
       'Jaspal Singh','Harpreet Kaur','9845010142','Sikh','O+'),
      ('v5','evaluation','Meera Pillai','Rajan Pillai','9845010151','rajan.pillai@example.com','Grade 1',
       'phone','2019-12-24'::date,'Female','30 Kalyan Nagar, Bengaluru 560043',
       'Little Scholars',null,'Assessment written on 23 Aug. Below the pass mark in Mathematics.',
       'Rajan Pillai','Geetha Pillai','9845010152','Hindu','A+'),

      -- ── Stage 4: CONFIRMATION ───────────────────────────────────────────
      ('c1','confirmation','Advika Bhat','Girish Bhat','9845010161','girish.bhat@example.com','Grade 1',
       'referral','2019-08-05'::date,'Female','14 Vidyaranyapura Main Road, Bengaluru 560097',
       'Sunrise Preschool',null,'Cleared the assessment and the interview. Shortlisted, awaiting the family''s decision.',
       'Girish Bhat','Sushma Bhat','9845010162','Hindu','B+'),
      ('c2','confirmation','Kian Chatterjee','Arindam Chatterjee','9845010171','arindam.chatterjee@example.com','Grade 5',
       'website','2015-11-19'::date,'Male','77 New Thippasandra, Bengaluru 560075',
       'Bengal Model School',null,'Waitlisted — Grade 5 sections are full; will be revisited after the first withdrawal round.',
       'Arindam Chatterjee','Rituparna Chatterjee','9845010172','Hindu','A+'),
      ('c3','confirmation','Tara Malhotra','Sanjay Malhotra','9845010181','sanjay.malhotra@example.com','Grade 6',
       'walk-in','2014-09-28'::date,'Female','2 Frazer Town, Bengaluru 560005',
       'Delhi Public School',null,'Did not meet the assessment cut-off for Grade 6. Family informed on 26 Aug.',
       'Sanjay Malhotra','Neelam Malhotra','9845010182','Hindu','O-'),
      ('c4','confirmation','Aryan Kulkarni','Mahesh Kulkarni','9845010191','mahesh.kulkarni@example.com','Grade 9',
       'referral','2011-07-14'::date,'Male','19 Basaveshwaranagar, Bengaluru 560079',
       'Sri Chaitanya Techno School',null,'Cleared everything and paid the registration deposit. Ready to be admitted — kept unconfirmed on purpose so the conversion can be tested from the app.',
       'Mahesh Kulkarni','Vaishali Kulkarni','9845010192','Hindu','B+'),
      ('c5','confirmation','Nitya Agarwal','Deepak Agarwal','9845010201','deepak.agarwal@example.com','Grade 1',
       'walk-in','2019-10-07'::date,'Female','101 Hebbal Ring Road, Bengaluru 560024',
       'Genesis Kindergarten',null,'Admitted. Student record created and documents carried across.',
       'Deepak Agarwal','Priya Agarwal','9845010202','Jain','O+')
    ) as t(k, target, student_name, parent_name, phone, email, class_applied,
           source, dob, gender, address, previous_school, follow_up_date, notes,
           father_name, mother_name, mother_mobile, religion, blood_group)
  loop
    insert into public.admission_enquiries (
      school_id, academic_session_id, student_name, parent_name, phone, email,
      class_applied, source, status, dob, gender, address, previous_school,
      follow_up_date, notes, details
    ) values (
      v_school, v_session, r.student_name, r.parent_name, r.phone, r.email,
      r.class_applied, r.source, 'enquiry', r.dob, r.gender, r.address,
      r.previous_school, r.follow_up_date, r.notes,
      jsonb_build_object(
        'first_name',    split_part(r.student_name, ' ', 1),
        'last_name',     substr(r.student_name, length(split_part(r.student_name, ' ', 1)) + 2),
        'father_name',   r.father_name,
        'father_mobile', r.phone,
        'mother_name',   r.mother_name,
        'mother_mobile', r.mother_mobile,
        'religion',      r.religion,
        'blood_group',   r.blood_group,
        'seed',          'admission-verify-2627'
      )
    )
    returning id into v_id;

    insert into seed_map values (r.k, v_id, r.target);
  end loop;
end $$;

/* -------------------------------------------------------------------------- */
/* Walk the pipeline forward, one legal step at a time                        */
/* -------------------------------------------------------------------------- */

update public.admission_enquiries set status = 'application'
 where id in (select id from seed_map where target in ('application','evaluation','confirmation'));

update public.admission_enquiries set status = 'evaluation'
 where id in (select id from seed_map where target in ('evaluation','confirmation'));

update public.admission_enquiries set status = 'confirmation'
 where id in (select id from seed_map where target = 'confirmation');

/* -------------------------------------------------------------------------- */
/* Outcomes on the confirmation stage                                          */
/* -------------------------------------------------------------------------- */

update public.admission_enquiries e set outcome = m.outcome
  from (values ('c1','shortlist'), ('c2','waitlist'), ('c3','rejected'), ('c4','shortlist'))
       as m(k, outcome)
 where e.id = (select id from seed_map s where s.k = m.k);

/* -------------------------------------------------------------------------- */
/* Entrance assessment setup for the classes being evaluated                   */
/* -------------------------------------------------------------------------- */

insert into public.admission_exam_subjects
  (school_id, class_name, class_id, subject_name, duration, max_marks, pass_marks, sort_order)
select '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d', t.class_name, c.id,
       t.subject_name, t.duration, t.max_marks, t.pass_marks, t.sort_order
  from (values
    ('Grade 1','English',        '30 min', 25, 9,  1),
    ('Grade 1','Mathematics',    '30 min', 25, 9,  2),
    ('Grade 1','General Awareness','20 min', 25, 9, 3),
    ('Grade 5','English',        '45 min', 50, 18, 1),
    ('Grade 5','Mathematics',    '45 min', 50, 18, 2),
    ('Grade 5','Science',        '45 min', 50, 18, 3),
    ('Grade 6','English',        '45 min', 50, 18, 1),
    ('Grade 6','Mathematics',    '45 min', 50, 18, 2),
    ('Grade 6','Science',        '45 min', 50, 18, 3),
    ('Grade 9','English',        '60 min', 50, 18, 1),
    ('Grade 9','Mathematics',    '60 min', 50, 18, 2),
    ('Grade 9','Science',        '60 min', 50, 18, 3)
  ) as t(class_name, subject_name, duration, max_marks, pass_marks, sort_order)
  left join public.classes c
    on c.school_id = '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d' and c.name = t.class_name
 where not exists (
   select 1 from public.admission_exam_subjects x
    where x.school_id = '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d'
      and x.class_name = t.class_name and x.subject_name = t.subject_name);

insert into public.admission_exam_rules (school_id, class_name, pass_percent, require_each_subject)
select '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d', t.class_name, 35, false
  from (values ('Grade 1'), ('Grade 5'), ('Grade 6'), ('Grade 9')) as t(class_name)
 where not exists (
   select 1 from public.admission_exam_rules r
    where r.school_id = '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d' and r.class_name = t.class_name);

/* -------------------------------------------------------------------------- */
/* Marks for everyone who has sat the assessment                               */
/* -------------------------------------------------------------------------- */

insert into public.admission_exam_marks
  (school_id, enquiry_id, subject_id, marks_obtained, is_absent, max_marks, remark)
select e.school_id, e.id, s.id,
       case when p.k = 'v4' and s.subject_name = 'Science' then null
            else round(s.max_marks * (p.pct + (s.sort_order - 2) * 6)::numeric / 100) end,
       (p.k = 'v4' and s.subject_name = 'Science'),
       s.max_marks,
       case when p.k = 'v4' and s.subject_name = 'Science'
            then 'Absent — re-sit offered for 05 Sep'
            else null end
  from (values ('v1', 78), ('v2', 66), ('v3', 84), ('v4', 71), ('v5', 34),
               ('c1', 80), ('c2', 62), ('c3', 29), ('c4', 88), ('c5', 91))
       as p(k, pct)
  join seed_map m on m.k = p.k
  join public.admission_enquiries e on e.id = m.id
  join public.admission_exam_subjects s
    on s.school_id = e.school_id and s.class_name = e.class_applied;

/* -------------------------------------------------------------------------- */
/* Documents — everything from application onwards                             */
/* -------------------------------------------------------------------------- */

insert into public.admission_enquiry_documents
  (school_id, enquiry_id, document_id, name, status)
select e.school_id, e.id, d.id, d.name,
       case
         when m.target = 'application' and d.name = 'Transfer certificate' then 'pending'
         when m.target = 'application' then 'soft_copy'
         when m.target = 'evaluation'  and d.name = 'Transfer certificate' then 'soft_copy'
         else 'collected'
       end
  from seed_map m
  join public.admission_enquiries e on e.id = m.id
  join public.admission_documents d on d.school_id = e.school_id
 where m.target <> 'enquiry'
   and (cardinality(d.class_names) = 0 or e.class_applied = any (d.class_names));

/* -------------------------------------------------------------------------- */
/* Application fee receipts                                                    */
/* -------------------------------------------------------------------------- */

insert into public.fee_receipts
  (school_id, academic_session_id, class_id, enquiry_id, fee_for, amount,
   payment_mode, reference_no, remark)
select e.school_id, e.academic_session_id, c.id, e.id, 'Application Fee', 500,
       p.mode, p.ref, p.remark
  from (values
    ('a1','cash',   null,          'Paid at the front office'),
    ('a2','online', 'UPI-8842301', 'Paid online with the form'),
    ('a4','cheque', 'CHQ-114207',  'HDFC cheque, cleared 26 Aug'),
    ('v1','cash',   null,          'Paid at the front office'),
    ('v2','online', 'UPI-8842417', 'Paid online with the form'),
    ('v3','cash',   null,          'Paid at the front office'),
    ('v4','card',   'POS-553119',  'Card swipe at the counter'),
    ('v5','cash',   null,          'Paid at the front office'),
    ('c1','online', 'UPI-8842588', 'Paid online with the form'),
    ('c2','cash',   null,          'Paid at the front office'),
    ('c3','cash',   null,          'Paid at the front office'),
    ('c4','online', 'UPI-8842613', 'Paid online with the form'),
    ('c5','cash',   null,          'Paid at the front office')
  ) as p(k, mode, ref, remark)
  join seed_map m on m.k = p.k
  join public.admission_enquiries e on e.id = m.id
  left join public.classes c
    on c.academic_session_id = e.academic_session_id and c.name = e.class_applied;

/* -------------------------------------------------------------------------- */
/* Follow-up log                                                               */
/* -------------------------------------------------------------------------- */

insert into public.admission_enquiry_followups
  (school_id, enquiry_id, stage, followed_on, next_followup_date, remark)
select e.school_id, e.id, e.status, p.on_date, e.follow_up_date, p.remark
  from (values
    ('e1','2026-08-27'::date,'Called the father. Campus tour booked for Saturday morning.'),
    ('e2','2026-08-26'::date,'Emailed the prospectus and the fee structure.'),
    ('e3','2026-08-20'::date,'Spoke to the mother. She will confirm after the TC from the current school.'),
    ('e4','2026-08-28'::date,'Explained the mid-term transfer process; family relocating in December.'),
    ('e5','2026-08-28'::date,'Sent the Grade 9 subject options over WhatsApp.'),
    ('a3','2026-08-27'::date,'Reminded about the pending application fee.'),
    ('a5','2026-08-26'::date,'Transfer certificate still awaited from Holy Cross.')
  ) as p(k, on_date, remark)
  join seed_map m on m.k = p.k
  join public.admission_enquiries e on e.id = m.id;

/* -------------------------------------------------------------------------- */
/* One admission taken all the way through: c5 becomes a student               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid := '3d5ee95d-7931-4c4b-b31d-23b6bebfa95d';
  e         public.admission_enquiries%rowtype;
  v_adm     text;
  v_student uuid;
begin
  select * into e from public.admission_enquiries
   where id = (select id from seed_map where k = 'c5');

  v_adm := public.next_series_no(v_school, 'admission', null, e.class_applied,
                                 null, null, null, e.class_id, e.academic_session_id);

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name,
    gender, dob, email, phone, guardian_name, guardian_phone,
    father_name, mother_name, class_name, section, religion, blood_group,
    date_of_admission, status, details
  ) values (
    v_school, e.academic_session_id, v_adm,
    e.details->>'first_name', e.details->>'last_name',
    e.gender, e.dob, e.email, e.phone, e.parent_name, e.phone,
    e.details->>'father_name', e.details->>'mother_name',
    e.class_applied, 'A', e.details->>'religion', e.details->>'blood_group',
    date '2026-08-28', 'active', e.details
  )
  returning id into v_student;

  update public.admission_enquiries
     set student_id        = v_student,
         outcome           = 'confirmed',
         admission_no      = v_adm,
         section           = 'A',
         date_of_admission = date '2026-08-28'
   where id = e.id;

  insert into public.student_documents
    (school_id, student_id, document_id, name, status, file_url)
  select v_school, v_student, d.document_id, d.name, d.status, d.file_url
    from public.admission_enquiry_documents d
   where d.enquiry_id = e.id and d.school_id = v_school
  on conflict (student_id, name) do nothing;

  raise notice 'Confirmed % as student % (%)', e.student_name, v_adm, v_student;
end $$;
