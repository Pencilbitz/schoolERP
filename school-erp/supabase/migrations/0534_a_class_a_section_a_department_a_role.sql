-- =============================================================================
-- 0534 — A class and a section, a department and an access role
--
-- Four answers stop being optional, for every school in the deployment: the
-- class and section a student is taught in, and the department and access role a
-- member of staff belongs to.
--
-- ── What was actually wrong ─────────────────────────────────────────────────
-- `class_name` has been LOCKED since 0039 — a school cannot take the Class box
-- off the student form. And the Mandatory switch beside it was still a switch. So
-- the form could be made to show the question and still accept a child with no
-- answer to it, which is the worst of the three possible states: the field looks
-- compulsory, the save succeeds, and the child is on no class list.
--
-- Locked and required were one setting with two meanings. This migration splits
-- them: `form_field_locked()` says what a school may not HIDE, the new
-- `form_field_always_required()` says what it may not make OPTIONAL. Every
-- always-required field is also locked, because a field that must be answered
-- and can be hidden is a form that can never be submitted and cannot say why —
-- `guard_form_field_settings()` has refused that combination since 0039.
--
-- ── Why these four ──────────────────────────────────────────────────────────
-- A student filed under no class is missing from every list, register, mark sheet
-- and fee structure in the product. A student in a class but on no section is
-- missing from the attendance register, the class list and the mark sheet. Both
-- are records created and immediately lost.
--
-- A staff member with no department is somebody no screen can place: the ID card
-- design is mapped by department (0533), leave approval walks it, the directory
-- groups by it, the payroll reports break down by it. One with no access role has
-- a login that can sign in and reach nothing.
--
-- ── What a school that has not set up sees ──────────────────────────────────
-- A mandatory field with nothing to answer it from is a dead end, so both new
-- answers are lists a school makes once — sections under Settings → Classes,
-- departments under Settings → Departments. Two schools in this deployment have a
-- class with no sections, and six have no departments at all; all three screens
-- name the screen to go to rather than leaving somebody looking at an empty
-- dropdown under a red asterisk. `confirm_admission` below does the same in a
-- sentence.
--
-- Deliberately NOT a `not null` on any of the four columns. `students` and
-- `staff` both carry rows written before this rule — one student with no class,
-- two with no section, twenty-five staff with no department, thirty-three with no
-- role — and `ensureStaffRecordForProfile` mints a school's first administrator
-- before any department exists to put them in. A constraint would either refuse
-- the school's own provisioning or demand a backfill that invents an answer. The
-- rule belongs where the record is TYPED, and that is the form, the server action
-- and the importer, all three of which share one schema.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Which fields may not be hidden
--
-- `section` joins the student list, `department_id` and `role_id` the staff one.
-- Every one of them is about to be required, and requiring a field a school can
-- switch off is the combination the guard already refuses.
-- -----------------------------------------------------------------------------
create or replace function public.form_field_locked(
  p_form_key  text,
  p_source    text,
  p_field_key text
) returns boolean
language sql immutable set search_path = '' as $$
  select p_source = 'column' and case p_form_key
           -- A student is found by name, taught in a class, on a named roll
           -- within it, and belongs to an academic session — without one the
           -- record is not reachable from any year the school can select.
           when 'student'     then p_field_key in ('first_name', 'class_name', 'section',
                                                   'status', 'academic_session_id')
           -- An employee is found by name, sits in a department, and reaches the
           -- product through an access role.
           when 'staff'       then p_field_key in ('first_name', 'department_id',
                                                   'role_id', 'status')
           -- An enquiry with no name and no class cannot be followed up or
           -- counted against a seat.
           when 'enquiry'     then p_field_key in ('student_name', 'class_applied',
                                                   'academic_session_id')
           when 'application' then p_field_key in ('student_name', 'class_applied',
                                                   'academic_session_id')
           -- `portalApplicationSchema` requires `phone` outright, so hiding it
           -- produces a form that can be filled in and never submitted.
           when 'portal'      then p_field_key in ('student_name', 'class_applied', 'phone')
           else false
         end
