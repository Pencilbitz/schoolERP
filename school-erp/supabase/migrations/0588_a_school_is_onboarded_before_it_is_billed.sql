-- =============================================================================
-- 0588 — A school is onboarded before it is billed.
-- =============================================================================
-- Until now `provisionTenant` was one form: type a name, a code and an admin
-- password, press the button, and a live tenant existed. Nothing recorded who
-- asked for it, what was agreed, what it would cost, or who said yes. The first
-- anyone knew of the commercials was when 0582's generator billed the school
-- the plan's list price.
--
-- This migration puts the paperwork in front of the tenant, in the order the
-- business actually does it:
--
--   1. APPLICATION  — a school's details are keyed, documents attached, and the
--                     record is SUBMITTED for approval. Approval is a decision
--                     by a second person, recorded with a name and a date.
--   2. PURCHASE ORDER — raised only against an APPROVED application. It carries
--                     the signed paperwork and the commercials: the rate per
--                     student, the minimum billable roll, the cycle, and the
--                     date invoicing starts. It is submitted and approved in
--                     its own right.
--   3. THE TENANT   — the school code, the database rows and the administrator's
--                     login may be created ONLY once a purchase order is
--                     approved. That is the gate the whole file exists for.
--   4. INVOICES     — generated from the purchase order, not from the plan
--                     price: each cycle counts the school's REAL active
--                     students on the day and bills
--                     `max(active, minimum) × rate_per_student`. A generated
--                     invoice is NOT issued — it waits in `pending_approval`
--                     until an operator approves it, and only then does it take
--                     a gapless number and become visible to the school.
--
-- Everything is platform-scoped, like 0582: written by the super admin, read by
-- a tenant for its own rows alone.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Two more numbered document series.
-- -----------------------------------------------------------------------------
-- Applications and purchase orders are quoted at people over the phone, so they
-- get the same gapless, financial-year-scoped treatment as an invoice rather
-- than a raw uuid. `billing_next_number` grew two cases; without them the
-- prefix would have come out as 'PURCHASE_ORDER/2026-27/'.
alter table public.billing_number_series
  drop constraint if exists billing_number_series_kind_check;
alter table public.billing_number_series
  add constraint billing_number_series_kind_check
  check (kind in ('invoice','credit_note','debit_note','payment','purchase_order','application'));

