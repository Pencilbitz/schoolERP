-- =============================================================================
-- 0238 — the variables every form uses, in one group.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- Template variables are grouped by `category`, and the groups were drawn
-- around the RECORD a token comes from — student details, parent contact,
-- previous school, fee receipt. That works for tokens that belong to one kind
-- of document. It does not work for the school's own details, which belong to
-- every one of them.
--
-- Three separate problems came out of that:
--
--   1. `School-Details` held two tokens: the school's name and today's date.
--      Meanwhile `school_address`, `school_phone`, `school_email` and
--      `school_board` were being MERGED for every template kind — the values
--      have been in `enquiryMergeValues` all along, and the student, staff and
--      receipt paths all spread it — but no row offered them, so the designer
--      never listed them and nobody could put a school address on a letterhead
--      without typing it as literal text. A value that is computed and never
--      offered is a feature nobody can find.
--
--   2. `academic_year` sat under `Fee-Receipt-Details`, which is where it was
--      first needed rather than where it belongs. It is merged for every kind
--      too, so a transfer certificate could use it — if the author thought to
--      look for it under fee receipts.
--
--   3. The name. "School details" reads as a group of facts ABOUT a school,
--      which is what a student group is about a student. These are the fields
--      set up once in School setup and reused everywhere, and the group is now
--      named for where they come from.
--
-- ── What this does ─────────────────────────────────────────────────────────
-- Renames the group, moves `academic_year` into it, and adds the four tokens
-- that were merged but never offered. Existing schools are corrected in place;
-- `seed_school_defaults()` is updated so new ones start correct.
--
-- No template breaks. A token's NAME is what a design references — `{{
-- school_name }}` renders from the merge values, not from this table — so
-- moving a row between categories changes only which heading the designer
-- lists it under.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Rename the group                                                        */
/* -------------------------------------------------------------------------- */

update public.template_merge_fields
   set category = 'School-Setup'
 where category = 'School-Details';

/* -------------------------------------------------------------------------- */
/* 2. `academic_year` belongs to every form, not to fee receipts              */
/* -------------------------------------------------------------------------- */

update public.template_merge_fields
   set category = 'School-Setup', sort_order = 45
 where token = 'academic_year' and category = 'Fee-Receipt-Details';

/* -------------------------------------------------------------------------- */
/* 3. The tokens that were merged but never offered                           */
/*                                                                            */
/* One row per school that has any merge fields at all — a school with none    */
/* has not been seeded yet and will get the full set from the function below.  */
/* `on conflict (school_id, token)` makes a re-run a no-op.                    */
/* -------------------------------------------------------------------------- */

insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
select s.id, v.category, v.label, v.token, v.token, v.sort_order
  from public.schools s
 cross join (values
    ('School-Setup', 'School Address', 'school_address', 41),
    ('School-Setup', 'School Phone',   'school_phone',   42),
    ('School-Setup', 'School Email',   'school_email',   43),
    ('School-Setup', 'Board',          'school_board',   44)
 ) as v(category, label, token, sort_order)
 where exists (
   select 1 from public.template_merge_fields f where f.school_id = s.id
 )
on conflict (school_id, token) do nothing;

-- And put the two that were already there in step with the new numbering.
update public.template_merge_fields set sort_order = 40
 where token = 'school_name' and category = 'School-Setup';
update public.template_merge_fields set sort_order = 46
 where token = 'date' and category = 'School-Setup';

/* -------------------------------------------------------------------------- */
/* 4. New schools start correct                                               */
/*                                                                            */
/* Replayed whole from 0009 with the merge-field block edited, because that is */
/* the only safe way to change one statement inside a function body.           */
/* -------------------------------------------------------------------------- */

create or replace function public.seed_school_defaults(p_school_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_role_id uuid;
  v_page    text;
  v_pages constant text[] := array[
    'dashboard', 'admissions', 'admission_fees', 'admission_forms',
    'students', 'student_letters', 'staff', 'academics', 'attendance',
    'promotion', 'communication', 'departments', 'roles', 'accounts',
    'fees', 'settings'
  ];
begin
  insert into public.roles (school_id, name, description, is_system)
  values (p_school_id, 'Administrator', 'Full access to every module', true)
  on conflict (school_id, name) do nothing
  returning id into v_role_id;

  if v_role_id is null then
    select id into v_role_id from public.roles
    where school_id = p_school_id and name = 'Administrator';
  end if;

  foreach v_page in array v_pages loop
    insert into public.role_permissions (school_id, role_id, page_key, can_view, can_edit)
    values (p_school_id, v_role_id, v_page, true, true)
    on conflict (role_id, page_key) do nothing;
  end loop;

  insert into public.roles (school_id, name, description, is_system)
  values
    (p_school_id, 'Teacher',   'Attendance and student records', false),
    (p_school_id, 'Front Desk', 'Admission enquiries and follow-ups', false),
    (p_school_id, 'Accountant', 'Fee collection and reports', false)
  on conflict (school_id, name) do nothing;

  insert into public.admission_settings (school_id) values (p_school_id)
  on conflict (school_id) do nothing;

  insert into public.fee_settings (school_id) values (p_school_id)
  on conflict (school_id) do nothing;

  insert into public.fee_types (school_id, name, is_recurring, sort_order)
  values
    (p_school_id, 'Tuition Fee', true, 1),
    (p_school_id, 'Admission Fee', false, 2),
    (p_school_id, 'Transport Fee', true, 3),
    (p_school_id, 'Activity Fee', false, 4),
    (p_school_id, 'Examination Fee', false, 5)
  on conflict (school_id, name) do nothing;

  insert into public.student_fee_categories (school_id, name)
  values (p_school_id, 'General'), (p_school_id, 'RTE'), (p_school_id, 'Staff Ward')
  on conflict (school_id, name) do nothing;

  insert into public.template_merge_fields (school_id, category, label, token, source_key, sort_order)
  values
    (p_school_id, 'Admission-Student-Details', 'Admission No',    'admission_no',    'admission_no', 1),
    (p_school_id, 'Admission-Student-Details', 'Admission Date',  'admission_date',  'admission_date', 2),
    (p_school_id, 'Admission-Student-Details', 'Application No',  'application_no',  'application_no', 3),
    (p_school_id, 'Admission-Student-Details', 'Enquiry No',      'enquiry_no',      'enquiry_no', 4),
    (p_school_id, 'Admission-Student-Details', 'Student Name',    'student_name',    'student_name', 5),
    (p_school_id, 'Admission-Student-Details', 'First Name',      'first_name',      'first_name', 6),
    (p_school_id, 'Admission-Student-Details', 'Middle Name',     'middle_name',     'middle_name', 7),
    (p_school_id, 'Admission-Student-Details', 'Last Name',       'last_name',       'last_name', 8),
    (p_school_id, 'Admission-Student-Details', 'Date Of Birth',   'dob',             'dob', 9),
    (p_school_id, 'Admission-Student-Details', 'Gender',          'gender',          'gender', 10),
    (p_school_id, 'Admission-Student-Details', 'Birth Place',     'birth_place',     'birth_place', 11),
    (p_school_id, 'Admission-Student-Details', 'Nationality',     'nationality',     'nationality', 12),
    (p_school_id, 'Admission-Student-Details', 'Religion',        'religion',        'religion', 13),
    (p_school_id, 'Admission-Student-Details', 'Caste',           'caste',           'caste', 14),
    (p_school_id, 'Admission-Student-Details', 'Category',        'category',        'category', 15),
    (p_school_id, 'Admission-Student-Details', 'Blood Group',     'blood_group',     'blood_group', 16),
    (p_school_id, 'Admission-Student-Details', 'Class',           'class',           'class', 17),
    (p_school_id, 'Admission-Student-Details', 'Section',         'section',         'section', 18),
    (p_school_id, 'Parent-Contact-Details',    'Parent / Guardian', 'parent_name',   'parent_name', 20),
    (p_school_id, 'Parent-Contact-Details',    'Father Name',     'father_name',     'father_name', 21),
    (p_school_id, 'Parent-Contact-Details',    'Mother Name',     'mother_name',     'mother_name', 22),
    (p_school_id, 'Parent-Contact-Details',    'Mobile No',       'phone',           'phone', 23),
    (p_school_id, 'Parent-Contact-Details',    'Email',           'email',           'email', 24),
    (p_school_id, 'Parent-Contact-Details',    'Address',         'address',         'address', 25),
    (p_school_id, 'Parent-Contact-Details',    'Occupation',      'occupation',      'occupation', 26),
    (p_school_id, 'Parent-Contact-Details',    'Annual Income',   'annual_income',   'annual_income', 27),
    (p_school_id, 'Previous-School-Details',   'Previous School', 'previous_school', 'previous_school', 30),
    (p_school_id, 'Previous-School-Details',   'Board',           'board',           'board', 31),
    (p_school_id, 'Previous-School-Details',   'Percentage %',    'percentage',      'percentage', 32),
    (p_school_id, 'School-Setup',              'School Name',     'school_name',     'school_name', 40),
    (p_school_id, 'School-Setup',              'School Address',  'school_address',  'school_address', 41),
    (p_school_id, 'School-Setup',              'School Phone',    'school_phone',    'school_phone', 42),
    (p_school_id, 'School-Setup',              'School Email',    'school_email',    'school_email', 43),
    (p_school_id, 'School-Setup',              'Board',           'school_board',    'school_board', 44),
    (p_school_id, 'School-Setup',              'Academic Year',   'academic_year',   'academic_year', 45),
    (p_school_id, 'School-Setup',              'Today''s Date',   'date',            'date', 46),
    (p_school_id, 'Fee-Receipt-Details',       'Receipt No',      'receipt_no',      'receipt_no', 50),
    (p_school_id, 'Fee-Receipt-Details',       'Amount',          'fee_amount',      'fee_amount', 51),
    (p_school_id, 'Fee-Receipt-Details',       'Amount in Words', 'amount_words',    'amount_words', 52),
    (p_school_id, 'Fee-Receipt-Details',       'Payment Mode',    'payment_mode',    'payment_mode', 53),
    (p_school_id, 'Fee-Receipt-Details',       'Payment Date',    'payment_date',    'payment_date', 54)
  on conflict (school_id, token) do nothing;
end $$;

grant execute on function public.seed_school_defaults(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_missing text;
begin
  select school_id into v_school from public.template_merge_fields limit 1;
  if v_school is null then
    raise notice '0238: no seeded school to prove against, skipping';
    return;
  end if;

  if exists (select 1 from public.template_merge_fields where category = 'School-Details') then
    raise exception '0238: School-Details survived the rename';
  end if;

  select string_agg(t.token, ', ') into v_missing
    from (values ('school_name'), ('school_address'), ('school_phone'),
                 ('school_email'), ('school_board'), ('academic_year'), ('date')) as t(token)
   where not exists (
     select 1 from public.template_merge_fields f
      where f.school_id = v_school and f.token = t.token and f.category = 'School-Setup'
   );

  if v_missing is not null then
    raise exception '0238: School-Setup is missing %', v_missing;
  end if;

  raise notice '0238: the common variables are one group';
end $$;
