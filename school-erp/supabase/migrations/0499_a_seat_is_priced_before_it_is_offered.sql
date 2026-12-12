-- =============================================================================
-- 0499 — A seat is priced before it is offered
--
-- Until now the admission pipeline handed over a child and nothing else. The
-- student record arrived on the roll with `fee_category_id` null, no optional
-- heads taken up and no bus seat, and three separate offices had to be told
-- afterwards — on three separate screens, from a record that no longer said
-- anything about what had been agreed at the counter.
--
-- The consequence is not cosmetic. A student with no fee category falls back
-- to the class-wide structure if there is one and is charged NOTHING if there
-- is not, and "charged nothing" reads exactly like "owes nothing" on every
-- screen in the fee module (the same sentence `assignFeeCategory` opens with).
-- So a child admitted in April could sit unbilled until somebody noticed in
-- August, and the family were never told the bus was not booked.
--
-- ── What is added ──────────────────────────────────────────────────────────
-- Four answers, carried on the enquiry from the evaluation step onward, so the
-- decision is taken while the family is still in the room:
--
--   fee_category_id        which price list this child goes on
--   optional_fee_type_ids  the optional heads they opted into
--   transport_stop_id      the bus stop, if any
--   transport_direction    pickup / drop / both
--
-- They are held on the ENQUIRY rather than written straight through, because
-- until `confirm_admission` runs there is no student row to hang them on, and
-- a plan that has to survive a clerk closing the tab cannot live in a form.
--
-- ── What confirmation now does with them ───────────────────────────────────
-- `confirm_admission` gains `p_fee_category_id` and, in the same transaction
-- that creates the student:
--
--   • sets `students.fee_category_id`, so the bill prices on day one;
--   • inserts one `student_optional_fees` row per opted-in head;
--   • inserts a `transport_assignments` row when a stop was chosen.
--
-- One transaction, for the reason 0009 gave when it wrote the first version:
-- there must be no window in which a child is on the roll and unbilled.
--
-- ── Mandatory, but only where the school has an answer to give ─────────────
-- A section and a fee category are REQUIRED at confirmation — that is the
-- decision this migration exists to force. But required is checked against
-- what the school has actually configured:
--
--   • a section is required only when the class HAS sections;
--   • a fee category is required only when the school has at least one
--     un-archived category.
--
-- Anything else would be a rule that bricks admissions for a school which has
-- not set up the fee module yet, and no school asked for that. Optional heads
-- and transport are never required: "this child does not take the bus" is a
-- complete answer and the screen says so rather than the database refusing.
--
-- ── The 5-argument function is dropped, not left beside this one ───────────
-- `create or replace` with an extra defaulted parameter leaves the old
-- signature in place, and a 5-argument call then matches BOTH — PostgREST
-- answers "function is not unique" and every confirmation fails. So the old
-- one goes first. The only caller is `confirmAdmission`, updated with it.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. What was agreed at the counter                                          */
/*                                                                            */
/* `on delete set null` on both references, deliberately: a school that        */
/* deletes a fee category or a stop has not un-decided this admission, and a   */
/* cascade here would delete the enquiry — the record of a child — because     */
/* somebody tidied up the transport screen.                                    */
/* -------------------------------------------------------------------------- */

alter table public.admission_enquiries
  add column if not exists fee_category_id uuid
    references public.student_fee_categories(id) on delete set null,
  add column if not exists optional_fee_type_ids uuid[] not null default '{}',
  add column if not exists transport_stop_id uuid
    references public.transport_stops(id) on delete set null,
  add column if not exists transport_direction text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'admission_enquiries_transport_direction_check'
       and conrelid = 'public.admission_enquiries'::regclass)
  then
    alter table public.admission_enquiries
      add constraint admission_enquiries_transport_direction_check
      check (transport_direction is null
             or transport_direction in ('pickup', 'drop', 'both'));
  end if;
end $$;

comment on column public.admission_enquiries.fee_category_id is
  'The price list this child will be billed on, chosen before confirmation and '
  'copied onto the student by confirm_admission — see 0499.';
comment on column public.admission_enquiries.optional_fee_type_ids is
  'Optional heads the family opted into. Become student_optional_fees rows at '
  'confirmation. Empty is a decision, not a gap.';
comment on column public.admission_enquiries.transport_stop_id is
  'The stop the seat was booked from, or null for a child who does not ride.';

/* -------------------------------------------------------------------------- */
/* 2. Confirmation carries all four across                                    */
/* -------------------------------------------------------------------------- */

drop function if exists public.confirm_admission(uuid, text, text, uuid, date);

create or replace function public.confirm_admission(
  p_enquiry_id uuid,
  p_admission_no text,
  p_section text default null,
  p_session_id uuid default null,
  p_date_of_admission date default null,
  p_fee_category_id uuid default null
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
  v_class_id := e.class_id;
  if v_class_id is null and coalesce(btrim(e.class_applied), '') <> '' then
    select c.id into v_class_id
      from public.classes c
     where c.school_id = v_school_id
       and lower(btrim(c.name)) = lower(btrim(e.class_applied))
     limit 1;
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
    e.class_applied, coalesce(v_section, e.section),
    e.details ->> 'religion', e.details ->> 'blood_group',
    v_admitted_on,
    'active', v_details, e.custom_fields, v_category
  )
  returning id into v_student_id;

  update public.admission_enquiries
     set student_id        = v_student_id,
         outcome           = 'confirmed',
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

comment on function public.confirm_admission(uuid, text, text, uuid, date, uuid) is
  'Creates the student and, in the same transaction, carries across the '
  'documents, the fee category, the optional heads and the bus seat agreed at '
  'admission. Refuses without a section or a fee category where the school has '
  'either configured — see 0499.';

grant execute on function public.confirm_admission(uuid, text, text, uuid, date, uuid)
  to authenticated;
