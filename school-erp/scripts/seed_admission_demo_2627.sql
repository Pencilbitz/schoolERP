-- =============================================================================
-- Verification data for the Admission module — school "Demo" (code DEMO),
-- session "2026 -2027". Five candidates in each of the four live stages.
--
-- This school runs two classes, LKG and UKG, so every candidate applies to one
-- of them. Records are created at 'enquiry' and walked forward one step at a
-- time: entry_stages is ['enquiry'] and the forward guard refuses a skipped
-- step.
-- =============================================================================

create temp table seed_map (k text primary key, id uuid, target text) on commit drop;

/* -------------------------------------------------------------------------- */
/* Master data this school has none of, without which two tabs render empty    */
/* -------------------------------------------------------------------------- */

insert into public.admission_documents (school_id, name, is_required, class_names, sort_order)
select '823f00d4-8f79-40c7-bcf2-837285bd0b6e', t.name, t.req, '{}', t.ord
  from (values ('Birth certificate', true, 1),
               ('Address proof', false, 2),
               ('Immunisation record', false, 3)) as t(name, req, ord)
 where not exists (
   select 1 from public.admission_documents d
    where d.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and d.name = t.name);

insert into public.admission_exam_subjects
  (school_id, class_name, class_id, subject_name, duration, max_marks, pass_marks, sort_order)
select '823f00d4-8f79-40c7-bcf2-837285bd0b6e', t.class_name, c.id,
       t.subject_name, t.duration, 25, 9, t.sort_order
  from (values
    ('LKG','Readiness interaction','20 min',1),
    ('LKG','Rhymes and language',  '20 min',2),
    ('UKG','English readiness',    '30 min',1),
    ('UKG','Number readiness',     '30 min',2)
  ) as t(class_name, subject_name, duration, sort_order)
  left join public.classes c
    on c.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and c.name = t.class_name
 where not exists (
   select 1 from public.admission_exam_subjects x
    where x.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e'
      and x.class_name = t.class_name and x.subject_name = t.subject_name);

insert into public.admission_exam_rules (school_id, class_name, pass_percent, require_each_subject)
select '823f00d4-8f79-40c7-bcf2-837285bd0b6e', t.class_name, 35, false
  from (values ('LKG'), ('UKG')) as t(class_name)
 where not exists (
   select 1 from public.admission_exam_rules r
    where r.school_id = '823f00d4-8f79-40c7-bcf2-837285bd0b6e' and r.class_name = t.class_name);