$$;

comment on function public.form_field_locked(text, text, text) is
  'True where hiding a built-in field would leave a record that cannot be found, '
  'taught or worked. The settings screen greys these; the guard trigger enforces it.';


-- -----------------------------------------------------------------------------
-- 2. Which fields may not be made optional
--
-- Stated as a function for the same reason as the lock: one home for the rule,
-- read by the settings screen to grey the switch and by the trigger to make that
-- greying true. Mirrored in TypeScript by `ALWAYS_REQUIRED_FIELDS` in
-- `features/custom-fields/registry.ts`, and `scripts/ci/field-registry.ts`
-- rule 9 is what keeps the two honest.
--
-- The admission forms are absent on purpose. An enquiry is a conversation, not a
-- record: the office allots a section at admission, and a department has nothing
-- to do with a child. What those forms insist on stays the school's own decision.
-- -----------------------------------------------------------------------------
create or replace function public.form_field_always_required(
  p_form_key  text,
  p_source    text,
  p_field_key text
) returns boolean
language sql immutable set search_path = '' as $$
  select p_source = 'column' and case p_form_key
           when 'student' then p_field_key in ('first_name', 'class_name', 'section')
           when 'staff'   then p_field_key in ('first_name', 'department_id', 'role_id')
           else false
         end
$$;

comment on function public.form_field_always_required(text, text, text) is
  'True where a record cannot be worked without the answer, so requiredness is not '
  'a school''s choice. Every such field is also form_field_locked().';


-- -----------------------------------------------------------------------------
-- 3. The guard coerces rather than refuses
--
-- A payload here is a WHOLE FORM — `form_layout_save` writes every built-in row
-- in one call — so refusing it over a field the writer has no choice about would
-- block every unrelated change on the screen, with an error naming a field
-- nobody touched. A settings tab opened before this migration ran is exactly
-- that case: its rows still carry `is_required = false` for the section.
--
-- So the two values that are not a decision are simply made true, which is what
-- `resolveLayout` already does on every render for a stale row. The two refusals
-- below stay refusals: hiding a locked field and hiding a required one are both
-- things a caller asked for that cannot be given.
-- -----------------------------------------------------------------------------
create or replace function public.guard_form_field_settings()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- Not a choice: made so, quietly, before the checks below read it.
  if public.form_field_always_required(new.form_key, new.source, new.field_key) then
    new.is_visible  := true;
    new.is_required := true;
  end if;

  if public.form_field_locked(new.form_key, new.source, new.field_key)
     and not new.is_visible then
    raise exception
      'The % field cannot be hidden on the % form — the record would be '
      'unusable without it.', new.field_key, new.form_key;
  end if;

  if new.is_required and not new.is_visible then
    raise exception
      'The % field is hidden, so it cannot also be required — the form could '
      'never be submitted.', new.field_key;
  end if;

  -- A group belongs to exactly one form. Filing a field under another form's
  -- section would render it under a heading that form never shows.
  if new.group_id is not null
     and not exists (select 1 from public.field_groups g
                      where g.id = new.group_id and g.form_key = new.form_key) then
    raise exception 'That group belongs to a different form.';
  end if;

  new.updated_at := now();
  return new;
end $$;


-- -----------------------------------------------------------------------------
-- 4. Rows written before the rule
--
-- Corrected rather than left to be overruled by the resolver on every render —
-- 0041's reasoning, applied to the other half of the setting. Sparse by design
-- means most schools have no row here at all and need nothing done.
-- -----------------------------------------------------------------------------
update public.form_field_settings
   set is_visible = true, is_required = true
 where public.form_field_always_required(form_key, source, field_key)
   and not (is_visible and is_required);


