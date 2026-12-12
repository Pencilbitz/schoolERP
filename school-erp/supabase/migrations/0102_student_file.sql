-- =============================================================================
-- 0102 — The student's file: documents, health, conduct and notes.
--
-- Everything a school keeps about a child that is not a field on a form. Four
-- registers and one bucket, all hanging off `students`, all narrowing with the
-- class teacher who is allowed to see them.
--
-- ── What was actually missing ──────────────────────────────────────────────
-- `students.photo_url` has existed since 0004 and is READ in thirteen places —
-- the ID card, the roll, the fee counter, the letters picker, the record
-- header — and WRITTEN in none. Every identity card this product has ever
-- printed carries an empty box, and no screen in the application can fill it.
-- Staff have an upload (0001's `staff-docs`), applicants have one
-- (`admission-docs`); the children the school exists for have neither.
--
-- The documents are worse than absent. A family hands over a birth
-- certificate, an Aadhaar copy and the previous school's transfer certificate
-- at admission, `admission_enquiry_documents` files them against the ENQUIRY,
-- and `confirm_admission` — which copies gender, religion, blood group and the
-- whole `details` bag — leaves them behind. The child is admitted and their
-- paperwork stays on a record nobody opens again. §6 fixes that.
--
-- ── Why health is a log and not six more fields ────────────────────────────
-- The record already carries height, weight, allergies and conditions, and
-- they are the WRONG shape: a height is true on a date. A school weighs every
-- child twice a year, and the question it is asked — by a parent, by a doctor,
-- by anybody wondering whether a child is growing — is not "how tall are they"
-- but "how have they changed". One row per checkup answers both; a column
-- answers the second by destroying the evidence for it.
--
-- The static fields stay. They are the standing facts (blood group, allergy,
-- the family doctor's number) that somebody needs at once in an emergency
-- without reading a history, and they are what the ID card prints.
--
-- ── Why conduct is its own register and not a `details` flag ───────────────
-- The admission form asks "any previous disciplinary issues: yes/no". That is
-- a question about ANOTHER school's record, answered by the parent, and it is
-- all this product has ever held. A school that suspends a child on Tuesday
-- has nowhere to write it down.
--
-- An incident carries what an incident carries: when, what kind, how serious,
-- what was done, and — the field that matters most in practice and is left out
-- of every schema that treats this as a note — whether the parents were told,
-- and on what day. A school asked "did you inform the family" six months later
-- needs a date, not a memory.
--
-- ── Why notes are separate from conduct ────────────────────────────────────
-- A remark is not an incident. "Rang mother about the bus, she will collect
-- him from the gate" belongs in the child's file and does not belong in a
-- disciplinary register that a parent may one day ask to see. Collapsing them
-- makes every phone call look like a charge sheet, which is how a school stops
-- writing anything down.
--
-- ── Why the checklist master is `admission_documents` and not a new one ────
-- A school configures "Birth certificate, required, classes I-V" once, under
-- Settings → Admission documents. A second master for student documents would
-- ask it to type the same list twice and keep them in step by hand. Reusing it
-- also makes §6's carry-forward exact — the same `document_id` on both sides,
-- so a document collected at admission is the same row of the checklist after
-- admission, not a string that happens to match.
--
-- `document_id` is nullable throughout: the checklist is a suggestion, and a
-- school must be able to attach a court order nobody put on a list.
--
-- ── BEHAVIOUR CHANGE ───────────────────────────────────────────────────────
-- Additive. Four new tables, one new bucket, one function replaced. Nothing
-- existing changes shape, and `confirm_admission` gains a copy step that
-- cannot fail an admission — see the comment on it.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Somewhere for the files to live                                          */
/* -------------------------------------------------------------------------- */

-- Public, like the other three. The URLs are unguessable (uuid path + epoch)
-- and the alternative — signed URLs — would have to be re-signed on every
-- render of the roll, the ID card sheet and the fee counter. That is 0001's
-- reasoning and this bucket does not get to differ from it: one rule for
-- attachments, not two.
insert into storage.buckets (id, name, public)
values ('student-docs', 'student-docs', true)
on conflict (id) do nothing;

do $$
begin
  execute 'drop policy if exists student_docs_read on storage.objects';
  execute 'create policy student_docs_read on storage.objects
             for select using (bucket_id = ''student-docs'')';

  execute 'drop policy if exists student_docs_insert on storage.objects';
  execute 'create policy student_docs_insert on storage.objects
             for insert to authenticated with check (bucket_id = ''student-docs'')';

  execute 'drop policy if exists student_docs_update on storage.objects';
  execute 'create policy student_docs_update on storage.objects
             for update to authenticated using (bucket_id = ''student-docs'')';

  execute 'drop policy if exists student_docs_delete on storage.objects';
  execute 'create policy student_docs_delete on storage.objects
             for delete to authenticated using (bucket_id = ''student-docs'')';
end $$;

/* -------------------------------------------------------------------------- */
/* 2. Documents                                                                */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_documents (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  student_id  uuid not null references public.students(id) on delete cascade,

  -- Carried for scope narrowing, exactly as `student_letters` carries it. A
  -- document has no class of its own; it inherits the child's, and §5 keeps it
  -- true. Without this a class teacher under the IAM flag reads every child's
  -- birth certificate in the school.
  class_id    uuid references public.classes(id) on delete set null,
  section_id  uuid references public.sections(id) on delete set null,

  -- Which line of the school's checklist this is, when it is one at all.
  document_id uuid references public.admission_documents(id) on delete set null,
  name        text not null check (length(btrim(name)) >= 1),

  status      text not null default 'pending'
              check (status in ('pending', 'soft_copy', 'collected')),
  file_url    text,

  -- A caste certificate expires. A passport expires. A birth certificate does
  -- not, and both columns stay null for it — which is why neither is required.
  issued_on   date,
  expires_on  date,
  note        text,

  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- One row per document per child. The upload replaces, it does not
  -- accumulate — a school re-scanning a smudged birth certificate wants the
  -- new scan, not two rows and a guess about which is current.
  unique (student_id, name),

  constraint student_documents_dates_ck
    check (expires_on is null or issued_on is null or expires_on >= issued_on)
);

create index if not exists idx_student_documents_student
  on public.student_documents (school_id, student_id);

-- The compliance question — "which children are missing a required document" —
-- is asked across the school, not per child, so it gets its own index.
create index if not exists idx_student_documents_status
  on public.student_documents (school_id, status)
  where status <> 'collected';

drop trigger if exists trg_student_documents_touch on public.student_documents;
create trigger trg_student_documents_touch before update on public.student_documents
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. Health                                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_health_checkups (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  student_id   uuid not null references public.students(id) on delete cascade,
  class_id     uuid references public.classes(id) on delete set null,
  section_id   uuid references public.sections(id) on delete set null,

  checked_on   date not null default current_date,

  -- Numeric, not text, because the point of a series is that it can be
  -- compared. `numeric(5,1)` holds 250.0 cm and 999.9 kg — beyond any child,
  -- which is the right kind of headroom for a field a clerk types into.
  height_cm    numeric(5,1) check (height_cm is null or (height_cm > 0 and height_cm < 300)),
  weight_kg    numeric(5,1) check (weight_kg is null or (weight_kg > 0 and weight_kg < 500)),

  -- Free text on purpose. Vision is written "6/6", "6/9 with glasses" or
  -- "normal" depending on who examined the child, and a school that is handed
  -- a paper report copies what the paper says.
  vision_left  text,
  vision_right text,
  dental       text,
  ear_nose_throat text,
  bp           text,
  pulse        integer check (pulse is null or (pulse > 0 and pulse < 300)),

  remarks      text,
  -- The visiting doctor, who is not a user of this system and never will be.
  examined_by  text,

  recorded_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists idx_student_health_student
  on public.student_health_checkups (school_id, student_id, checked_on desc);

drop trigger if exists trg_student_health_touch on public.student_health_checkups;
create trigger trg_student_health_touch before update on public.student_health_checkups
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. Conduct and notes                                                        */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_incidents (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  student_id       uuid not null references public.students(id) on delete cascade,
  class_id         uuid references public.classes(id) on delete set null,
  section_id       uuid references public.sections(id) on delete set null,

  occurred_on      date not null default current_date,

  -- A fixed list, because this one is counted. "How many bullying incidents
  -- this term" is a question a school is asked by its board and sometimes by
  -- the state, and free text cannot answer it.
  category         text not null default 'other'
                   check (category in ('discipline', 'bullying', 'property', 'attendance',
                                       'uniform', 'academic', 'safety', 'commendation', 'other')),

  -- Commendation sits in the same register deliberately. A conduct record that
  -- can only hold bad news is one teachers learn not to open.
  severity         text not null default 'minor'
                   check (severity in ('minor', 'major', 'serious')),

  description      text not null check (length(btrim(description)) >= 3),
  action_taken     text,

  -- The teacher who saw it, as text: the person who witnessed an incident is
  -- often not the person sitting at the computer entering it.
  reported_by      text,

  parents_informed boolean not null default false,
  informed_on      date,

  status           text not null default 'open' check (status in ('open', 'resolved')),
  resolved_on      date,
  resolution       text,

  recorded_by      uuid references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),

  -- A date without the fact it dates is a lie waiting to be read the wrong
  -- way round, so the two move together.
  constraint student_incidents_informed_ck
    check (informed_on is null or parents_informed),
  constraint student_incidents_resolved_ck
    check (status = 'resolved' or (resolved_on is null and resolution is null))
);

create index if not exists idx_student_incidents_student
  on public.student_incidents (school_id, student_id, occurred_on desc);

create index if not exists idx_student_incidents_open
  on public.student_incidents (school_id, occurred_on desc)
  where status = 'open';

drop trigger if exists trg_student_incidents_touch on public.student_incidents;
create trigger trg_student_incidents_touch before update on public.student_incidents
  for each row execute function public.touch_updated_at();

create table if not exists public.student_notes (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  class_id   uuid references public.classes(id) on delete set null,
  section_id uuid references public.sections(id) on delete set null,

  noted_on   date not null default current_date,
  category   text not null default 'general'
             check (category in ('general', 'academic', 'behaviour', 'attendance',
                                 'fees', 'health', 'meeting', 'phone_call')),
  body       text not null check (length(btrim(body)) >= 1),

  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_student_notes_student
  on public.student_notes (school_id, student_id, noted_on desc);

drop trigger if exists trg_student_notes_touch on public.student_notes;
create trigger trg_student_notes_touch before update on public.student_notes
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 5. Keep the scope columns true                                              */
/*                                                                            */
/* The same bridge 0022 built for `attendance`, and for the same reason: the   */
/* application writes a student id, and the class teacher's narrowing needs a  */
/* class id. Resolved through the student so it cannot disagree with the roll. */
/* -------------------------------------------------------------------------- */

create or replace function public.sync_student_file_scope_ids()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.class_id is null or new.section_id is null then
    select s.class_id, s.section_id into new.class_id, new.section_id
      from public.students s where s.id = new.student_id;
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['student_documents', 'student_health_checkups',
                           'student_incidents', 'student_notes'] loop
    execute format('drop trigger if exists %I on public.%I', 'trg_' || t || '_scope', t);
    execute format(
      'create trigger %I before insert or update of student_id on public.%I
         for each row execute function public.sync_student_file_scope_ids()',
      'trg_' || t || '_scope', t);
  end loop;
end $$;

-- The narrowing itself. All four hang off `students.list`: a school that may
-- see a child may see that child's file. Splitting health and conduct into
-- their own grants is a defensible future migration — the medical fields on
-- the record form already sit behind this grant, so shipping them here changes
-- nothing about who can read what, and inventing two page keys that no role
-- editor can set would.
insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('student_documents', 'students.list', null, null, 'class_id', 'section_id', null, null,
   'Inherits the child''s class and section at upload time, like student_letters.'),
  ('student_health_checkups', 'students.list', null, null, 'class_id', 'section_id', null, null,
   'A checkup is filed where the child was when it happened, not where they are now.'),
  ('student_incidents', 'students.list', null, null, 'class_id', 'section_id', null, null,
   'Conduct follows the class the incident happened in.'),
  ('student_notes', 'students.list', null, null, 'class_id', 'section_id', null, null,
   'A remark follows the class it was written in.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('student_documents', 'students');
select public.apply_tenant_rls('student_health_checkups', 'students');
select public.apply_tenant_rls('student_incidents', 'students');
select public.apply_tenant_rls('student_notes', 'students');

/* -------------------------------------------------------------------------- */
/* 6. The paperwork follows the child                                          */
/*                                                                            */
/* `confirm_admission` unchanged except for the copy at the end. Everything    */
/* above it is 0009's text.                                                    */
/* -------------------------------------------------------------------------- */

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
end $$;

grant execute on function public.confirm_admission(uuid, text, text, uuid, date) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Prove it                                                                 */
/*                                                                            */
/* `create table if not exists` is silent when the table already exists in a   */
/* shape this file did not write — which is how a column goes missing and the  */
/* migration still reports success. These blocks fail loudly instead.          */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_missing text;
begin
  select string_agg(format('%s.%s', t.table_name, t.column_name), ', ')
    into v_missing
    from (values
      ('student_documents', 'expires_on'),
      ('student_documents', 'document_id'),
      ('student_documents', 'section_id'),
      ('student_health_checkups', 'height_cm'),
      ('student_health_checkups', 'examined_by'),
      ('student_incidents', 'parents_informed'),
      ('student_incidents', 'informed_on'),
      ('student_incidents', 'severity'),
      ('student_notes', 'category'),
      ('student_notes', 'body')
    ) as t(table_name, column_name)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public'
        and c.table_name   = t.table_name
        and c.column_name  = t.column_name);

  if v_missing is not null then
    raise exception 'student file tables are not the shape 0102 describes — missing: %', v_missing;
  end if;
end $$;

do $$
declare
  v_count integer;
begin
  -- Every one of the four must have the full set of policies, or somebody
  -- reads another school's children.
  select count(*) into v_count
    from pg_policies
   where schemaname = 'public'
     and tablename in ('student_documents', 'student_health_checkups',
                       'student_incidents', 'student_notes');

  if v_count <> 16 then
    raise exception 'expected 16 policies across the four student file tables, found %', v_count;
  end if;

  -- And the copy step must actually be in the function that was just replaced.
  if not exists (
    select 1 from pg_proc p
     where p.proname = 'confirm_admission'
       and pg_get_functiondef(p.oid) like '%student_documents%')
  then
    raise exception 'confirm_admission was not replaced with the document carry-forward';
  end if;
end $$;

notify pgrst, 'reload schema';