/* -------------------------------------------------------------------------- */
/* The twenty candidates                                                       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';
  v_session uuid := '047fbed6-c879-4150-9e67-5b9e66d405ba';
  r  record;
  v_id uuid;
begin
  for r in
    select * from (values
      -- ── Stage 1: ENQUIRY ────────────────────────────────────────────────
      ('e1','enquiry','Aarav Sharma','Rohit Sharma','9845010011','rohit.sharma@example.com','LKG',
       'walk-in','2021-06-12'::date,'Male','12 Lakeview Layout, Whitefield, Bengaluru 560066',
       null,'2026-09-05'::date,'Walked in with grandparents. Asked about the school bus on the Whitefield route and the LKG timings.',
       'Rohit Sharma','Kavya Sharma','9845010012','Hindu','B+'),
      ('e2','enquiry','Diya Nair','Suresh Nair','9845010021','suresh.nair@example.com','LKG',
       'website','2021-05-20'::date,'Female','Flat 402, Palm Meadows, Marathahalli, Bengaluru 560037',
       'Little Angels Play School','2026-09-02'::date,'Enquired through the website form. Wants a campus visit on a Saturday.',
       'Suresh Nair','Lakshmi Nair','9845010022','Hindu','O+'),
      ('e3','enquiry','Kabir Menon','Anil Menon','9845010031','anil.menon@example.com','UKG',
       'referral','2020-11-03'::date,'Male','7 Rose Garden Road, Indiranagar, Bengaluru 560038',
       'St. Judes Pre-Primary','2026-08-25'::date,'Referred by an existing parent. Follow-up call is overdue.',
       'Anil Menon','Divya Menon','9845010032','Christian','A+'),
      ('e4','enquiry','Anaya Gupta','Manish Gupta','9845010041','manish.gupta@example.com','UKG',
       'phone','2020-08-17'::date,'Female','221 Sunrise Apartments, HSR Layout, Bengaluru 560102',
       'Vidya Mandir Kindergarten','2026-09-10'::date,'Telephone enquiry. Family relocating from Pune in December; asked for the mid-term transfer process.',
       'Manish Gupta','Sneha Gupta','9845010042','Hindu','AB+'),
      ('e5','enquiry','Vihaan Reddy','Prakash Reddy','9845010051','prakash.reddy@example.com','LKG',
       'social-media','2021-02-25'::date,'Male','9 Green Valley Road, Koramangala, Bengaluru 560034',
       null,'2026-09-08'::date,'Came through the Instagram campaign. Asked about the day-care hours after school.',
       'Prakash Reddy','Sunita Reddy','9845010052','Hindu','O-'),

      -- ── Stage 2: APPLICATION ────────────────────────────────────────────
      ('a1','application','Ishaan Verma','Rakesh Verma','9845010061','rakesh.verma@example.com','LKG',
       'walk-in','2021-09-14'::date,'Male','44 Church Street Extension, Ashok Nagar, Bengaluru 560025',
       'Bright Beginnings Playgroup','2026-09-04'::date,'Application form handed in at the counter. Fee paid in cash.',
       'Rakesh Verma','Pooja Verma','9845010062','Hindu','B+'),
      ('a2','application','Myra Iyer','Ganesh Iyer','9845010071','ganesh.iyer@example.com','UKG',
       'website','2020-12-02'::date,'Female','18 Temple Road, Malleshwaram, Bengaluru 560003',
       'Kidzee Malleshwaram','2026-09-06'::date,'Applied online, fee paid by UPI. Documents to be brought on the campus visit.',
       'Ganesh Iyer','Meenakshi Iyer','9845010072','Hindu','A-'),
      ('a3','application','Reyansh Patel','Jignesh Patel','9845010081','jignesh.patel@example.com','LKG',
       'advertisement','2021-04-08'::date,'Male','303 Silver Oak Residency, Bellandur, Bengaluru 560103',
       null,'2026-09-01'::date,'Form submitted, application fee still outstanding. Family asked to pay at the front office next week.',
       'Jignesh Patel','Hetal Patel','9845010082','Hindu','O+'),
      ('a4','application','Saanvi Deshmukh','Vikram Deshmukh','9845010091','vikram.deshmukh@example.com','UKG',
       'referral','2020-07-21'::date,'Female','56 Hillside Colony, JP Nagar, Bengaluru 560078',
       'Deccan Kindergarten','2026-09-09'::date,'Sibling of an existing family. Fee paid by cheque, cheque number on the receipt.',
       'Vikram Deshmukh','Anjali Deshmukh','9845010092','Hindu','B-'),
      ('a5','application','Arjun Krishnan','Ramesh Krishnan','9845010101','ramesh.krishnan@example.com','LKG',
       'walk-in','2021-10-30'::date,'Male','8 MG Road, Cooke Town, Bengaluru 560005',
       'Holy Cross Playschool','2026-09-03'::date,'Form complete, previous school report still awaited. Fee not yet collected.',
       'Ramesh Krishnan','Shanti Krishnan','9845010102','Hindu','A+'),

      -- ── Stage 3: EVALUATION ─────────────────────────────────────────────
      ('v1','evaluation','Aditi Rao','Suhas Rao','9845010111','suhas.rao@example.com','LKG',
       'referral','2021-06-18'::date,'Female','25 Jayanagar 4th Block, Bengaluru 560011',
       'Sunshine Montessori',null,'Interaction held on 22 Aug. Confident with rhymes and language.',
       'Suhas Rao','Nandini Rao','9845010112','Hindu','O+'),
      ('v2','evaluation','Neel Joshi','Amit Joshi','9845010121','amit.joshi@example.com','UKG',
       'website','2020-01-27'::date,'Male','11 Banaswadi Main Road, Bengaluru 560043',
       'Presidency Pre-School',null,'Readiness assessment on 22 Aug. Parent interaction still pending.',
       'Amit Joshi','Rupali Joshi','9845010122','Hindu','B+'),
      ('v3','evaluation','Zara Khan','Imran Khan','9845010131','imran.khan@example.com','UKG',
       'walk-in','2020-03-11'::date,'Female','62 Richmond Road, Bengaluru 560025',
       'Al Ameen Kindergarten',null,'Readiness assessment on 23 Aug. Scored well on both papers.',
       'Imran Khan','Farida Khan','9845010132','Muslim','AB-'),
      ('v4','evaluation','Rudra Singh','Jaspal Singh','9845010141','jaspal.singh@example.com','LKG',
       'advertisement','2021-05-09'::date,'Male','5 Defence Colony, Rajajinagar, Bengaluru 560010',
       null,null,'Absent for the language paper — a re-sit was offered for 05 Sep.',
       'Jaspal Singh','Harpreet Kaur','9845010142','Sikh','O+'),
      ('v5','evaluation','Meera Pillai','Rajan Pillai','9845010151','rajan.pillai@example.com','LKG',
       'phone','2021-12-24'::date,'Female','30 Kalyan Nagar, Bengaluru 560043',
       'Little Scholars',null,'Interaction held on 23 Aug. Below the mark on the readiness paper.',
       'Rajan Pillai','Geetha Pillai','9845010152','Hindu','A+'),

      -- ── Stage 4: CONFIRMATION ───────────────────────────────────────────
      ('c1','confirmation','Advika Bhat','Girish Bhat','9845010161','girish.bhat@example.com','LKG',
       'referral','2021-08-05'::date,'Female','14 Vidyaranyapura Main Road, Bengaluru 560097',
       'Sunrise Preschool',null,'Cleared the interaction. Shortlisted, awaiting the family''s decision.',
       'Girish Bhat','Sushma Bhat','9845010162','Hindu','B+'),
      ('c2','confirmation','Kian Chatterjee','Arindam Chatterjee','9845010171','arindam.chatterjee@example.com','UKG',
       'website','2020-11-19'::date,'Male','77 New Thippasandra, Bengaluru 560075',
       'Bengal Model Kindergarten',null,'Waitlisted — the UKG section is full; will be revisited after the first withdrawal round.',
       'Arindam Chatterjee','Rituparna Chatterjee','9845010172','Hindu','A+'),
      ('c3','confirmation','Tara Malhotra','Sanjay Malhotra','9845010181','sanjay.malhotra@example.com','UKG',
       'walk-in','2020-09-28'::date,'Female','2 Frazer Town, Bengaluru 560005',
       null,null,'Did not meet the readiness cut-off for UKG. Family informed on 26 Aug.',
       'Sanjay Malhotra','Neelam Malhotra','9845010182','Hindu','O-'),
      ('c4','confirmation','Aryan Kulkarni','Mahesh Kulkarni','9845010191','mahesh.kulkarni@example.com','LKG',
       'referral','2021-07-14'::date,'Male','19 Basaveshwaranagar, Bengaluru 560079',
       'Sri Chaitanya Playschool',null,'Cleared everything and paid. Ready to be admitted — kept unconfirmed on purpose so the conversion can be tested from the app.',
       'Mahesh Kulkarni','Vaishali Kulkarni','9845010192','Hindu','B+'),
      ('c5','confirmation','Nitya Agarwal','Deepak Agarwal','9845010201','deepak.agarwal@example.com','LKG',
       'walk-in','2021-10-07'::date,'Female','101 Hebbal Ring Road, Bengaluru 560024',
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

update public.admission_enquiries e set outcome = m.outcome
  from (values ('c1','shortlist'), ('c2','waitlist'), ('c3','rejected'), ('c4','shortlist'))
       as m(k, outcome)
 where e.id = (select id from seed_map s where s.k = m.k);

/* -------------------------------------------------------------------------- */
/* Marks for everyone who has sat the assessment                               */
/* -------------------------------------------------------------------------- */

