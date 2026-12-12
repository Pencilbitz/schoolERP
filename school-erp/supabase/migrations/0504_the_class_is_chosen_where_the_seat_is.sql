-- =============================================================================
-- 0504 — the class is chosen where the seat is
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- The confirmation dialog decides an admission number, a section, an academic
-- session, a fee category and a date. It never showed the CLASS, and could not
-- change it — `confirm_admission` reads `class_applied` off the record and has
-- no parameter for it.
--
-- That is the one field on the dialog whose value everything else on the
-- dialog depends on. The section list is the class's sections. The fee
-- category list is the class's price lists. The admission number comes from
-- the class's own register where a school keeps one per class. The bus fare is
-- priced per class. So a class that is wrong makes every other answer on the
-- screen wrong, silently, and the clerk cannot see the field to check it.
--
-- And the class IS often wrong at this point. A parent writes "5th" on a form
-- in January; the office seats the child in Grade 5; the child is actually
-- repeating. The only remedy was to admit them into the wrong class and move
-- them afterwards from the student record — after the fee category and the
-- section had already been committed against a class they were not joining.
--
-- ── What this changes ───────────────────────────────────────────────────────
-- `p_class_applied text default null`. Null is what every existing caller
-- sends and means exactly what it meant before: use the record's own class.
-- A name that differs resolves strictly — an unknown class is refused rather
-- than falling back to the record's `class_id`, which is the class being
-- corrected away from.
--
-- The enquiry is updated to agree with the student it became, so the admission
-- reports that read `class_applied` cannot disagree with the roll.
--
-- ── The check that comes with the new door ──────────────────────────────────
-- A section must belong to the class being joined. It never had to be checked
-- while the class could not change: the only section a caller could send was
-- one the dialog had listed for the record's own class. Now that the class can
-- be corrected, an "A" carried over from Grade 5 onto a Grade 6 that runs
-- "Alpha" and "Beta" would put the child on a roll that does not exist — the
-- same silence 0499 closed for the fee category.
-- =============================================================================

-- The five- and six-argument forms go; PostgREST resolves an overload by the
-- names it is given, and leaving the old one would let a caller reach a
-- version that cannot be told the class.
drop function if exists public.confirm_admission(uuid, text, text, uuid, date);
drop function if exists public.confirm_admission(uuid, text, text, uuid, date, uuid);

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
  -- A seat in a named section, where the class has any.
  --
  -- A school that has not divided its classes has nothing to answer, and
  -- refusing it would make this rule an obstacle rather than a decision.
  ---------------------------------------------------------------------------
  v_has_sections := v_class_id is not null and exists (
    select 1 from public.sections s where s.class_id = v_class_id);

  if v_has_sections and v_section is null then
    raise exception
      'A section is needed before % can be admitted.', e.student_name
      using hint = 'Choose one on the confirmation dialog — it decides the roll this child joins.';
  end if;

  -- The section has to be one of THIS class's.
  --
  -- Never checked before, and it did not matter while the class could not
  -- change: the only section a caller could send was one the dialog had listed
  -- for the record's own class. A class that can be corrected on the way
  -- through opens the door — "A" carried over from Grade 5 onto a Grade 6 that
  -- runs "Alpha" and "Beta" would put the child on a roll that does not exist,
  -- which is the same silence 0499 closed for the fee category.
  if v_has_sections and v_section is not null and not exists (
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
    v_school_id, v_session, trim(p_admission_no), v_first, v_last,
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
  returning id into v_student_id;

  update public.admission_enquiries
     set student_id        = v_student_id,
         outcome           = 'confirmed',
         -- The record agrees with the student it just became. Without this the
         -- enquiry would go on naming the class the clerk corrected away from,
         -- and every admission report reading `class_applied` would disagree
         -- with the roll.
         class_applied     = coalesce(v_class_name, class_applied),
         class_id          = coalesce(v_class_id, class_id),
         admission_no      = trim(p_admission_no),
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
    raise exception 'Admission number "%" is already in use', p_admission_no;
end $function$;

comment on function public.confirm_admission(uuid, text, text, uuid, date, uuid, text) is
  'Converts a confirmed enquiry into a student in one transaction. p_class_applied (0504) '
  'corrects the class on the way through; null keeps the record''s own.';

grant execute on function public.confirm_admission(uuid, text, text, uuid, date, uuid, text)
  to authenticated;