-- -----------------------------------------------------------------------------
-- 5. The admission pipeline insists on a section too
--
-- The one door left open. Everything else that creates a student passes through
-- `studentSchema`; this does not, and a confirmation that admitted a sectionless
-- child would produce exactly the record the requirement exists to prevent.
--
-- Re-declared in full, which is this repo's idiom for changing a function body.
-- Only the section block differs from 0505; the rest is carried forward
-- unchanged so a fresh install and an upgraded one agree.
-- -----------------------------------------------------------------------------
create or replace function public.confirm_admission(
  p_enquiry_id uuid,
  p_admission_no text,
  p_section text default null,
  p_session_id uuid default null,
  p_date_of_admission date default null,
  p_fee_category_id uuid default null,
  p_class_applied text default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school_id   uuid := public.current_school_id();
  e             public.admission_enquiries%rowtype;
  v_student_id  uuid;
  v_first       text;
  v_last        text;
  v_session     uuid;
  v_details     jsonb;
  v_section     text;
  v_category    uuid;
  v_class_id    uuid;
  v_class_name  text;
  v_moved       boolean;
  v_has_sections boolean;
  v_has_categories boolean;
  v_admitted_on date;
  v_head        uuid;
  v_admission_no text;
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
  -- A blank number is no longer a refusal. It is how the confirmation dialog
  -- says "Automatic": the register fills it in `assign_admission_no`, inside
  -- this same transaction, so the number cannot be handed to two children at
  -- once and a confirmation that fails takes its number back with it (0505).
  -- What the dialog previewed is a preview; what is returned below is the
  -- number this child actually has.

  v_session  := coalesce(p_session_id, e.academic_session_id);
  v_section  := nullif(btrim(coalesce(p_section, e.section, '')), '');
  v_category := coalesce(p_fee_category_id, e.fee_category_id);

  ---------------------------------------------------------------------------
  -- The class this child is joining, by id.
  --
  -- `class_applied` is a NAME, and everything downstream — sections, the
  -- price list, the pricing blob the bus fare is read from — is keyed by id.
  -- Resolved once here so the checks below and the rows written afterwards
  -- are talking about the same class.
  ---------------------------------------------------------------------------
  --
  -- `p_class_applied` (0504) is the confirmation dialog correcting the class
  -- on the way through. A parent writes "5th" on a form in January and the
  -- office seats the child in Grade 5; until now the only way to fix that was
  -- to admit the child into the wrong class and move them afterwards, from a
  -- different screen, after the fee category and the section had already been
  -- decided against the class they were not joining.
  --
  -- Null means what it has always meant — keep the record's own class — so
  -- every existing caller is unaffected.
  ---------------------------------------------------------------------------
  v_class_name := nullif(btrim(coalesce(p_class_applied, e.class_applied, '')), '');
  v_moved := p_class_applied is not null
             and lower(coalesce(v_class_name, '')) is distinct from lower(btrim(coalesce(e.class_applied, '')));

  if v_moved then
    -- A move resolves STRICTLY by name and refuses an unknown one. The
    -- record's own `class_id` is deliberately not consulted: it points at the
    -- class being moved away from, and falling back to it would silently admit
    -- the child into exactly the class the clerk was correcting.
    select c.id into v_class_id
      from public.classes c
     where c.school_id = v_school_id
       and lower(btrim(c.name)) = lower(v_class_name)
     limit 1;

    if v_class_id is null then
      raise exception 'There is no class called "%" in this school.', v_class_name
        using hint = 'Pick the class from the list on the confirmation dialog.';
    end if;
  else
    v_class_id := e.class_id;
    if v_class_id is null and v_class_name is not null then
      select c.id into v_class_id
        from public.classes c
       where c.school_id = v_school_id
         and lower(btrim(c.name)) = lower(v_class_name)
       limit 1;
    end if;
  end if;

  ---------------------------------------------------------------------------
  -- A seat in a named section. Always.
  --
  -- 0499 asked for one only where the class already had sections, on the
  -- reasoning that a school which has not divided its classes has nothing to
  -- answer and refusing it would make the rule an obstacle. That escape is
  -- closed here, because a section is required of every school now — the student
  -- form and `studentSchema` refuse one without it, and an admission that
  -- created a sectionless child would be the one door left open into exactly
  -- the state the requirement exists to prevent: a child on no attendance
  -- register, on no class list and on no mark sheet, with nothing anywhere
  -- saying why.
  --
  -- A class nobody has divided is now something to go and fix rather than a
  -- reason to skip the question, so it gets its own sentence and names the
  -- screen. Two messages, because "choose one" is useless advice to somebody
  -- with nothing to choose from.
  ---------------------------------------------------------------------------
  v_has_sections := v_class_id is not null and exists (
    select 1 from public.sections s where s.class_id = v_class_id);

  if v_section is null then
    if v_has_sections then
      raise exception
        'A section is needed before % can be admitted.', e.student_name
        using hint = 'Choose one on the confirmation dialog — it decides the roll this child joins.';
    else
      raise exception
        '% has no sections, so % cannot be admitted to it yet.',
        coalesce(v_class_name, 'That class'), e.student_name
        using hint = 'Add a section under Settings → Classes — it decides the roll this child joins, '
                     'and every register and mark sheet is drawn from it.';
    end if;
  end if;

  -- The section has to be one of THIS class's.
  --
  -- Never checked before 0504, and it did not matter while the class could not
  -- change: the only section a caller could send was one the dialog had listed
  -- for the record's own class. A class that can be corrected on the way
  -- through opens the door — "A" carried over from Grade 5 onto a Grade 6 that
  -- runs "Alpha" and "Beta" would put the child on a roll that does not exist,
  -- which is the same silence 0499 closed for the fee category.
  --
  -- `v_has_sections` is no longer part of the test: the branch above has already
  -- returned for a class with none, so reaching here with a section named means
  -- the class must have it.
  if v_section is not null and not exists (
    select 1 from public.sections s
     where s.class_id = v_class_id and lower(btrim(s.name)) = lower(v_section))
  then
    raise exception '% has no section called "%".', v_class_name, v_section
      using hint = 'Choose a section from the list for this class.';
  end if;

  ---------------------------------------------------------------------------
  -- A price list, where the school has any.
  --
  -- The whole reason this check exists: a student with no category is billed
  -- against the class-wide structure or, far more often, against nothing at
  -- all — and nothing at all is indistinguishable from "paid up" on every
  -- fee screen. See the note at the head of this file.
  ---------------------------------------------------------------------------
  v_has_categories := exists (
    select 1 from public.student_fee_categories f
     where f.school_id = v_school_id and f.archived_at is null);

  if v_has_categories and v_category is null then
    raise exception
      'A fee category is needed before % can be admitted.', e.student_name
      using hint = 'Without one this child is billed nothing, which reads as owing nothing on every fee screen.';
  end if;

  -- Another school's category is not this school's to allocate to. RLS does
  -- not see it: the row being written is ours, and the foreign key does not
  -- care whose category it points at. 0287's lesson, applied here.
  if v_category is not null and not exists (
    select 1 from public.student_fee_categories f
     where f.id = v_category and f.school_id = v_school_id)
  then
    raise exception 'That fee category does not belong to this school';
  end if;

  if e.transport_stop_id is not null and not exists (
    select 1
      from public.transport_stops s
      join public.transport_routes r on r.id = s.route_id
     where s.id = e.transport_stop_id and r.school_id = v_school_id)
  then
    raise exception 'That bus stop does not belong to this school';
  end if;

  -- Prefer the structured name captured on the application form; fall back to
  -- splitting the free-text enquiry name.
  v_first := nullif(trim(coalesce(e.details ->> 'first_name', '')), '');
  v_last  := nullif(trim(coalesce(e.details ->> 'last_name', '')), '');
  if v_first is null then
    v_first := split_part(trim(e.student_name), ' ', 1);
    v_last  := nullif(trim(substr(trim(e.student_name), length(split_part(trim(e.student_name), ' ', 1)) + 1)), '');
  end if;

  ---------------------------------------------------------------------------
  -- The two enquiry columns the student model has no column for (0251).
  ---------------------------------------------------------------------------
  v_details := coalesce(e.details, '{}'::jsonb);

  if coalesce(v_details ->> 'addr_line1', '') = '' and coalesce(trim(e.address), '') <> '' then
    v_details := jsonb_set(v_details, '{addr_line1}', to_jsonb(trim(e.address)), true);
  end if;

  if coalesce(v_details ->> 'prev_school_name', '') = ''
     and coalesce(trim(e.previous_school), '') <> '' then
    v_details := jsonb_set(v_details, '{prev_school_name}', to_jsonb(trim(e.previous_school)), true);
  end if;

  v_admitted_on := coalesce(p_date_of_admission, e.date_of_admission, current_date);

  insert into public.students (
    school_id, academic_session_id, admission_no, first_name, last_name,
    gender, dob, email, phone, guardian_name, guardian_phone,
    father_name, mother_name, class_name, section, religion, blood_group,
    date_of_admission, status, details, custom_fields, fee_category_id
  ) values (
    v_school_id, v_session, nullif(btrim(coalesce(p_admission_no, '')), ''), v_first, v_last,
    coalesce(e.gender, e.details ->> 'gender'),
    coalesce(e.dob, nullif(e.details ->> 'dob', '')::date),
    e.email, e.phone,
    coalesce(e.parent_name, e.details ->> 'father_name'),
    coalesce(e.phone, e.details ->> 'father_mobile'),
    e.details ->> 'father_name', e.details ->> 'mother_name',
    v_class_name, coalesce(v_section, e.section),
    e.details ->> 'religion', e.details ->> 'blood_group',
    v_admitted_on,
    'active', v_details, e.custom_fields, v_category
  )
  returning id, admission_no into v_student_id, v_admission_no;

  update public.admission_enquiries
     set student_id        = v_student_id,
         outcome           = 'confirmed',
         -- The record agrees with the student it just became. Without this the
         -- enquiry would go on naming the class the clerk corrected away from,
         -- and every admission report reading `class_applied` would disagree
         -- with the roll.
         class_applied     = coalesce(v_class_name, class_applied),
         class_id          = coalesce(v_class_id, class_id),
         admission_no      = v_admission_no,
         section           = coalesce(v_section, section),
         fee_category_id   = v_category,
         academic_session_id = v_session,
         date_of_admission = v_admitted_on
   where id = p_enquiry_id;

  ---------------------------------------------------------------------------
  -- The documents the family already handed over — every row, pending ones
  -- included. See 0251 for why the pending ones matter most.
  ---------------------------------------------------------------------------
  insert into public.student_documents
    (school_id, student_id, document_id, name, status, file_url)
  select v_school_id, v_student_id, d.document_id, d.name, d.status, d.file_url
    from public.admission_enquiry_documents d
   where d.enquiry_id = p_enquiry_id
     and d.school_id  = v_school_id
  on conflict (student_id, name) do nothing;

  ---------------------------------------------------------------------------
  -- The optional heads the family opted into.
  --
  -- Skipped without complaint when the record names no year: the take-up row
  -- is session scoped and NOT NULL on it, and refusing the whole admission
  -- over an opt-in would be losing a child to keep a library fee. The heads
  -- stay on the enquiry either way, so nothing typed is thrown away.
  --
  -- Each head is checked to be this school's own and genuinely optional — an
  -- id arriving from the browser is not evidence of either, and `adhoc` heads
  -- are raised case by case rather than taken up for a year.
  ---------------------------------------------------------------------------
  if v_session is not null and coalesce(array_length(e.optional_fee_type_ids, 1), 0) > 0 then
    foreach v_head in array e.optional_fee_type_ids loop
      insert into public.student_optional_fees
        (school_id, academic_session_id, fee_type_id, student_id, starts_on)
      select v_school_id, v_session, t.id, v_student_id, v_admitted_on
        from public.fee_types t
       where t.id = v_head
         and t.school_id = v_school_id
         and t.archived_at is null
         and coalesce(t.nature, 'mandatory') = 'optional'
      on conflict do nothing;
    end loop;
  end if;

  ---------------------------------------------------------------------------
  -- The bus seat.
  --
  -- `starts_on` is the date of admission rather than today: a child admitted
  -- on the 1st and keyed in on the 9th rode from the 1st, and the fare is
  -- charged from the instalment that date falls in (0291).
  --
  -- `on conflict do nothing` guards the live-assignment index. A brand new
  -- student cannot already ride, so this can only fire if this function is
  -- re-run — in which case a duplicate must not turn into a failed admission.
  ---------------------------------------------------------------------------
  if e.transport_stop_id is not null then
    insert into public.transport_assignments
      (school_id, student_id, stop_id, direction, starts_on, created_by, notes)
    values
      (v_school_id, v_student_id, e.transport_stop_id,
       coalesce(e.transport_direction, 'both'), v_admitted_on, auth.uid(),
       'Booked at admission')
    on conflict do nothing;
  end if;

  return v_student_id;
exception
  when unique_violation then
    raise exception 'Admission number "%" is already in use',
      coalesce(nullif(btrim(coalesce(p_admission_no, '')), ''), v_admission_no);
end $function$;


-- -----------------------------------------------------------------------------
-- 6. Does it hold
-- -----------------------------------------------------------------------------
do $$
declare
  v_bad int;
begin
  -- Every always-required field is locked. A pair that is not would be a form
  -- nobody can submit, on whichever school switched the field off first.
  if exists (
    select 1 from (values
      ('student', 'first_name'), ('student', 'class_name'), ('student', 'section'),
      ('staff', 'first_name'), ('staff', 'department_id'), ('staff', 'role_id')
    ) as f(form_key, field_key)
    where public.form_field_always_required(f.form_key, 'column', f.field_key)
      and not public.form_field_locked(f.form_key, 'column', f.field_key)
  ) then
    raise exception '0534: an always-required field can still be hidden';
  end if;

  if not public.form_field_always_required('student', 'column', 'section') then
    raise exception '0534: the student section is still optional';
  end if;
  if not public.form_field_always_required('staff', 'column', 'department_id') then
    raise exception '0534: the staff department is still optional';
  end if;
  if not public.form_field_always_required('staff', 'column', 'role_id') then
    raise exception '0534: the staff access role is still optional';
  end if;

  -- A designation is NOT required — a school may not have written its list yet,
  -- and neither is a reporting head, who may not be on the roll at the moment
  -- the record is typed. Asserted so a later edit cannot widen this by accident.
  if public.form_field_always_required('staff', 'column', 'designation_id') then
    raise exception '0534: the designation was made mandatory, which was not the change';
  end if;
  if public.form_field_always_required('staff', 'column', 'reporting_head_id') then
    raise exception '0534: the reporting head was made mandatory, which was not the change';
  end if;

  -- The rule does not leak onto the admission forms. An enquiry is a
  -- conversation, and 0042's lesson was that a lock on the wrong form is worse
  -- than no lock.
  if public.form_field_always_required('enquiry', 'column', 'section')
     or public.form_field_always_required('portal', 'column', 'class_applied') then
    raise exception '0534: the requirement leaked onto an admission form';
  end if;

  -- Only a column can be either. A detail key that matched would be a rule
  -- applied to a field in a JSONB bag, where the guard cannot reach it.
  if public.form_field_always_required('student', 'detail', 'class_name') then
    raise exception '0534: a detail key matched';
  end if;

  -- 0041 and 0042's locks survived the re-declaration above.
  if not public.form_field_locked('student', 'column', 'academic_session_id')
     or not public.form_field_locked('enquiry', 'column', 'academic_session_id')
     or public.form_field_locked('enquiry', 'column', 'status') then
    raise exception '0534: 0041/0042''s locks were lost';
  end if;

  -- No stored row still relaxes one of the six.
  select count(*) into v_bad
    from public.form_field_settings s
   where public.form_field_always_required(s.form_key, s.source, s.field_key)
     and not (s.is_visible and s.is_required);
  if v_bad > 0 then
    raise exception '0534: % stored row(s) still make a mandatory field optional', v_bad;
  end if;

  raise notice
    '0534: class + section required on every student form, department + access role on every staff form';
end $$;