insert into public.admission_exam_marks
  (school_id, enquiry_id, subject_id, marks_obtained, is_absent, max_marks, remark)
select e.school_id, e.id, s.id,
       case when p.k = 'v4' and s.sort_order = 2 then null
            else round(s.max_marks * (p.pct + (s.sort_order - 1) * 5)::numeric / 100) end,
       (p.k = 'v4' and s.sort_order = 2),
       s.max_marks,
       case when p.k = 'v4' and s.sort_order = 2
            then 'Absent — re-sit offered for 05 Sep'
            else null end
  from (values ('v1', 76), ('v2', 64), ('v3', 82), ('v4', 68), ('v5', 30),
               ('c1', 78), ('c2', 60), ('c3', 26), ('c4', 86), ('c5', 88))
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
         when m.target = 'application' and d.name = 'Birth certificate' then 'pending'
         when m.target = 'application' then 'soft_copy'
         when m.target = 'evaluation'  and d.name = 'Immunisation record' then 'soft_copy'
         else 'collected'
       end
  from seed_map m
  join public.admission_enquiries e on e.id = m.id
  join public.admission_documents d on d.school_id = e.school_id
 where m.target <> 'enquiry'
   and (cardinality(d.class_names) = 0 or e.class_applied = any (d.class_names));

/* -------------------------------------------------------------------------- */
/* Application fee receipts — this school's fee is 100                         */
/* -------------------------------------------------------------------------- */

insert into public.fee_receipts
  (school_id, academic_session_id, class_id, enquiry_id, fee_for, amount,
   payment_mode, reference_no, remark)
select e.school_id, e.academic_session_id, c.id, e.id, 'Application Fee', 100,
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
    ('e3','2026-08-20'::date,'Spoke to the mother. She will confirm after the report from the current school.'),
    ('e4','2026-08-28'::date,'Explained the mid-term transfer process; family relocating in December.'),
    ('e5','2026-08-28'::date,'Sent the day-care timings over WhatsApp.'),
    ('a3','2026-08-27'::date,'Reminded about the pending application fee.'),
    ('a5','2026-08-26'::date,'Previous school report still awaited from Holy Cross.')
  ) as p(k, on_date, remark)
  join seed_map m on m.k = p.k
  join public.admission_enquiries e on e.id = m.id;

/* -------------------------------------------------------------------------- */
/* One admission taken all the way through: c5 becomes a student               */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid := '823f00d4-8f79-40c7-bcf2-837285bd0b6e';
  e         public.admission_enquiries%rowtype;
  v_section text;
  v_adm     text;
  v_student uuid;
begin
  select * into e from public.admission_enquiries
   where id = (select id from seed_map where k = 'c5');

  select s.name into v_section
    from public.sections s where s.class_id = e.class_id order by s.name limit 1;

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
    e.class_applied, v_section, e.details->>'religion', e.details->>'blood_group',
    date '2026-08-28', 'active', e.details
  )
  returning id into v_student;

  update public.admission_enquiries
     set student_id        = v_student,
         outcome           = 'confirmed',
         admission_no      = v_adm,
         section           = v_section,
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
