-- =============================================================================
-- 0251 — What the office typed at admission reaches the student record
--
-- `confirm_admission` copies the `details` bag across wholesale, so every field
-- in the shared sections — Personal, Parents, Guardian, Medical, Previous
-- school, the structured address — arrives on the student untouched. Custom
-- fields the same. Documents the same, pending ones included.
--
-- Two answers did not arrive, and both are ones a clerk types on the FIRST
-- screen they ever see:
--
--   admission_enquiries.address           the free-text address box
--   admission_enquiries.previous_school   the previous school on the enquiry
--
-- Neither is a column on `students` — the student model keeps an address as
-- `addr_line1 … pincode` in `details`, and a previous school as
-- `prev_school_name`. So the insert had nowhere to put them and simply did not,
-- and the value disappeared at the moment the enquiry became a student. Both
-- converted records in this database show it: an enquiry with an address and a
-- previous school, a student with neither.
--
-- It is worth being precise about why this was invisible. The admission form
-- asks for the address TWICE — the free-text box from the enquiry columns, and
-- `addr_line1`/`addr_line2`/`city`/… from the shared Contact section — and only
-- the second set survived. A clerk who filled the box at the top of the panel
-- lost their work; a clerk who filled the six boxes underneath it did not. Same
-- screen, same section, different outcome, no message either way.
--
-- ── The rule ───────────────────────────────────────────────────────────────
-- Fold, never overwrite. The structured field wins wherever it has been filled
-- in, because it is the more precise of the two and because somebody typed it
-- knowing this record was becoming a student. The enquiry's free text is used
-- only where the structured field is empty, which is exactly the case where the
-- alternative is losing it.
--
-- `notes`, `source` and `follow_up_date` are deliberately NOT carried. They are
-- facts about the enquiry — how this family found the school, when to ring them
-- back — not about the child, and the enquiry row survives conversion with
-- `student_id` pointing at the student, so none of it is lost or unreachable.
-- =============================================================================

create or replace function public.confirm_admission(
  p_enquiry_id uuid,
  p_admission_no text,
  p_section text default null,
  p_session_id uuid default null,
  p_date_of_admission date default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school_id  uuid := public.current_school_id();
  e            public.admission_enquiries%rowtype;
  v_student_id uuid;
  v_first      text;
  v_last       text;
  v_session    uuid;
  v_details    jsonb;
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

  ---------------------------------------------------------------------------
  -- The two enquiry columns the student model has no column for.
  ---------------------------------------------------------------------------
  v_details := coalesce(e.details, '{}'::jsonb);

  if coalesce(v_details ->> 'addr_line1', '') = '' and coalesce(trim(e.address), '') <> '' then
    v_details := jsonb_set(v_details, '{addr_line1}', to_jsonb(trim(e.address)), true);
  end if;

  if coalesce(v_details ->> 'prev_school_name', '') = ''
     and coalesce(trim(e.previous_school), '') <> '' then
    v_details := jsonb_set(v_details, '{prev_school_name}', to_jsonb(trim(e.previous_school)), true);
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
    'active', v_details, e.custom_fields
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

  ---------------------------------------------------------------------------
  -- The documents the family already handed over.
  --
  -- Every row, not only the collected ones. A birth certificate still marked
  -- "pending" at admission is precisely the one the office needs to chase next
  -- week, and dropping it here is how it stops being chased: the enquiry is
  -- closed, nobody opens it again, and the child's file looks complete because
  -- it is empty.
  --
  -- `on conflict do nothing` against a student created two statements ago can
  -- only fire if the enquiry itself holds two documents of the same name,
  -- which its own unique (enquiry_id, name) forbids. It is there so a future
  -- caller that re-runs this cannot turn a duplicate into a failed admission.
  ---------------------------------------------------------------------------
  insert into public.student_documents
    (school_id, student_id, document_id, name, status, file_url)
  select v_school_id, v_student_id, d.document_id, d.name, d.status, d.file_url
    from public.admission_enquiry_documents d
   where d.enquiry_id = p_enquiry_id
     and d.school_id  = v_school_id
  on conflict (student_id, name) do nothing;

  return v_student_id;
exception
  when unique_violation then
    raise exception 'Admission number "%" is already in use', p_admission_no;
end $function$;

-- -----------------------------------------------------------------------------
-- The records already converted under the old rule
--
-- Same fold, applied once to students that came from an enquiry. Only where the
-- student's own field is empty and the enquiry's is not, so nothing anybody has
-- since typed on a student record is touched — and a student created directly,
-- with no enquiry behind it, is not matched at all.
-- -----------------------------------------------------------------------------
update public.students s
   set details = jsonb_set(
         coalesce(s.details, '{}'::jsonb),
         '{addr_line1}',
         to_jsonb(trim(e.address)),
         true
       )
  from public.admission_enquiries e
 where e.student_id = s.id
   and e.school_id  = s.school_id
   and coalesce(trim(e.address), '') <> ''
   and coalesce(s.details ->> 'addr_line1', '') = '';

update public.students s
   set details = jsonb_set(
         coalesce(s.details, '{}'::jsonb),
         '{prev_school_name}',
         to_jsonb(trim(e.previous_school)),
         true
       )
  from public.admission_enquiries e
 where e.student_id = s.id
   and e.school_id  = s.school_id
   and coalesce(trim(e.previous_school), '') <> ''
   and coalesce(s.details ->> 'prev_school_name', '') = '';
