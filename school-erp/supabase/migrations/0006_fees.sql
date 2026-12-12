-- =============================================================================
-- 0006 — FEES.
--
-- Two layers:
--   1. Application fees + receipts — the flow the reference ERP implements:
--      an amount per class per session, collected at the application stage,
--      producing a numbered, soft-deletable receipt with a full audit trail.
--   2. Fee master data (types, structures, concessions, fines, tax, banking) —
--      the settings the reference ERP navigates to. Modelled here as real,
--      tenant-scoped CRUD so the module is functional rather than stubbed.
--
-- Receipts are soft-deleted (deleted_at / deleted_by) so "who collected" and
-- "who cancelled" survive.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Application fee per class per session
-- -----------------------------------------------------------------------------
create table if not exists public.application_fees (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  class_id            uuid not null references public.classes(id) on delete cascade,
  amount              numeric(12, 2) not null default 0 check (amount >= 0),
  updated_at          timestamptz not null default now(),
  unique (academic_session_id, class_id)
);

-- -----------------------------------------------------------------------------
-- 2. Fee master data
-- -----------------------------------------------------------------------------
create table if not exists public.fee_types (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,                 -- Tuition, Transport, Activity…
  code         text,
  description  text,
  is_recurring boolean not null default false,
  is_active    boolean not null default true,
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.student_fee_categories (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,                  -- General, RTE, Staff Ward…
  description text,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

-- A named fee plan for one class in one session.
create table if not exists public.fee_structures (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,
  class_id            uuid references public.classes(id) on delete cascade,
  category_id         uuid references public.student_fee_categories(id) on delete set null,
  name                text not null,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  unique (school_id, academic_session_id, class_id, name)
);

create table if not exists public.fee_structure_items (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  structure_id uuid not null references public.fee_structures(id) on delete cascade,
  fee_type_id  uuid not null references public.fee_types(id) on delete restrict,
  amount       numeric(12, 2) not null default 0 check (amount >= 0),
  due_date     date,
  installment  text,                           -- Term 1, April, Annual…
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),
  unique (structure_id, fee_type_id, installment)
);

create table if not exists public.fee_concessions (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  concession_type text not null default 'percent' check (concession_type in ('percent', 'amount')),
  value        numeric(12, 2) not null default 0 check (value >= 0),
  description  text,
  is_active    boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (school_id, name),
  constraint fee_concessions_percent_range
    check (concession_type <> 'percent' or value <= 100)
);

create table if not exists public.student_fee_concessions (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  student_id    uuid not null references public.students(id) on delete cascade,
  concession_id uuid not null references public.fee_concessions(id) on delete cascade,
  fee_type_id   uuid references public.fee_types(id) on delete cascade,
  remark        text,
  created_at    timestamptz not null default now(),
  unique (student_id, concession_id, fee_type_id)
);

create table if not exists public.fee_fines (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  fine_type   text not null default 'fixed' check (fine_type in ('fixed', 'daily', 'percent')),
  value       numeric(12, 2) not null default 0 check (value >= 0),
  grace_days  int not null default 0 check (grace_days >= 0),
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.bank_accounts (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  name           text not null,
  account_number text,
  ifsc           text,
  branch         text,
  is_default     boolean not null default false,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  unique (school_id, name)
);

-- Free-form per-school fee configuration (tax rules, challan/receipt options).
create table if not exists public.fee_settings (
  school_id  uuid primary key references public.schools(id) on delete cascade,
  tax        jsonb not null default '{}'::jsonb,
  numbering  jsonb not null default '{}'::jsonb,
  options    jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- 3. Receipts — used by the admission application fee and by student fees
-- -----------------------------------------------------------------------------
create table if not exists public.fee_receipts (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  class_id            uuid references public.classes(id) on delete set null,
  enquiry_id          uuid references public.admission_enquiries(id) on delete set null,
  student_id          uuid references public.students(id) on delete set null,
  receipt_no          text,
  fee_for             text not null default 'Application Fee',
  amount              numeric(12, 2) not null check (amount >= 0),
  payment_mode        text not null default 'cash'
    check (payment_mode in ('cash', 'online', 'cheque', 'card')),
  reference_no        text,
  bank_account_id     uuid references public.bank_accounts(id) on delete set null,
  remark              text,
  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  deleted_by          uuid references public.profiles(id) on delete set null,
  constraint fee_receipts_target_check
    check (enquiry_id is not null or student_id is not null)
);

create unique index if not exists fee_receipts_no_uq
  on public.fee_receipts (school_id, receipt_no)
  where receipt_no is not null;

-- Assign the receipt number from the school's sequence.
create or replace function public.assign_receipt_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.receipt_no is null then
    new.receipt_no := public.next_admission_number(new.school_id, 'receipt');
  end if;
  return new;
end $$;

drop trigger if exists trg_receipt_no on public.fee_receipts;
create trigger trg_receipt_no before insert on public.fee_receipts
  for each row execute function public.assign_receipt_no();

-- Mirror collection / cancellation into the enquiry audit trail.
create or replace function public.log_fee_history()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.enquiry_id is null then
    return new;
  end if;

  if tg_op = 'INSERT' then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (new.school_id, new.enquiry_id, 'fee_collected',
            'Fee ' || to_char(new.amount, 'FM999999990.00') ||
            ' collected (' || coalesce(new.receipt_no, '-') || ')',
            coalesce(new.created_by, auth.uid()));
  elsif new.deleted_at is not null and old.deleted_at is null then
    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (new.school_id, new.enquiry_id, 'fee_deleted',
            'Receipt ' || coalesce(new.receipt_no, '-') || ' cancelled',
            coalesce(new.deleted_by, auth.uid()));
  end if;
  return new;
end $$;

drop trigger if exists trg_fee_history on public.fee_receipts;
create trigger trg_fee_history after insert or update on public.fee_receipts
  for each row execute function public.log_fee_history();

-- A receipt is never hard-deleted; cancelling sets deleted_at.
create or replace function public.guard_receipt_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Receipts are cancelled (soft-deleted), not removed';
end $$;

drop trigger if exists trg_receipt_delete_guard on public.fee_receipts;
create trigger trg_receipt_delete_guard before delete on public.fee_receipts
  for each row execute function public.guard_receipt_delete();

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('application_fees',        'admission_fees');
select public.apply_tenant_rls('fee_receipts',            'admission_fees');
select public.apply_tenant_rls('fee_types',               'fees');
select public.apply_tenant_rls('student_fee_categories',  'fees');
select public.apply_tenant_rls('fee_structures',          'fees');
select public.apply_tenant_rls('fee_structure_items',     'fees');
select public.apply_tenant_rls('fee_concessions',         'fees');
select public.apply_tenant_rls('student_fee_concessions', 'fees');
select public.apply_tenant_rls('fee_fines',               'fees');
select public.apply_tenant_rls('bank_accounts',           'fees');
select public.apply_tenant_rls('fee_settings',            'fees');

create index if not exists idx_app_fees_session   on public.application_fees(academic_session_id);
create index if not exists idx_receipts_enquiry   on public.fee_receipts(enquiry_id, created_at desc);
create index if not exists idx_receipts_student   on public.fee_receipts(student_id, created_at desc);
create index if not exists idx_receipts_school    on public.fee_receipts(school_id, created_at desc);
create index if not exists idx_receipts_live      on public.fee_receipts(school_id) where deleted_at is null;
create index if not exists idx_fee_types_school   on public.fee_types(school_id, sort_order);
create index if not exists idx_fee_struct_session on public.fee_structures(school_id, academic_session_id);
create index if not exists idx_fee_items_struct   on public.fee_structure_items(structure_id, sort_order);
create index if not exists idx_stud_concession    on public.student_fee_concessions(student_id);

notify pgrst, 'reload schema';
