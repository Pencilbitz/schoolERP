-- =============================================================================
-- 0603 — Channel partners, and the monthly share they are owed
-- =============================================================================
-- Schools do not all arrive through the website. Most arrive because somebody
-- walked into one, demonstrated the product and signed it up — an agent, a
-- reseller, a former principal with a district full of contacts. The deal with
-- that person is not a one-off finder's fee: they are paid a share of what the
-- school pays us, every month, for as long as the school keeps paying.
--
-- Nothing in the console could express that. A purchase order knew the rate per
-- student and nothing about who brought the school, so the share was worked out
-- in a spreadsheet once a month, from a list of invoices somebody exported by
-- hand — which is where the money went missing, not in the arithmetic.
--
-- ── The shape ──────────────────────────────────────────────────────────────
--   platform_partners              who they are, and how they are paid by default
--   platform_purchase_orders.*     the deal: THIS school, THIS partner, THIS share
--   platform_partner_commissions   one earning per invoice, frozen when accrued
--   platform_partner_payouts       one payment, covering a month of earnings
--
-- ── Why the terms live on the purchase order ───────────────────────────────
-- Because that is already the one place the money is agreed (0588). The rate
-- per student, the floor, the cycle and the start date are there; the partner's
-- share is the same kind of fact about the same engagement, and splitting it
-- into a second agreement table would let the two disagree about a deal that is
-- a single conversation. A renegotiated share is a new purchase order, exactly
-- as a renegotiated rate already is.
--
-- ── Why an earning is a row per INVOICE ────────────────────────────────────
-- Not a percentage computed at payout time. What the partner is owed depends on
-- what the school was actually billed — a roll that grew, a period that was
-- short, an invoice that was cancelled — and all of that is settled, once, on
-- the invoice. So the earning is accrued against that invoice, stamps the basis
-- it used, and never recomputes. An operator asked "why is this ₹1,440" can
-- answer from the row: 120 students, ₹12 each, 10% share.
--
-- Depends on: 0582 (billing_invoices), 0588 (platform_purchase_orders).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. The partner
-- -----------------------------------------------------------------------------
create table if not exists public.platform_partners (
  id                uuid primary key default gen_random_uuid(),
  code              text not null unique,          -- 'CP0001'
  name              text not null,
  kind              text not null default 'individual'
                      check (kind in ('individual','firm')),
  status            text not null default 'active'
                      check (status in ('active','paused','ended')),

  contact_name      text,
  email             text,
  phone             text,
  address           text,
  city              text,
  state_code        text,

  -- Needed to pay them, and to deduct correctly.
  pan               text,
  gstin             text,
  bank_account_name text,
  bank_account_number text,
  bank_ifsc         text,
  -- TDS under 194H on commission is 5% at the time of writing. Held per partner
  -- because a partner who files a lower-deduction certificate gets their own.
  tds_percent       numeric(5, 2) not null default 0 check (tds_percent >= 0 and tds_percent <= 100),

  -- What a new deal with this partner starts on. The deal still decides; this
  -- only saves retyping it, and is what the purchase-order form pre-fills.
  default_commission_kind  text not null default 'percent'
                      check (default_commission_kind in ('percent','per_student','flat')),
  default_commission_value numeric(12, 2) not null default 0
                      check (default_commission_value >= 0),

  signed_on         date,
  ended_on          date,
  notes             text,

  created_by        uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

create index if not exists idx_platform_partners_status
  on public.platform_partners(status, name);

drop trigger if exists trg_platform_partners_touch on public.platform_partners;
create trigger trg_platform_partners_touch before update on public.platform_partners
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 2. The deal — on the order, where the rest of the money already is
-- -----------------------------------------------------------------------------
alter table public.platform_purchase_orders
  add column if not exists partner_id uuid
    references public.platform_partners(id) on delete restrict,
  add column if not exists commission_kind text
    check (commission_kind in ('percent','per_student','flat')),
  add column if not exists commission_value numeric(12, 2)
    check (commission_value is null or commission_value >= 0),
  -- Null means "as long as the school keeps paying", which is the usual deal.
  -- A number means that many billing periods from the first invoice, after
  -- which the school is ours and the share stops.
  add column if not exists commission_periods smallint
    check (commission_periods is null or commission_periods > 0),
  add column if not exists commission_note text;

create index if not exists idx_platform_po_partner
  on public.platform_purchase_orders(partner_id)
  where partner_id is not null;

-- A share with no basis is an argument waiting to happen.
alter table public.platform_purchase_orders
  drop constraint if exists platform_po_commission_complete;
alter table public.platform_purchase_orders
  add constraint platform_po_commission_complete check (
    partner_id is null
    or (commission_kind is not null and commission_value is not null)
  );

-- -----------------------------------------------------------------------------
-- 3. The payout — one payment, covering a month of earnings
-- -----------------------------------------------------------------------------
create table if not exists public.platform_partner_payouts (
  id              uuid primary key default gen_random_uuid(),
  reference       text unique,                    -- 'CPO/2026-27/00001', set on approval
  partner_id      uuid not null references public.platform_partners(id) on delete restrict,

  -- The month being settled. Always the 1st; `period_end` is its last day.
  period_start    date not null,
  period_end      date not null,

  status          text not null default 'draft'
                    check (status in ('draft','approved','paid','cancelled')),
  currency        char(3) not null default 'INR',
  gross_amount    numeric(14, 2) not null default 0 check (gross_amount >= 0),
  tds_amount      numeric(14, 2) not null default 0 check (tds_amount >= 0),
  net_amount      numeric(14, 2) not null default 0 check (net_amount >= 0),

  approved_by     uuid references public.profiles(id) on delete set null,
  approved_at     timestamptz,
  paid_on         date,
  paid_reference  text,
  paid_method     text check (paid_method in ('bank_transfer','upi','cheque','cash','adjustment')),
  cancelled_at    timestamptz,
  cancel_reason   text,
  note            text,

  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  constraint partner_payout_period_sane check (period_end >= period_start)
);

-- One live payout per partner per month. A cancelled one is dead paper and may
-- be replaced; without this, clicking "generate" twice pays twice.
create unique index if not exists idx_partner_payout_period
  on public.platform_partner_payouts(partner_id, period_start)
  where status <> 'cancelled';

create index if not exists idx_partner_payout_status
  on public.platform_partner_payouts(status, period_start desc);

drop trigger if exists trg_partner_payouts_touch on public.platform_partner_payouts;
create trigger trg_partner_payouts_touch before update on public.platform_partner_payouts
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- 4. The earning — one row per invoice, frozen at accrual
-- -----------------------------------------------------------------------------
create table if not exists public.platform_partner_commissions (
  id                uuid primary key default gen_random_uuid(),
  partner_id        uuid not null references public.platform_partners(id) on delete restrict,
  purchase_order_id uuid references public.platform_purchase_orders(id) on delete set null,
  invoice_id        uuid references public.billing_invoices(id) on delete set null,
  school_id         uuid references public.schools(id) on delete set null,
  payout_id         uuid references public.platform_partner_payouts(id) on delete set null,

  -- The service period of the invoice this came off, NOT the month it was
  -- raised in: an invoice cut late still earns against the month it covers.
  period_start      date not null,
  period_end        date,

  -- The working, stamped. Re-running the accrual never rewrites these.
  basis_kind        text not null check (basis_kind in ('percent','per_student','flat')),
  basis_value       numeric(12, 2) not null default 0,
  students          integer,
  invoice_subtotal  numeric(14, 2) not null default 0,
  invoice_total     numeric(14, 2) not null default 0,

  currency          char(3) not null default 'INR',
  amount            numeric(14, 2) not null default 0 check (amount >= 0),

  status            text not null default 'accrued'
                      check (status in ('accrued','payable','paid','cancelled')),
  -- Why it is not payable, when it is not: usually the school has not paid us.
  hold_reason       text,
  cancelled_at      timestamptz,
  cancel_reason     text,
  note              text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- The accrual's idempotency: one live earning per invoice, for ever.
create unique index if not exists idx_partner_commission_invoice
  on public.platform_partner_commissions(invoice_id)
  where invoice_id is not null and status <> 'cancelled';

create index if not exists idx_partner_commission_partner
  on public.platform_partner_commissions(partner_id, period_start desc);
create index if not exists idx_partner_commission_payout
  on public.platform_partner_commissions(payout_id)
  where payout_id is not null;
create index if not exists idx_partner_commission_unpaid
  on public.platform_partner_commissions(partner_id, status)
  where status in ('accrued','payable');

drop trigger if exists trg_partner_commissions_touch on public.platform_partner_commissions;
create trigger trg_partner_commissions_touch before update on public.platform_partner_commissions
  for each row execute function public.touch_updated_at();

-- A paid earning is settled money. It may not drift afterwards.
create or replace function public.partner_commission_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' and old.status = 'paid' then
    if new.amount is distinct from old.amount
       or new.partner_id is distinct from old.partner_id
       or new.basis_kind is distinct from old.basis_kind
       or new.basis_value is distinct from old.basis_value then
      raise exception
        'EO_COMMISSION_PAID: this commission has been paid — reverse the payout before changing it';
    end if;
  end if;
  return new;
end $$;

drop trigger if exists trg_partner_commission_guard on public.platform_partner_commissions;
create trigger trg_partner_commission_guard before update on public.platform_partner_commissions
  for each row execute function public.partner_commission_guard();

-- -----------------------------------------------------------------------------
-- 5. The accrual — read the invoices, owe the partner
-- -----------------------------------------------------------------------------
-- For every invoice that has actually been issued to a school whose purchase
-- order names a partner, create the earning if it does not exist.
--
-- Deliberately driven by ISSUED invoices rather than by the calendar: until an
-- invoice exists we do not know what the school was billed, and a share of an
-- amount nobody has been asked for is not owed to anybody. A cancelled invoice
-- (void / written off / rejected) earns nothing, and an earning already accrued
-- against one is cancelled here rather than deleted, so the history survives.
--
-- Idempotent. Running it twice in a day creates nothing the first run did not.
create or replace function public.accrue_partner_commissions(
  p_as_of   date default current_date,
  p_partner uuid default null,
  p_school  uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_inv      record;
  v_amount   numeric(14, 2);
  v_base     numeric(14, 2);
  v_students int;
  v_periods  int;
  v_step     int;
  v_created  int := 0;
begin
  -- Earnings whose invoice has since been cancelled stop being owed.
  update public.platform_partner_commissions c
     set status = 'cancelled',
         cancelled_at = now(),
         cancel_reason = coalesce(c.cancel_reason, 'The invoice it came from was cancelled')
    from public.billing_invoices i
   where c.invoice_id = i.id
     and c.status in ('accrued','payable')
     and i.status in ('void','written_off','rejected')
     and (p_partner is null or c.partner_id = p_partner)
     and (p_school  is null or c.school_id  = p_school);

  for v_inv in
    select i.id, i.school_id, i.subtotal, i.total, i.currency,
           i.period_start, i.period_end, i.student_count,
           po.id as po_id, po.partner_id, po.commission_kind, po.commission_value,
           po.commission_periods, po.first_invoice_on, po.billing_cycle
      from public.billing_invoices i
      join public.platform_purchase_orders po on po.id = i.purchase_order_id
      join public.platform_partners pa on pa.id = po.partner_id
     where po.partner_id is not null
       and po.commission_kind is not null
       and coalesce(po.commission_value, 0) > 0
       and pa.status <> 'ended'
       and i.issued_at is not null
       and i.status not in ('draft','pending_approval','rejected','void','written_off')
       and i.period_start is not null
       and i.period_start <= p_as_of
       and (p_partner is null or po.partner_id = p_partner)
       and (p_school  is null or i.school_id   = p_school)
       and not exists (
             select 1 from public.platform_partner_commissions c
              where c.invoice_id = i.id and c.status <> 'cancelled')
  loop
    -- Is this period still inside the agreed window?
    if v_inv.commission_periods is not null then
      v_step := case v_inv.billing_cycle
                  when 'monthly' then 1 when 'half_yearly' then 6 else 12 end;
      -- Whole periods elapsed between the first invoice and this one.
      v_periods := (
        (extract(year  from v_inv.period_start) * 12 + extract(month from v_inv.period_start))
      - (extract(year  from v_inv.first_invoice_on) * 12 + extract(month from v_inv.first_invoice_on))
      )::int / greatest(v_step, 1);
      if v_periods >= v_inv.commission_periods then
        continue;
      end if;
    end if;

    -- Pre-tax, always: GST is the government's, not the partner's.
    v_base     := coalesce(nullif(v_inv.subtotal, 0), v_inv.total, 0);
    v_students := coalesce(v_inv.student_count, 0);

    v_amount := case v_inv.commission_kind
                  when 'percent'     then round(v_base * v_inv.commission_value / 100.0, 2)
                  when 'per_student' then round(v_students * v_inv.commission_value, 2)
                  else round(v_inv.commission_value, 2)
                end;

    if coalesce(v_amount, 0) <= 0 then
      continue;
    end if;

    insert into public.platform_partner_commissions (
        partner_id, purchase_order_id, invoice_id, school_id,
        period_start, period_end,
        basis_kind, basis_value, students,
        invoice_subtotal, invoice_total, currency, amount, status)
      values (
        v_inv.partner_id, v_inv.po_id, v_inv.id, v_inv.school_id,
        v_inv.period_start, v_inv.period_end,
        v_inv.commission_kind, v_inv.commission_value, nullif(v_students, 0),
        coalesce(v_inv.subtotal, 0), coalesce(v_inv.total, 0),
        coalesce(v_inv.currency, 'INR'), v_amount, 'accrued');

    v_created := v_created + 1;
  end loop;

  return v_created;
end $$;

-- -----------------------------------------------------------------------------
-- 6. The payout run — gather a month's earnings into one payment
-- -----------------------------------------------------------------------------
-- Everything accrued for that partner whose service period falls in the month,
-- and which is not already on a live payout. Re-running it tops the SAME draft
-- up rather than raising a second one, so a late invoice does not strand the
-- partner's money in a payout nobody will approve.
create or replace function public.build_partner_payout(
  p_partner uuid,
  p_month   date)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_start   date := date_trunc('month', p_month)::date;
  v_end     date := (date_trunc('month', p_month) + interval '1 month - 1 day')::date;
  v_payout  public.platform_partner_payouts;
  v_tds     numeric(5, 2);
  v_gross   numeric(14, 2);
begin
  select coalesce(tds_percent, 0) into v_tds
    from public.platform_partners where id = p_partner;
  if not found then
    raise exception 'EO_PARTNER_MISSING: no such partner';
  end if;

  select * into v_payout
    from public.platform_partner_payouts
   where partner_id = p_partner and period_start = v_start and status <> 'cancelled';

  if found and v_payout.status <> 'draft' then
    raise exception
      'EO_PAYOUT_CLOSED: this month has already been approved for this partner';
  end if;

  if not found then
    insert into public.platform_partner_payouts (partner_id, period_start, period_end)
      values (p_partner, v_start, v_end)
      returning * into v_payout;
  end if;

  update public.platform_partner_commissions
     set payout_id = v_payout.id,
         status = case when status = 'accrued' then 'payable' else status end
   where partner_id = p_partner
     and status in ('accrued','payable')
     and payout_id is null
     and period_start between v_start and v_end;

  select coalesce(sum(amount), 0) into v_gross
    from public.platform_partner_commissions
   where payout_id = v_payout.id and status <> 'cancelled';

  update public.platform_partner_payouts
     set gross_amount = v_gross,
         tds_amount   = round(v_gross * v_tds / 100.0, 2),
         net_amount   = v_gross - round(v_gross * v_tds / 100.0, 2)
   where id = v_payout.id;

  return v_payout.id;
end $$;

-- Paying a payout pays everything on it. One statement, so a half-paid month
-- cannot exist.
create or replace function public.mark_partner_payout_paid(
  p_payout    uuid,
  p_paid_on   date,
  p_method    text,
  p_reference text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v_status text;
begin
  select status into v_status from public.platform_partner_payouts where id = p_payout;
  if not found then
    raise exception 'EO_PAYOUT_MISSING: no such payout';
  end if;
  if v_status = 'paid' then
    raise exception 'EO_PAYOUT_PAID: this payout is already marked paid';
  end if;
  if v_status <> 'approved' then
    raise exception 'EO_PAYOUT_UNAPPROVED: approve the payout before recording payment';
  end if;

  update public.platform_partner_payouts
     set status = 'paid', paid_on = p_paid_on,
         paid_method = p_method, paid_reference = p_reference
   where id = p_payout;

  update public.platform_partner_commissions
     set status = 'paid'
   where payout_id = p_payout and status <> 'cancelled';
end $$;

-- -----------------------------------------------------------------------------
-- 7. Numbering — one gapless series per financial year, like every other
-- -----------------------------------------------------------------------------
create or replace function public.next_partner_payout_reference(p_on date default current_date)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_fy    text;
  v_start int := case when extract(month from p_on) >= 4
                      then extract(year from p_on)::int
                      else extract(year from p_on)::int - 1 end;
  v_seq   int;
begin
  v_fy := v_start::text || '-' || lpad(((v_start + 1) % 100)::text, 2, '0');
  select coalesce(max(substring(reference from '([0-9]{5})$')::int), 0) + 1
    into v_seq
    from public.platform_partner_payouts
   where reference like 'CPO/' || v_fy || '/%';
  return 'CPO/' || v_fy || '/' || lpad(v_seq::text, 5, '0');
end $$;

-- -----------------------------------------------------------------------------
-- 8. RLS — platform-only, all three
-- -----------------------------------------------------------------------------
-- A partner is not a tenant user and has no login here: these rows name bank
-- accounts and PANs, and nothing inside a school may read them.
do $$
declare t text;
begin
  foreach t in array array[
    'platform_partners','platform_partner_payouts','platform_partner_commissions'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_super', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_super_admin())) with check ((select public.is_super_admin()))',
      t || '_super', t);
  end loop;
end $$;

revoke all on public.platform_partners              from anon;
revoke all on public.platform_partner_payouts       from anon;
revoke all on public.platform_partner_commissions   from anon;

revoke all on function public.accrue_partner_commissions(date, uuid, uuid)  from anon, authenticated;
revoke all on function public.build_partner_payout(uuid, date)              from anon, authenticated;
revoke all on function public.mark_partner_payout_paid(uuid, date, text, text) from anon, authenticated;
revoke all on function public.next_partner_payout_reference(date)           from anon, authenticated;
grant execute on function public.accrue_partner_commissions(date, uuid, uuid)  to service_role;
grant execute on function public.build_partner_payout(uuid, date)              to service_role;
grant execute on function public.mark_partner_payout_paid(uuid, date, text, text) to service_role;
grant execute on function public.next_partner_payout_reference(date)           to service_role;
