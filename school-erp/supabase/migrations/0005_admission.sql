-- =============================================================================
-- 0005 — ADMISSION: enquiry pipeline, sequences, documents, follow-ups,
--        evaluation setup and the per-record audit history.
--
-- Pipeline (one-directional): enquiry -> application -> evaluation -> confirmation
-- Confirmation outcome:       shortlist | waitlist | confirmed | rejected
-- A record with outcome='confirmed' (or a linked student) is finalized: it can
-- no longer be edited, moved or deleted.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Per-school number sequences
-- -----------------------------------------------------------------------------
create table if not exists public.admission_settings (
  school_id          uuid primary key references public.schools(id) on delete cascade,
  enquiry_prefix     text not null default 'ENQ',
  enquiry_next       int  not null default 1 check (enquiry_next > 0),
  application_prefix text not null default 'APP',
  application_next   int  not null default 1 check (application_next > 0),
  admission_prefix   text not null default 'ADM',
  admission_next     int  not null default 1 check (admission_next > 0),
  receipt_prefix     text not null default 'RCP',
  receipt_next       int  not null default 1 check (receipt_next > 0),
  number_padding     int  not null default 4 check (number_padding between 1 and 10),
  updated_at         timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Enquiries — one row per prospective student, moving through the pipeline
-- -----------------------------------------------------------------------------
create table if not exists public.admission_enquiries (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  enquiry_no          text,
  application_no      text,
  admission_no        text,
  student_name        text not null,
  parent_name         text,
  phone               text,
  email               text,
  class_applied       text,
  section             text,
  source              text default 'walk-in',
  status              text not null default 'enquiry'
    check (status in ('enquiry', 'application', 'evaluation', 'confirmation')),
  outcome             text
    check (outcome is null or outcome in ('shortlist', 'waitlist', 'confirmed', 'rejected')),
  dob                 date,
  gender              text,
  address             text,
  previous_school     text,
  follow_up_date      date,
  notes               text,
  date_of_admission   date,
  -- set once the admission is confirmed and a student record is created
  student_id          uuid references public.students(id) on delete set null,
  details             jsonb not null default '{}'::jsonb,
  custom_fields       jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create unique index if not exists admission_enquiries_admission_no_uq
  on public.admission_enquiries (school_id, admission_no)
  where admission_no is not null and admission_no <> '';

drop trigger if exists trg_enquiries_touch on public.admission_enquiries;
create trigger trg_enquiries_touch before update on public.admission_enquiries
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- Sequence assignment
-- -----------------------------------------------------------------------------

-- Atomically consume the next value of one sequence and return it formatted.
-- The UPDATE ... RETURNING takes a row lock, so concurrent inserts never
-- receive the same number.
create or replace function public.next_admission_number(p_school_id uuid, p_kind text)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_next   int;
  v_prefix text;
  v_pad    int;
begin
  insert into public.admission_settings (school_id) values (p_school_id)
    on conflict (school_id) do nothing;

  case p_kind
    when 'enquiry' then
      update public.admission_settings
         set enquiry_next = enquiry_next + 1, updated_at = now()
       where school_id = p_school_id
       returning enquiry_next - 1, enquiry_prefix, number_padding
        into v_next, v_prefix, v_pad;
    when 'application' then
      update public.admission_settings
         set application_next = application_next + 1, updated_at = now()
       where school_id = p_school_id
       returning application_next - 1, application_prefix, number_padding
        into v_next, v_prefix, v_pad;
    when 'admission' then
      update public.admission_settings
         set admission_next = admission_next + 1, updated_at = now()
       where school_id = p_school_id
       returning admission_next - 1, admission_prefix, number_padding
        into v_next, v_prefix, v_pad;
    when 'receipt' then
      update public.admission_settings
         set receipt_next = receipt_next + 1, updated_at = now()
       where school_id = p_school_id
       returning receipt_next - 1, receipt_prefix, number_padding
        into v_next, v_prefix, v_pad;
    else
      raise exception 'Unknown sequence kind: %', p_kind;
  end case;

  return v_prefix || lpad(v_next::text, v_pad, '0');
end $$;

grant execute on function public.next_admission_number(uuid, text) to authenticated;

-- Enquiry number on insert; application number the first time the record leaves
-- the enquiry stage.
create or replace function public.assign_enquiry_numbers()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    if new.enquiry_no is null then
      new.enquiry_no := public.next_admission_number(new.school_id, 'enquiry');
    end if;
    if new.application_no is null and new.status <> 'enquiry' then
      new.application_no := public.next_admission_number(new.school_id, 'application');
    end if;
  elsif new.application_no is null and new.status <> 'enquiry' then
    new.application_no := public.next_admission_number(new.school_id, 'application');
  end if;
  return new;
end $$;

drop trigger if exists trg_enquiry_numbers on public.admission_enquiries;
create trigger trg_enquiry_numbers
  before insert or update of status on public.admission_enquiries
  for each row execute function public.assign_enquiry_numbers();

-- The pipeline only moves forward, and a finalized record is immutable.
create or replace function public.guard_enquiry_transitions()
returns trigger language plpgsql as $$
declare
  stages constant text[] := array['enquiry', 'application', 'evaluation', 'confirmation'];
begin
  if old.outcome = 'confirmed' and old.student_id is not null then
    -- Allow only bookkeeping updates on a finalized admission.
    if new.status is distinct from old.status
       or new.outcome is distinct from old.outcome
       or new.student_name is distinct from old.student_name
       or new.class_applied is distinct from old.class_applied then
      raise exception 'This admission is confirmed and can no longer be modified';
    end if;
  end if;

  if array_position(stages, new.status) < array_position(stages, old.status) then
    raise exception 'The admission pipeline only moves forward (% -> %)', old.status, new.status;
  end if;

  return new;
end $$;

drop trigger if exists trg_enquiry_guard on public.admission_enquiries;
create trigger trg_enquiry_guard
  before update on public.admission_enquiries
  for each row execute function public.guard_enquiry_transitions();

create or replace function public.guard_enquiry_delete()
returns trigger language plpgsql as $$
begin
  if old.outcome = 'confirmed' or old.student_id is not null then
    raise exception 'A confirmed admission cannot be deleted';
  end if;
  return old;
end $$;

drop trigger if exists trg_enquiry_delete_guard on public.admission_enquiries;
create trigger trg_enquiry_delete_guard
  before delete on public.admission_enquiries
  for each row execute function public.guard_enquiry_delete();

-- -----------------------------------------------------------------------------
-- Required-document master + per-enquiry collection tracking
-- -----------------------------------------------------------------------------
create table if not exists public.admission_documents (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  is_required boolean not null default false,
  -- classes this document is collected for, by name; empty = every class
  class_names text[] not null default '{}',
  sort_order  int not null default 0,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.admission_enquiry_documents (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  enquiry_id  uuid not null references public.admission_enquiries(id) on delete cascade,
  document_id uuid references public.admission_documents(id) on delete set null,
  name        text not null,
  status      text not null default 'pending'
    check (status in ('pending', 'soft_copy', 'collected')),
  file_url    text,
  updated_at  timestamptz not null default now(),
  unique (enquiry_id, name)
);

-- -----------------------------------------------------------------------------
-- Follow-up timeline
-- -----------------------------------------------------------------------------
create table if not exists public.admission_enquiry_followups (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  enquiry_id         uuid not null references public.admission_enquiries(id) on delete cascade,
  stage              text,
  followed_on        date not null default current_date,
  next_followup_date date,
  remark             text,
  created_by         uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Evaluation setup: class-wise exam subjects. Marks obtained are stored on the
-- enquiry in details->'evaluation'->'marks', keyed by subject name.
-- -----------------------------------------------------------------------------
create table if not exists public.admission_exam_subjects (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  class_name   text not null,
  subject_name text not null,
  duration     text,
  max_marks    numeric(6, 2) not null default 100 check (max_marks > 0),
  pass_marks   numeric(6, 2) not null default 35 check (pass_marks >= 0),
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),
  unique (school_id, class_name, subject_name),
  constraint admission_exam_subjects_marks_check check (pass_marks <= max_marks)
);

-- -----------------------------------------------------------------------------
-- Audit / decision history — written by triggers, never by the app
-- -----------------------------------------------------------------------------
create table if not exists public.admission_enquiry_history (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  enquiry_id uuid not null references public.admission_enquiries(id) on delete cascade,
  event      text not null,
  detail     text,
  changes    jsonb,
  actor      uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create or replace function public.log_enquiry_history()
returns trigger language plpgsql security definer set search_path = public as $$
declare changed jsonb;
begin
  if tg_op = 'INSERT' then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (new.school_id, new.id, 'created',
            'Enquiry created at the ' || new.status || ' stage', auth.uid());
    return new;
  end if;

  if new.student_id is not null and old.student_id is null then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (new.school_id, new.id, 'confirmed',
            'Admission confirmed (Adm No ' || coalesce(new.admission_no, '-') || ')', auth.uid());
    return new;
  end if;

  if new.status is distinct from old.status then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (new.school_id, new.id, 'stage_changed',
            'Moved from ' || old.status || ' to ' || new.status, auth.uid());
    return new;
  end if;

  if new.outcome is distinct from old.outcome then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (new.school_id, new.id, 'outcome_changed',
            'Outcome set to ' || coalesce(new.outcome, '-'), auth.uid());
    return new;
  end if;

  select jsonb_object_agg(n.key, jsonb_build_object('old', to_jsonb(old) -> n.key, 'new', n.value))
    into changed
  from jsonb_each(to_jsonb(new)) as n(key, value)
  where to_jsonb(old) -> n.key is distinct from n.value
    and n.key not in ('updated_at', 'created_at', 'enquiry_no', 'application_no');

  if changed is not null then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, changes, actor)
    values (new.school_id, new.id, 'updated',
            'Edited: ' || array_to_string(array(select jsonb_object_keys(changed)), ', '),
            changed, auth.uid());
  end if;
  return new;
end $$;

drop trigger if exists trg_enquiry_history_ins on public.admission_enquiries;
create trigger trg_enquiry_history_ins after insert on public.admission_enquiries
  for each row execute function public.log_enquiry_history();

drop trigger if exists trg_enquiry_history_upd on public.admission_enquiries;
create trigger trg_enquiry_history_upd after update on public.admission_enquiries
  for each row execute function public.log_enquiry_history();

create or replace function public.log_document_history()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
  values (
    new.school_id, new.enquiry_id,
    case new.status
      when 'collected' then 'document_collected'
      when 'soft_copy' then 'document_uploaded'
      else 'document_updated'
    end,
    new.name || ' marked ' || replace(new.status, '_', ' '),
    auth.uid());
  return new;
end $$;

drop trigger if exists trg_document_history on public.admission_enquiry_documents;
create trigger trg_document_history
  after insert or update on public.admission_enquiry_documents
  for each row execute function public.log_document_history();

-- History is append-only: no update / delete policies are granted below.
alter table public.admission_enquiry_history enable row level security;
drop policy if exists admission_enquiry_history_select on public.admission_enquiry_history;
create policy admission_enquiry_history_select on public.admission_enquiry_history
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('admissions', false)));

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('admission_settings',           'admissions');
select public.apply_tenant_rls('admission_enquiries',          'admissions');
select public.apply_tenant_rls('admission_documents',          'admissions');
select public.apply_tenant_rls('admission_enquiry_documents',  'admissions');
select public.apply_tenant_rls('admission_enquiry_followups',  'admissions');
select public.apply_tenant_rls('admission_exam_subjects',      'admissions');

create index if not exists idx_enquiries_school   on public.admission_enquiries(school_id, created_at desc);
create index if not exists idx_enquiries_status   on public.admission_enquiries(school_id, status);
create index if not exists idx_enquiries_session  on public.admission_enquiries(school_id, academic_session_id);
create index if not exists idx_enquiries_student  on public.admission_enquiries(student_id);
create index if not exists idx_adm_docs_school    on public.admission_documents(school_id, sort_order);
create index if not exists idx_adm_enq_docs_enq   on public.admission_enquiry_documents(enquiry_id);
create index if not exists idx_adm_followups_enq
  on public.admission_enquiry_followups(enquiry_id, followed_on desc, created_at desc);
create index if not exists idx_adm_followups_next
  on public.admission_enquiry_followups(school_id, next_followup_date)
  where next_followup_date is not null;
create index if not exists idx_adm_exam_subjects_class
  on public.admission_exam_subjects(school_id, class_name, sort_order);
create index if not exists idx_adm_history_enq
  on public.admission_enquiry_history(enquiry_id, created_at desc);

notify pgrst, 'reload schema';
