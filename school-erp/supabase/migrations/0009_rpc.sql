-- =============================================================================
-- 0009 — TRANSACTIONAL RPCs and per-school defaults.
--
-- Anything that must be all-or-nothing lives here rather than in the app, so a
-- partial failure can never leave an enquiry linked to a student that was not
-- created (or vice versa).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Confirm an admission: create the student, link + finalize the enquiry.
-- Returns the new student's id.
-- -----------------------------------------------------------------------------
create or replace function public.confirm_admission(
  p_enquiry_id        uuid,
  p_admission_no      text,
  p_section           text default null,
  p_session_id        uuid default null,
  p_date_of_admission date default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school_id  uuid := public.current_school_id();
  e            public.admission_enquiries%rowtype;
  v_student_id uuid;
  v_first      text;
  v_last       text;
  v_session    uuid;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('admissions', true) then
    raise exception 'Not permitted to confirm admissions';
  end if;

  select * into e
  from public.admission_enquiries
  where id = p_enquiry_id and school_id = v_school_id
  for update;

  if not found then
    raise exception 'Enquiry not found';
  end if;
  if e.student_id is not null then
    raise exception 'This enquiry has already been converted to a student';
  end if;
  if e.status <> 'confirmation' then
    raise exception 'Only records at the confirmation stage can be admitted';
  end if;
  if coalesce(trim(p_admission_no), '') = '' then
    raise exception 'An admission number is required';
  end if;

  v_session := coalesce(p_session_id, e.academic_session_id);

  -- Prefer the structured name captured on the application form; fall back to
  -- splitting the free-text enquiry name.
  v_first := nullif(trim(coalesce(e.details ->> 'first_name', '')), '');
  v_last  := nullif(trim(coalesce(e.details ->> 'last_name', '')), '');
  if v_first is null then
    v_first := split_part(trim(e.student_name), ' ', 1);
    v_last  := nullif(trim(substr(trim(e.student_name), length(split_part(trim(e.student_name), ' ', 1)) + 1)), '');
  end if;

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name,
    gender, dob, email, phone, guardian_name, guardian_phone,
    father_name, mother_name, class_name, section, religion, blood_group,
    date_of_admission, status, details, custom_fields
  ) values (
    v_school_id, v_session, trim(p_admission_no), v_first, v_last,
    coalesce(e.gender, e.details ->> 'gender'),
    coalesce(e.dob, nullif(e.details ->> 'dob', '')::date),
    e.email, e.phone,
    coalesce(e.parent_name, e.details ->> 'father_name'),
    coalesce(e.phone, e.details ->> 'father_mobile'),
    e.details ->> 'father_name', e.details ->> 'mother_name',
    e.class_applied, coalesce(p_section, e.section),
    e.details ->> 'religion', e.details ->> 'blood_group',
    coalesce(p_date_of_admission, e.date_of_admission, current_date),
    'active', e.details, e.custom_fields
  )
  returning id into v_student_id;

  update public.admission_enquiries
     set student_id        = v_student_id,
         outcome           = 'confirmed',
         admission_no      = trim(p_admission_no),
         section           = coalesce(p_section, section),
         academic_session_id = v_session,
         date_of_admission = coalesce(p_date_of_admission, date_of_admission, current_date)
   where id = p_enquiry_id;

  return v_student_id;
exception
  when unique_violation then
    raise exception 'Admission number "%" is already in use', p_admission_no;
end $$;

grant execute on function public.confirm_admission(uuid, text, text, uuid, date) to authenticated;

-- -----------------------------------------------------------------------------
-- Dashboard counters — one round trip instead of a dozen.
-- -----------------------------------------------------------------------------
create or replace function public.dashboard_stats(p_session_id uuid default null)
returns jsonb language sql stable security definer set search_path = public as $$
  with tenant as (
    select public.current_school_id() as school_id
  ),
  scope as (
    select t.school_id,
           coalesce(p_session_id,
                    (select s.id from public.academic_sessions s
                      where s.school_id = t.school_id and s.is_active limit 1)) as session_id
    from tenant t
  )
  select jsonb_build_object(
    'session_id', (select session_id from scope),
    'students', (
      select count(*) from public.students st, scope sc
      where st.school_id = sc.school_id and st.status = 'active' and not st.promoted
        and (sc.session_id is null or st.academic_session_id = sc.session_id)
    ),
    'staff', (
      select count(*) from public.staff sf, scope sc
      where sf.school_id = sc.school_id and sf.status = 'active'
    ),
    'classes', (
      select count(*) from public.classes c, scope sc
      where c.school_id = sc.school_id
        and (sc.session_id is null or c.academic_session_id = sc.session_id)
    ),
    'enquiries_total', (
      select count(*) from public.admission_enquiries e, scope sc
      where e.school_id = sc.school_id
        and (sc.session_id is null or e.academic_session_id = sc.session_id)
    ),
    'enquiries_by_stage', (
      select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb) from (
        select e.status as stage, count(*) as n
        from public.admission_enquiries e, scope sc
        where e.school_id = sc.school_id
          and (sc.session_id is null or e.academic_session_id = sc.session_id)
        group by e.status
      ) q
    ),
    'admissions_confirmed', (
      select count(*) from public.admission_enquiries e, scope sc
      where e.school_id = sc.school_id and e.outcome = 'confirmed'
        and (sc.session_id is null or e.academic_session_id = sc.session_id)
    ),
    'fees_collected', (
      select coalesce(sum(r.amount), 0) from public.fee_receipts r, scope sc
      where r.school_id = sc.school_id and r.deleted_at is null
        and (sc.session_id is null or r.academic_session_id = sc.session_id)
    ),
    'attendance_today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb) from (
        select a.status, count(*) as n
        from public.attendance a, scope sc
        where a.school_id = sc.school_id and a.date = current_date
        group by a.status
      ) q
    ),
    'followups_due', (
      select count(distinct f.enquiry_id) from public.admission_enquiry_followups f, scope sc
      where f.school_id = sc.school_id and f.next_followup_date <= current_date
    )
  )
$$;

grant execute on function public.dashboard_stats(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Seed a brand-new school with sensible defaults: an Administrator role with
-- full grants, the standard merge fields, and a starter set of fee types.
-- -----------------------------------------------------------------------------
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
    (p_school_id, 'School-Details',            'School Name',     'school_name',     'school_name', 40),
    (p_school_id, 'School-Details',            'Today''s Date',   'date',            'date', 41),
    (p_school_id, 'Fee-Receipt-Details',       'Receipt No',      'receipt_no',      'receipt_no', 50),
    (p_school_id, 'Fee-Receipt-Details',       'Amount',          'fee_amount',      'fee_amount', 51),
    (p_school_id, 'Fee-Receipt-Details',       'Amount in Words', 'amount_words',    'amount_words', 52),
    (p_school_id, 'Fee-Receipt-Details',       'Payment Mode',    'payment_mode',    'payment_mode', 53),
    (p_school_id, 'Fee-Receipt-Details',       'Payment Date',    'payment_date',    'payment_date', 54),
    (p_school_id, 'Fee-Receipt-Details',       'Academic Year',   'academic_year',   'academic_year', 55)
  on conflict (school_id, token) do nothing;
end $$;

grant execute on function public.seed_school_defaults(uuid) to authenticated;

-- Seed defaults automatically whenever a school row is created.
create or replace function public.on_school_created()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.seed_school_defaults(new.id);
  return new;
end $$;

drop trigger if exists trg_school_defaults on public.schools;
create trigger trg_school_defaults after insert on public.schools
  for each row execute function public.on_school_created();

notify pgrst, 'reload schema';