create or replace function public.billing_next_number(p_kind text, p_fy text default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_fy     text := coalesce(p_fy, public.billing_fy());
  v_prefix text;
  v_row    public.billing_number_series;
  v_code   text;
begin
  v_code := case p_kind
              when 'invoice' then (select invoice_prefix from public.billing_settings where id)
              when 'credit_note' then 'CN'
              when 'debit_note' then 'DN'
              when 'payment' then 'PAY'
              when 'purchase_order' then 'PO'
              when 'application' then 'APP'
              else upper(p_kind)
            end;
  v_prefix := coalesce(v_code, upper(p_kind)) || '/' || v_fy || '/';

  select * into v_row from public.billing_number_series
   where kind = p_kind and fiscal_year = v_fy
   for update;

  if not found then
    insert into public.billing_number_series (kind, fiscal_year, prefix, next_number)
      values (p_kind, v_fy, v_prefix, 1)
      on conflict (kind, fiscal_year) do update set prefix = excluded.prefix
      returning * into v_row;
    select * into v_row from public.billing_number_series
     where kind = p_kind and fiscal_year = v_fy for update;
  end if;

  update public.billing_number_series
     set next_number = v_row.next_number + 1
   where id = v_row.id;

  return v_row.prefix || lpad(v_row.next_number::text, v_row.padding, '0');
end $$;

-- -----------------------------------------------------------------------------
-- 2. The application — a school before it is a tenant.
-- -----------------------------------------------------------------------------
-- Deliberately NOT a row in `schools`. A school that has applied is not a
-- school that exists: it has no code reserved, no RLS identity, no admin login,
-- and it may be rejected and never exist at all. Putting it in `schools` with a
-- flag would mean every tenant-scoped query in the product had to learn to skip
-- it, which is exactly the kind of invariant that holds for a month.
create table if not exists public.school_applications (
  id                uuid primary key default gen_random_uuid(),
  reference         text unique,                  -- 'APP/2026-27/00001'
  status            text not null default 'draft'
                      check (status in ('draft','submitted','approved','rejected','provisioned','withdrawn')),

  -- The school itself.
  school_name       text not null,
  proposed_code     text,                         -- becomes `schools.code`
  board             text,
  boards            text[] not null default '{}',
  subdomain         text,
  address_line1     text,
  address_line2     text,
  city              text,
  state             text,
  state_code        text,                         -- GST place of supply, '29'
  postal_code       text,
  country           char(2) not null default 'IN',

  -- Who to talk to.
  principal_name    text,
  contact_name      text,
  contact_designation text,
  contact_email     text,
  contact_phone     text,
  website           text,

  -- Who pays, and under what name the invoice is raised.
  legal_name        text,
  gstin             text,
  pan               text,
  billing_email     text,

  -- How big it is, which is what the commercials are sized against.
  expected_students integer,
  expected_staff    integer,
  academic_year     text,
  plan_id           uuid references public.subscription_plans(id) on delete set null,

  notes             text,

  -- The decision, with a name on it.
  submitted_by      uuid references public.profiles(id) on delete set null,
  submitted_at      timestamptz,
  reviewed_by       uuid references public.profiles(id) on delete set null,
  reviewed_at       timestamptz,
  review_note       text,

  -- Filled in only when the gate has been passed and the tenant exists.
  school_id         uuid references public.schools(id) on delete set null,
  provisioned_at    timestamptz,

  created_by        uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- A proposed code may repeat across rejected or withdrawn applications — those
-- are dead paper. Among the live ones it must be unique, or two applications
-- race for the same `schools.code` and the loser fails at provisioning time
-- with a 23505 that names a constraint the operator has never heard of.
create unique index if not exists idx_school_applications_code_live
  on public.school_applications(upper(proposed_code))
  where proposed_code is not null and status in ('draft','submitted','approved','provisioned');

create index if not exists idx_school_applications_status
  on public.school_applications(status, created_at desc);
create index if not exists idx_school_applications_school
  on public.school_applications(school_id);

drop trigger if exists trg_school_applications_touch on public.school_applications;
create trigger trg_school_applications_touch before update on public.school_applications
  for each row execute function public.touch_updated_at();

create table if not exists public.school_application_documents (
  id             uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.school_applications(id) on delete cascade,
  kind           text not null default 'other'
                   check (kind in ('registration_certificate','affiliation','pan','gst',
                                   'address_proof','trust_deed','agreement','other')),
  label          text not null,
  storage_path   text not null,
  mime_type      text,
  size_bytes     bigint,
  uploaded_by    uuid references public.profiles(id) on delete set null,
  uploaded_at    timestamptz not null default now()
);
create index if not exists idx_school_application_docs
  on public.school_application_documents(application_id, uploaded_at desc);

-- -----------------------------------------------------------------------------
-- 3. The purchase order — the commercials, signed.
-- -----------------------------------------------------------------------------
-- One PO per engagement. It is the ONLY place the money is agreed: the rate per
-- student, the floor below which the roll does not reduce the bill, the cycle,
-- and the date the first invoice is cut. 0582's generator read those off the
-- plan; from here they are read off this row, so a renegotiated rate is a new
-- PO and not an edit to a catalogue everybody else shares.
create table if not exists public.platform_purchase_orders (
  id                uuid primary key default gen_random_uuid(),
  po_number         text unique,                  -- 'PO/2026-27/00001', set on approval
  application_id    uuid not null references public.school_applications(id) on delete restrict,
  school_id         uuid references public.schools(id) on delete set null,
  plan_id           uuid references public.subscription_plans(id) on delete set null,

  status            text not null default 'draft'
                      check (status in ('draft','submitted','approved','rejected','closed','cancelled')),

  -- The commercials.
  billing_model     text not null default 'per_student'
                      check (billing_model in ('per_student')),
  currency          char(3) not null default 'INR',
  rate_per_student  numeric(12, 2) not null default 0 check (rate_per_student >= 0),
  minimum_students  integer not null default 0 check (minimum_students >= 0),
  billing_cycle     text not null default 'monthly'
                      check (billing_cycle in ('monthly','half_yearly','yearly')),

  -- When the money starts, and for how long.
  first_invoice_on  date not null,
  contract_start    date,
  contract_end      date,
  payment_terms_days smallint not null default 15,

  -- What it is expected to be worth over the term. Indicative only: the real
  -- figure is whatever the roll turns out to be, invoice by invoice.
  estimated_students integer,
  estimated_value   numeric(14, 2),

  terms             text,
  notes             text,

  submitted_by      uuid references public.profiles(id) on delete set null,
  submitted_at      timestamptz,
  approved_by       uuid references public.profiles(id) on delete set null,
  approved_at       timestamptz,
  rejected_at       timestamptz,
  rejection_reason  text,
  closed_at         timestamptz,
  closure_reason    text,

  created_by        uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),

  constraint platform_po_dates_sane
    check (contract_end is null or contract_start is null or contract_end >= contract_start)
);

-- `create table if not exists` above is a no-op on a database that already has
-- the table, so a column added to this file after it first ran would never
-- arrive. Stated separately for exactly that reason.
alter table public.platform_purchase_orders
  add column if not exists closure_reason text;

-- ONE purchase order, ONE school code, for ever.
--
-- Not merely "one APPROVED order per school", which is the weaker rule this
-- replaces. A school code is tagged to the order it was created under and is
-- never re-tagged: closing an order deactivates its code, and continuing with
-- that customer means a new order carrying a NEW code. So the relationship is
-- one-to-one over the whole life of both records, and the index says so.
--
-- The alternative — letting a second order adopt a school whose first order was
-- closed — reads as a renewal and bills like one, but it quietly resurrects a
-- tenant that was deactivated on purpose, with whatever data and logins it had
-- when the lights went out.
drop index if exists public.idx_platform_po_one_approved_per_school;
create unique index if not exists idx_platform_po_school_once
  on public.platform_purchase_orders(school_id)
  where school_id is not null;

create index if not exists idx_platform_po_application
  on public.platform_purchase_orders(application_id, created_at desc);
create index if not exists idx_platform_po_status
  on public.platform_purchase_orders(status, created_at desc);

drop trigger if exists trg_platform_po_touch on public.platform_purchase_orders;
create trigger trg_platform_po_touch before update on public.platform_purchase_orders
  for each row execute function public.touch_updated_at();

-- A PO may only be raised against an application that has been approved.
-- Enforced here rather than in the server action alone, because this is the
-- rule the whole migration exists to hold.
create or replace function public.platform_po_requires_approved_application()
returns trigger language plpgsql as $$
declare v_status text;
begin
  select status into v_status from public.school_applications where id = new.application_id;
  if v_status is null then
    raise exception 'EO_PO_NO_APPLICATION: that application no longer exists';
  end if;
  if v_status not in ('approved','provisioned') then
    raise exception 'EO_PO_APPLICATION_NOT_APPROVED: the school application must be approved before a purchase order can be raised';
  end if;
  return new;
end $$;
drop trigger if exists trg_platform_po_application_approved on public.platform_purchase_orders;
create trigger trg_platform_po_application_approved
  before insert on public.platform_purchase_orders
  for each row execute function public.platform_po_requires_approved_application();

-- Once approved, the commercials are frozen. A change of rate is a new PO —
-- otherwise an invoice already approved cannot be reconciled against the order
-- it was raised under.
create or replace function public.platform_po_terms_frozen()
returns trigger language plpgsql as $$
begin
  if old.status = 'approved' and new.status = 'approved' then
    if new.rate_per_student is distinct from old.rate_per_student
       or new.minimum_students is distinct from old.minimum_students
       or new.billing_cycle    is distinct from old.billing_cycle
       or new.first_invoice_on is distinct from old.first_invoice_on
       or new.billing_model    is distinct from old.billing_model
       or new.currency         is distinct from old.currency
       or new.po_number        is distinct from old.po_number then
      raise exception 'EO_PO_FROZEN: an approved purchase order cannot be re-priced — close it and raise a new one';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_platform_po_frozen on public.platform_purchase_orders;
create trigger trg_platform_po_frozen before update on public.platform_purchase_orders
  for each row execute function public.platform_po_terms_frozen();

create table if not exists public.platform_purchase_order_documents (
  id             uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null references public.platform_purchase_orders(id) on delete cascade,
  kind           text not null default 'other'
                   check (kind in ('signed_po','agreement','quotation','work_order',
                                   'tax_document','correspondence','other')),
  label          text not null,
  storage_path   text not null,
  mime_type      text,
  size_bytes     bigint,
  uploaded_by    uuid references public.profiles(id) on delete set null,
  uploaded_at    timestamptz not null default now()
);
create index if not exists idx_platform_po_docs
  on public.platform_purchase_order_documents(purchase_order_id, uploaded_at desc);

-- -----------------------------------------------------------------------------
-- 4. An invoice gains a parent order, a headcount, and an approval step.
-- -----------------------------------------------------------------------------
-- 0582's invoice was issued the moment it was generated (`auto_issue`). That is
-- right for a flat plan price, which nobody needs to check. It is wrong for a
-- headcount bill: the number of students is a fact about the day the generator
-- ran, and somebody has to agree it is the right fact before the school is
-- asked for money. So generation now lands in `pending_approval`, which is a
-- pre-issue state: no number, no issue date, and invisible to the tenant.
alter table public.billing_invoices
  add column if not exists purchase_order_id uuid references public.platform_purchase_orders(id) on delete set null,
  add column if not exists student_count     integer,
  add column if not exists billable_students integer,
  add column if not exists rate_per_student  numeric(12, 2),
  add column if not exists counted_on        date,
  add column if not exists submitted_at      timestamptz,
  add column if not exists approved_by       uuid references public.profiles(id) on delete set null,
  add column if not exists approved_at       timestamptz,
  add column if not exists rejected_at       timestamptz,
  add column if not exists rejection_reason  text;

create index if not exists idx_billing_invoices_po
  on public.billing_invoices(purchase_order_id, period_start);
create index if not exists idx_billing_invoices_pending
  on public.billing_invoices(created_at desc) where status = 'pending_approval';

alter table public.billing_invoices
  drop constraint if exists billing_invoices_status_check;
alter table public.billing_invoices
  add constraint billing_invoices_status_check
  check (status in ('draft','pending_approval','rejected','open','partially_paid',
                    'paid','overdue','void','written_off'));

alter table public.billing_invoices
  drop constraint if exists billing_invoices_kind_check;
alter table public.billing_invoices
  add constraint billing_invoices_kind_check
  check (kind in ('subscription','proration','addon','setup','overage','manual','adjustment'));

-- One invoice per order per service period. Rejected and void rows are dead
-- paper, so a corrected run can re-cut the same period.
create unique index if not exists idx_billing_invoices_po_period
  on public.billing_invoices(purchase_order_id, period_start)
  where purchase_order_id is not null and status not in ('void','rejected');

-- 0582's own idempotency index predates `rejected`; without this a rejected
-- invoice would block its own replacement for ever.
drop index if exists public.idx_billing_invoices_period;
create unique index if not exists idx_billing_invoices_period
  on public.billing_invoices(school_id, period_start)
  where kind = 'subscription' and status not in ('void','rejected');

-- Immutability starts at ISSUE, not at "not draft". `pending_approval` and
-- `rejected` are both pre-issue: the money on them has never been shown to the
-- school, so correcting it is a correction and not a forgery.
create or replace function public.billing_invoice_immutable()
returns trigger language plpgsql as $$
begin
  if old.status not in ('draft','pending_approval','rejected') then
    if new.subtotal is distinct from old.subtotal
       or new.tax_total is distinct from old.tax_total
       or new.total    is distinct from old.total
       or new.number   is distinct from old.number
       or new.currency is distinct from old.currency
       or new.period_start is distinct from old.period_start
       or new.period_end   is distinct from old.period_end then
      raise exception 'EO_INVOICE_IMMUTABLE: an issued invoice cannot be edited — issue a credit note instead';
    end if;
  end if;
  return new;
end $$;

-- Payments cannot land on an invoice nobody has approved yet.
create or replace function public.billing_recalc_invoice(p_invoice uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_inv   public.billing_invoices;
  v_paid  numeric(14,2);
begin
  select * into v_inv from public.billing_invoices where id = p_invoice;
  if not found or v_inv.status in ('draft','pending_approval','rejected','void','written_off') then
    return;
  end if;

  select coalesce(sum(amount), 0) into v_paid
    from public.billing_payments
   where invoice_id = p_invoice and status = 'succeeded';

  update public.billing_invoices
     set amount_paid = v_paid,
         status = case
                    when v_paid >= v_inv.total and v_inv.total > 0 then 'paid'
                    when v_paid > 0 then 'partially_paid'
                    when v_inv.due_date is not null and v_inv.due_date < current_date then 'overdue'
                    else 'open'
                  end,
         paid_at = case when v_paid >= v_inv.total and v_inv.total > 0
                        then coalesce(v_inv.paid_at, now()) else null end
   where id = p_invoice;
end $$;

-- -----------------------------------------------------------------------------
-- 5. The generator — real students, counted on the day.
-- -----------------------------------------------------------------------------
-- For every approved purchase order attached to a live school, step from
-- `first_invoice_on` by the order's cycle and raise an invoice for each service
-- period that has started and is not already billed.
--
-- The headcount is `students.status = 'active'` for that school, read at the
-- moment of generation and STAMPED on the invoice (`student_count`,
-- `counted_on`). It is never recomputed: a school that enrols forty children
-- the week after an invoice was approved does not retrospectively owe more, and
-- an operator asked "why is this ₹29,640" can answer from the invoice itself.
--
-- The floor is the order's `minimum_students`. Billable is
-- `greatest(active, minimum)`, so the roll can grow the bill but not shrink it
-- below what was agreed.
--
-- Idempotent, like 0582's: re-running it on the same day creates nothing.
create or replace function public.generate_po_invoices(
  p_as_of date default current_date,
  p_school uuid default null,
  p_purchase_order uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_set      public.billing_settings;
  v_po       record;
  v_acct     public.billing_accounts;
  v_step     int;
  v_pstart   date;
  v_pend     date;
  v_active   int;
  v_billable int;
  v_amount   numeric(14,2);
  v_tax      numeric(14,2);
  v_total    numeric(14,2);
  v_intra    boolean;
  v_taxkind  text;
  v_comps    jsonb;
  v_inv_id   uuid;
  v_created  int := 0;
  v_guard    int;
  v_label    text;
begin
  select * into v_set from public.billing_settings where id;

  for v_po in
    select po.*, s.name as school_name, s.email as school_email,
           pl.name as plan_name,
           app.legal_name, app.gstin, app.state_code as app_state_code,
           app.billing_email, app.address_line1, app.address_line2,
           app.city, app.postal_code
      from public.platform_purchase_orders po
      join public.schools s on s.id = po.school_id
      left join public.subscription_plans pl on pl.id = po.plan_id
      left join public.school_applications app on app.id = po.application_id
     where po.status = 'approved'
       and po.school_id is not null
       and po.rate_per_student > 0
       and (p_school is null or po.school_id = p_school)
       and (p_purchase_order is null or po.id = p_purchase_order)
  loop
    v_step := case v_po.billing_cycle
                when 'monthly' then 1 when 'half_yearly' then 6 else 12 end;

    -- The payer identity. Provisioned from the APPLICATION rather than from the
    -- school row: the legal name on an invoice is the trust that signed, which
    -- is routinely not the name on the school gate.
    select * into v_acct from public.billing_accounts where school_id = v_po.school_id;
    if not found then
      insert into public.billing_accounts (
          school_id, legal_name, gstin, state_code, billing_email,
          address_line1, address_line2, city, postal_code,
          currency, payment_terms_days)
        values (
          v_po.school_id,
          coalesce(nullif(v_po.legal_name, ''), v_po.school_name),
          nullif(v_po.gstin, ''), nullif(v_po.app_state_code, ''),
          coalesce(nullif(v_po.billing_email, ''), v_po.school_email),
          v_po.address_line1, v_po.address_line2, v_po.city, v_po.postal_code,
          v_po.currency, v_po.payment_terms_days)
        returning * into v_acct;
    end if;

    v_guard  := 0;
    v_pstart := v_po.first_invoice_on;

    while v_pstart is not null and v_pstart <= p_as_of and v_guard < 240 loop
      v_guard := v_guard + 1;
      v_pend  := (v_pstart + (v_step || ' months')::interval - interval '1 day')::date;

      -- The term ends the billing, not the calendar.
      exit when v_po.contract_end is not null and v_pstart > v_po.contract_end;
      if v_po.contract_end is not null and v_pend > v_po.contract_end then
        v_pend := v_po.contract_end;
      end if;

      if not exists (
        select 1 from public.billing_invoices
         where purchase_order_id = v_po.id
           and period_start = v_pstart
           and status not in ('void','rejected')
      ) then
        select count(*) into v_active
          from public.students
         where school_id = v_po.school_id and status = 'active';

        v_billable := greatest(coalesce(v_active, 0), coalesce(v_po.minimum_students, 0));

        if v_billable > 0 then
          v_amount := round(v_billable * v_po.rate_per_student, 2);

          v_intra := v_set.gst_enabled
                     and v_acct.state_code is not null
                     and v_set.home_state_code is not null
                     and v_acct.state_code = v_set.home_state_code;
          if not v_set.gst_enabled or v_acct.is_tax_exempt then
            v_tax := 0; v_taxkind := 'none'; v_comps := '[]'::jsonb;
          elsif v_intra then
            v_tax := round(v_amount * v_set.gst_rate / 100, 2);
            v_taxkind := 'gst_intra';
            v_comps := jsonb_build_array(
              jsonb_build_object('name','CGST','rate', v_set.gst_rate/2, 'amount', round(v_tax/2,2)),
              jsonb_build_object('name','SGST','rate', v_set.gst_rate/2, 'amount', v_tax - round(v_tax/2,2)));
          else
            v_tax := round(v_amount * v_set.gst_rate / 100, 2);
            v_taxkind := 'gst_inter';
            v_comps := jsonb_build_array(
              jsonb_build_object('name','IGST','rate', v_set.gst_rate, 'amount', v_tax));
          end if;
          v_total := v_amount + v_tax;

          -- No number and no issue date: both are minted at approval, so the
          -- gapless series never carries a document that was never sent.
          insert into public.billing_invoices (
            billing_account_id, school_id, purchase_order_id, kind, status,
            currency, cycle, subtotal, tax_total, total,
            place_of_supply, tax_kind, period_start, period_end,
            student_count, billable_students, rate_per_student, counted_on,
            submitted_at)
          values (
            v_acct.id, v_po.school_id, v_po.id, 'subscription', 'pending_approval',
            v_po.currency, v_po.billing_cycle, v_amount, v_tax, v_total,
            v_acct.state_code, v_taxkind, v_pstart, v_pend,
            v_active, v_billable, v_po.rate_per_student, p_as_of,
            now())
          returning id into v_inv_id;

          v_label := coalesce(nullif(v_po.plan_name, ''), 'School ERP subscription')
                     || ' — ' || replace(v_po.billing_cycle, '_', '-');

          insert into public.billing_invoice_lines (
            invoice_id, line_no, description, detail, hsn_sac,
            quantity, unit_price, amount, tax_components, tax_amount)
          values (
            v_inv_id, 1, v_label,
            v_billable || ' students × ' || to_char(v_po.rate_per_student, 'FM999999990.00')
              || case when v_billable > coalesce(v_active, 0)
                      then ' (minimum; ' || coalesce(v_active, 0) || ' active)'
                      else ' (active roll on ' || to_char(p_as_of, 'DD Mon YYYY') || ')' end
              || ' · ' || to_char(v_pstart, 'DD Mon YYYY') || ' – ' || to_char(v_pend, 'DD Mon YYYY'),
            v_set.hsn_sac, v_billable, v_po.rate_per_student, v_amount, v_comps, v_tax);

          v_created := v_created + 1;
        end if;
      end if;

      v_pstart := (v_po.first_invoice_on + ((v_guard * v_step) || ' months')::interval)::date;
    end loop;
  end loop;

  return v_created;
end $$;

-- -----------------------------------------------------------------------------
-- 6. The decisions, as functions.
-- -----------------------------------------------------------------------------
-- Each one mints a document number, so each one has to serialise. Writing them
-- as RPCs rather than as updates in a server action keeps the number and the
-- status change in a single transaction: a crash between them would otherwise
-- burn a number on a document that never left draft.

-- Submit an application for approval, having first checked it is complete.
-- "Required all details" is enforced HERE, not only in the form, because the
-- form is one of several ways a row can arrive.
create or replace function public.submit_school_application(
  p_application uuid, p_actor uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_app     public.school_applications;
  v_missing text[] := '{}';
  v_docs    int;
  v_ref     text;
begin
  select * into v_app from public.school_applications where id = p_application for update;
  if not found then
    raise exception 'EO_APP_MISSING: that application no longer exists';
  end if;
  if v_app.status not in ('draft','rejected') then
    raise exception 'EO_APP_NOT_DRAFT: this application has already been submitted';
  end if;

  if coalesce(trim(v_app.school_name), '')   = '' then v_missing := v_missing || 'school name'::text; end if;
  if coalesce(trim(v_app.proposed_code), '') = '' then v_missing := v_missing || 'school code'::text; end if;
  if coalesce(trim(v_app.address_line1), '') = '' then v_missing := v_missing || 'address'::text; end if;
  if coalesce(trim(v_app.city), '')          = '' then v_missing := v_missing || 'city'::text; end if;
  if coalesce(trim(v_app.state), '')         = '' then v_missing := v_missing || 'state'::text; end if;
  if coalesce(trim(v_app.state_code), '')    = '' then v_missing := v_missing || 'GST state code'::text; end if;
  if coalesce(trim(v_app.contact_name), '')  = '' then v_missing := v_missing || 'contact name'::text; end if;
  if coalesce(trim(v_app.contact_email), '') = '' then v_missing := v_missing || 'contact email'::text; end if;
  if coalesce(trim(v_app.contact_phone), '') = '' then v_missing := v_missing || 'contact phone'::text; end if;
  if coalesce(trim(v_app.legal_name), '')    = '' then v_missing := v_missing || 'billing legal name'::text; end if;
  if coalesce(trim(v_app.billing_email), '') = '' then v_missing := v_missing || 'billing email'::text; end if;
  if coalesce(v_app.expected_students, 0)   <= 0  then v_missing := v_missing || 'expected students'::text; end if;

  select count(*) into v_docs
    from public.school_application_documents where application_id = p_application;
  if v_docs = 0 then
    v_missing := v_missing || 'at least one supporting document'::text;
  end if;

  if array_length(v_missing, 1) > 0 then
    raise exception 'EO_APP_INCOMPLETE: this application is missing %',
      array_to_string(v_missing, ', ');
  end if;

  v_ref := coalesce(v_app.reference, public.billing_next_number('application'));

  update public.school_applications
     set status = 'submitted',
         reference = v_ref,
         submitted_by = coalesce(p_actor, submitted_by),
         submitted_at = now(),
         reviewed_by = null, reviewed_at = null, review_note = null
   where id = p_application;

  return v_ref;
end $$;

-- Approve or reject an application. Approval is what unlocks raising a PO.
create or replace function public.review_school_application(
  p_application uuid, p_approve boolean,
  p_note text default null, p_actor uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_app public.school_applications;
begin
  select * into v_app from public.school_applications where id = p_application for update;
  if not found then
    raise exception 'EO_APP_MISSING: that application no longer exists';
  end if;
  if v_app.status <> 'submitted' then
    raise exception 'EO_APP_NOT_SUBMITTED: only a submitted application can be reviewed';
  end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception 'EO_APP_REASON_REQUIRED: say why it is being rejected — the applicant is told this sentence';
  end if;

  update public.school_applications
     set status = case when p_approve then 'approved' else 'rejected' end,
         reviewed_by = p_actor, reviewed_at = now(), review_note = nullif(trim(p_note), '')
   where id = p_application;
end $$;

-- Approve a purchase order. This is the gate: from here the tenant may be
-- created and the generator will start cutting invoices on `first_invoice_on`.
create or replace function public.review_purchase_order(
  p_po uuid, p_approve boolean,
  p_note text default null, p_actor uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_po     public.platform_purchase_orders;
  v_number text;
begin
  select * into v_po from public.platform_purchase_orders where id = p_po for update;
  if not found then
    raise exception 'EO_PO_MISSING: that purchase order no longer exists';
  end if;
  if v_po.status <> 'submitted' then
    raise exception 'EO_PO_NOT_SUBMITTED: only a submitted purchase order can be reviewed';
  end if;

  if not p_approve then
    if coalesce(trim(p_note), '') = '' then
      raise exception 'EO_PO_REASON_REQUIRED: say why it is being rejected';
    end if;
    update public.platform_purchase_orders
       set status = 'rejected', rejected_at = now(), rejection_reason = trim(p_note)
     where id = p_po;
    return null;
  end if;

  if v_po.rate_per_student <= 0 then
    raise exception 'EO_PO_NO_RATE: set a rate per student before approving';
  end if;

  v_number := coalesce(v_po.po_number,
                       public.billing_next_number('purchase_order', public.billing_fy(current_date)));

  update public.platform_purchase_orders
     set status = 'approved', po_number = v_number,
         approved_by = p_actor, approved_at = now(),
         rejected_at = null, rejection_reason = null,
         notes = case when coalesce(trim(p_note), '') = '' then notes
                      else coalesce(notes || E'\n', '') || trim(p_note) end
   where id = p_po;

  return v_number;
end $$;

-- The gate itself, asked as a question. Returns the approved order a tenant may
-- be created under, or raises the sentence explaining why it may not be.
create or replace function public.assert_application_provisionable(p_application uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_app public.school_applications;
  v_po  public.platform_purchase_orders;
begin
  select * into v_app from public.school_applications where id = p_application;
  if not found then
    raise exception 'EO_APP_MISSING: that application no longer exists';
  end if;
  if v_app.status not in ('approved','provisioned') then
    raise exception 'EO_APP_NOT_APPROVED: the school application has not been approved yet';
  end if;

  -- An APPROVED order that has not yet been tagged to a code. `provisioned` is
  -- an allowed application status on purpose: after an order is closed, the
  -- same application may carry a fresh order, and that order gets a fresh code.
  select * into v_po from public.platform_purchase_orders
   where application_id = p_application and status = 'approved' and school_id is null
   order by approved_at desc limit 1;

  if not found then
    if exists (select 1 from public.platform_purchase_orders
                where application_id = p_application and status = 'approved'
                  and school_id is not null) then
      raise exception 'EO_PO_ALREADY_TAGGED: this purchase order already has a school code — close it and raise a new order to tag a new code';
    end if;
    raise exception 'EO_PO_NOT_APPROVED: a purchase order must be approved before the school code can be created';
  end if;

  return v_po.id;
end $$;

-- Tie the newly created tenant back to the paperwork it came from.
drop function if exists public.complete_application_provisioning(uuid, uuid);
create or replace function public.complete_application_provisioning(
  p_application uuid, p_school uuid, p_purchase_order uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_po uuid;
begin
  if exists (select 1 from public.platform_purchase_orders where school_id = p_school) then
    raise exception 'EO_CODE_ALREADY_TAGGED: that school code is already tagged to a purchase order';
  end if;

  -- Exactly one order is tagged, not "every untagged order on the application".
  -- A customer on their second contract has two, and the blanket update would
  -- have tagged the closed one as well — which the one-to-one index would then
  -- refuse, failing provisioning for a reason nobody could read.
  v_po := coalesce(p_purchase_order, public.assert_application_provisionable(p_application));

  update public.platform_purchase_orders
     set school_id = p_school
   where id = v_po and school_id is null;

  update public.school_applications
     set status = 'provisioned', school_id = p_school, provisioned_at = now()
   where id = p_application;
end $$;

-- Close or cancel a purchase order — and with it, the school code it carries.
--
-- An order is the authority to bill. Withdrawing that authority has to withdraw
-- the service too, or the school keeps a working login that nobody is invoicing
-- for: `schools.is_active` goes false and the subscription is cancelled, the
-- same two flags the dunning `suspended` stage moves together.
--
-- Three things deliberately do NOT happen here:
--   * Issued invoices are untouched. Money already billed is still owed, and a
--     closed contract is not a credit note.
--   * The school's data is not deleted. Closure is reversible as a commercial
--     decision; it is just not reversible on THIS order (see below).
--   * The order cannot be re-opened. Continuing with the customer means a new
--     order, which will be tagged to a new code — the one-to-one index above
--     makes that the only move available, rather than a convention.
--
-- Invoices still waiting for approval under the order ARE withdrawn: they were
-- generated against an authority that no longer exists, and leaving them in the
-- approval queue invites somebody to approve one next week.
create or replace function public.close_purchase_order(
  p_po uuid, p_cancel boolean default false,
  p_reason text default null, p_actor uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_po     public.platform_purchase_orders;
  v_status text;
begin
  select * into v_po from public.platform_purchase_orders where id = p_po for update;
  if not found then
    raise exception 'EO_PO_MISSING: that purchase order no longer exists';
  end if;
  if v_po.status in ('closed','cancelled') then
    raise exception 'EO_PO_ALREADY_CLOSED: this purchase order is already closed';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'EO_PO_CLOSE_REASON_REQUIRED: say why the order is being closed — it is the record of why the school was switched off';
  end if;

  v_status := case when p_cancel then 'cancelled' else 'closed' end;

  update public.platform_purchase_orders
     set status = v_status, closed_at = now(), closure_reason = trim(p_reason)
   where id = p_po;

  -- Withdraw the invoices raised under an authority that has gone.
  update public.billing_invoices
     set status = 'rejected', rejected_at = now(),
         rejection_reason = 'Purchase order ' || coalesce(v_po.po_number, 'draft')
                            || ' was ' || v_status || ': ' || trim(p_reason)
   where purchase_order_id = p_po and status = 'pending_approval';

  -- And the code it was tagged to.
  if v_po.school_id is not null then
    update public.schools set is_active = false where id = v_po.school_id;
    update public.school_subscriptions
       set status = 'cancelled', cancelled_on = current_date
     where school_id = v_po.school_id;
  end if;
end $$;

-- Approve a generated invoice: mint its number, issue it, start its clock.
-- Until this runs the school cannot see the document at all.
create or replace function public.review_platform_invoice(
  p_invoice uuid, p_approve boolean,
  p_reason text default null, p_actor uuid default null)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_inv    public.billing_invoices;
  v_terms  smallint;
  v_number text;
begin
  select * into v_inv from public.billing_invoices where id = p_invoice for update;
  if not found then
    raise exception 'EO_INVOICE_MISSING: that invoice no longer exists';
  end if;
  if v_inv.status <> 'pending_approval' then
    raise exception 'EO_INVOICE_NOT_PENDING: only an invoice awaiting approval can be reviewed';
  end if;

  if not p_approve then
    if coalesce(trim(p_reason), '') = '' then
      raise exception 'EO_INVOICE_REASON_REQUIRED: say why it is being rejected — the next run reads it';
    end if;
    update public.billing_invoices
       set status = 'rejected', rejected_at = now(), rejection_reason = trim(p_reason)
     where id = p_invoice;
    return null;
  end if;

  select coalesce(a.payment_terms_days, s.payment_terms_days, 15)
    into v_terms
    from public.billing_accounts a
    cross join public.billing_settings s
   where a.id = v_inv.billing_account_id and s.id;
  v_terms := coalesce(v_terms, 15);

  -- Numbered in the financial year it is ISSUED in, which is the order the
  -- series is read in. A period that straddles 1 April does not reorder it.
  v_number := coalesce(v_inv.number,
                       public.billing_next_number('invoice', public.billing_fy(current_date)));

  update public.billing_invoices
     set status = 'open', number = v_number, issued_at = now(),
         due_date = (current_date + (v_terms || ' days')::interval)::date,
         approved_by = p_actor, approved_at = now(),
         rejected_at = null, rejection_reason = null
   where id = p_invoice;

  return v_number;
end $$;

-- -----------------------------------------------------------------------------
-- 7. Documents live in their own private bucket.
-- -----------------------------------------------------------------------------
-- Not `admission-docs` or `staff-docs`: those are public buckets scoped to a
-- tenant, and a trust deed or a signed purchase order belongs to the platform,
-- not to the school whose folder it would otherwise sit in. Private, and read
-- only through a signed URL the console mints.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'platform-docs', 'platform-docs', false,
  26214400,  -- 25 MB: a scanned affiliation certificate, not a video
  array[
    'application/pdf',
    'image/png', 'image/jpeg', 'image/webp',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ]
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

do $$
declare op text;
begin
  foreach op in array array['select','insert','update','delete'] loop
    execute format('drop policy if exists %I on storage.objects', 'platform_docs_' || op);
  end loop;

  execute $p$create policy platform_docs_select on storage.objects for select to authenticated
             using (bucket_id = 'platform-docs' and (select public.is_super_admin()))$p$;
  execute $p$create policy platform_docs_insert on storage.objects for insert to authenticated
             with check (bucket_id = 'platform-docs' and (select public.is_super_admin()))$p$;
  execute $p$create policy platform_docs_update on storage.objects for update to authenticated
             using (bucket_id = 'platform-docs' and (select public.is_super_admin()))$p$;
  execute $p$create policy platform_docs_delete on storage.objects for delete to authenticated
             using (bucket_id = 'platform-docs' and (select public.is_super_admin()))$p$;
end $$;

-- -----------------------------------------------------------------------------
-- 8. RLS — the super admin writes; a school reads its own paperwork.
-- -----------------------------------------------------------------------------
-- A school may read the application and the order it exists because of, once
-- those carry its id. Before provisioning there is no tenant to read them, so
-- the rows are platform-only by construction rather than by policy.
do $$
declare t text;
begin
  foreach t in array array[
    'school_applications','school_application_documents',
    'platform_purchase_orders','platform_purchase_order_documents'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_super', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_super_admin())) with check ((select public.is_super_admin()))',
      t || '_super', t);
  end loop;
end $$;

drop policy if exists school_applications_read_own on public.school_applications;
create policy school_applications_read_own on public.school_applications
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

drop policy if exists platform_po_read_own on public.platform_purchase_orders;
create policy platform_po_read_own on public.platform_purchase_orders
  for select to authenticated
  using (school_id = (select public.current_school_id()) or (select public.is_super_admin()));

drop policy if exists platform_po_docs_read_own on public.platform_purchase_order_documents;
create policy platform_po_docs_read_own on public.platform_purchase_order_documents
  for select to authenticated
  using (
    (select public.is_super_admin())
    or exists (
      select 1 from public.platform_purchase_orders po
       where po.id = purchase_order_id
         and po.school_id = (select public.current_school_id())));

-- A pending or rejected invoice has not been agreed, so the tenant must not see
-- it. 0582's read-own policy let a school read every row with its id on it;
-- this replaces it with one that starts at issue.
drop policy if exists billing_invoices_read_own on public.billing_invoices;
create policy billing_invoices_read_own on public.billing_invoices
  for select to authenticated
  using (
    (select public.is_super_admin())
    or (school_id = (select public.current_school_id())
        and status not in ('draft','pending_approval','rejected')));

drop policy if exists billing_invoice_lines_read_own on public.billing_invoice_lines;
create policy billing_invoice_lines_read_own on public.billing_invoice_lines
  for select to authenticated
  using (
    (select public.is_super_admin())
    or exists (
      select 1 from public.billing_invoices i
       where i.id = invoice_id
         and i.school_id = (select public.current_school_id())
         and i.status not in ('draft','pending_approval','rejected')));

-- -----------------------------------------------------------------------------
-- 9. Grants.
-- -----------------------------------------------------------------------------
-- ── `service_role` ONLY, and not `authenticated` ──────────────────────────
-- Every function here is SECURITY DEFINER, so RLS does not apply inside it and
-- whoever may call it may call it with any arguments. 0582 §10 granted its
-- equivalents to `authenticated` as well, which means any signed-in teacher at
-- any school could have invoked `generate_due_invoices(p_school => <anyone>)`.
-- That is the shape `scripts/ci/sharding.mjs` (G32) looks for, and it was right
-- to.
--
-- The guard it suggests — `perform public.assert_tenant(p_school)` — is the
-- WRONG fix for these. They are platform operations, not tenant ones: there is
-- no tenant to assert, and the operation legitimately reaches across every
-- school. The obvious alternative, an `is_super_admin()` check at the top of
-- each body, is worse than wrong — it would break the entire feature. That
-- helper resolves `active_role()` from the caller's JWT, and these are called
-- through `createAdminClient()` (the service key), which carries no user JWT at
-- all. `is_super_admin()` is FALSE on every real call path.
--
-- So the defence is the grant itself. `service_role` covers both callers that
-- exist — the console's server actions through the service key, and pg_cron,
-- which runs as the database owner. `authenticated` is revoked, which closes
-- the hole without putting a check inside a body where it cannot work.
--
-- G32 cannot see a revoke, so it will keep naming the two functions here that
-- take a school id. That is the known false positive the house note on this
-- guard describes: check the grants before believing it.
--
-- If you ever need one of these from a tenant session, do NOT re-add
-- `authenticated` to this list — write a wrapper that takes no school id and
-- derives it from the session.
do $$
declare f text;
begin
  foreach f in array array[
    'public.generate_po_invoices(date, uuid, uuid)',
    'public.submit_school_application(uuid, uuid)',
    'public.review_school_application(uuid, boolean, text, uuid)',
    'public.review_purchase_order(uuid, boolean, text, uuid)',
    'public.assert_application_provisionable(uuid)',
    'public.complete_application_provisioning(uuid, uuid, uuid)',
    'public.close_purchase_order(uuid, boolean, text, uuid)',
    'public.review_platform_invoice(uuid, boolean, text, uuid)'
  ] loop
    execute format('revoke all on function %s from public, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end $$;

-- And 0582's own over-broad grant, closed the same way. `generate_due_invoices`
-- is retired (§10 below unschedules it), but it is still callable, still takes
-- a school id, and was still reachable by every signed-in user in the product.
revoke all on function public.generate_due_invoices(date, uuid) from public, authenticated;
grant execute on function public.generate_due_invoices(date, uuid) to service_role;
revoke all on function public.billing_recalc_invoice(uuid) from public, authenticated;
grant execute on function public.billing_recalc_invoice(uuid) to service_role;

-- The number series, for the same reason and a sharper one. Indian statute
-- wants the invoice series GAPLESS, and this function's whole job is to hand
-- out the next number and advance the counter. Granted to `authenticated`, any
-- signed-in user in any school could call it in a loop and punch permanent
-- holes in the series — numbers issued to nothing, which cannot be reclaimed
-- because the counter never goes backwards. Nothing calls it from a tenant
-- session: the console's two call sites go through the service key, and the
-- calls from inside the other definer functions run as the function's owner,
-- for whom EXECUTE is never re-checked.
revoke all on function public.billing_next_number(text, text) from public, authenticated;
grant execute on function public.billing_next_number(text, text) to service_role;

-- -----------------------------------------------------------------------------
-- 10. The clock moves to the purchase order.
-- -----------------------------------------------------------------------------
-- 0582 scheduled `generate_due_invoices`, which bills the PLAN price off
-- `school_subscriptions`. From here every invoice traces to an approved
-- purchase order, so that job is unscheduled rather than left running beside
-- this one — two generators would bill the same service period twice, and the
-- partial unique index would only catch it for schools that happen to share a
-- period start.
--
-- The function itself is deliberately left in place: it is the only record of
-- how the legacy invoices in the ledger were arrived at.
do $$
begin
  if to_regprocedure('cron.unschedule(text)') is not null then
    begin
      perform cron.unschedule('billing-generate-invoices');
    exception when others then
      raise notice '0588: no legacy billing job to unschedule';
    end;
  end if;

  if to_regprocedure('cron.schedule(text,text,text)') is not null then
    perform cron.schedule(
      'billing-generate-po-invoices',
      '20 2 * * *',
      $job$select public.generate_po_invoices()$job$);
  else
    raise notice '0588: pg_cron absent — automatic invoice generation not scheduled here';
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- 11. Self-verification.
-- -----------------------------------------------------------------------------
-- Read-only on purpose. A probe school here would need `purge_school()` to
-- clear it (see the house note on probe schools), and everything worth checking
-- is structural.
do $$
declare v_missing text[] := '{}';
begin
  if to_regclass('public.school_applications') is null then
    v_missing := v_missing || 'school_applications'::text; end if;
  if to_regclass('public.platform_purchase_orders') is null then
    v_missing := v_missing || 'platform_purchase_orders'::text; end if;
  if to_regprocedure('public.generate_po_invoices(date,uuid,uuid)') is null then
    v_missing := v_missing || 'generate_po_invoices'::text; end if;
  if to_regprocedure('public.review_platform_invoice(uuid,boolean,text,uuid)') is null then
    v_missing := v_missing || 'review_platform_invoice'::text; end if;
  if to_regprocedure('public.close_purchase_order(uuid,boolean,text,uuid)') is null then
    v_missing := v_missing || 'close_purchase_order'::text; end if;
  if to_regprocedure('public.complete_application_provisioning(uuid,uuid)') is not null then
    v_missing := v_missing || 'the superseded two-argument complete_application_provisioning (still present)'::text; end if;
  if not exists (select 1 from storage.buckets where id = 'platform-docs') then
    v_missing := v_missing || 'platform-docs bucket'::text; end if;
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'billing_invoices'
       and column_name = 'purchase_order_id') then
    v_missing := v_missing || 'billing_invoices.purchase_order_id'::text; end if;

  if array_length(v_missing, 1) > 0 then
    raise exception '0588 did not finish: % is missing', array_to_string(v_missing, ', ');
  end if;

  raise notice '0588 ok — applications, purchase orders and per-student invoice approval are in place';
end $$;
