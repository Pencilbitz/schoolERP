-- =============================================================================
-- 0067 — FEE REFUNDS.
--
-- ── Why this is not "cancel the receipt" ───────────────────────────────────
-- Cancelling says the money was never properly received: the receipt stops
-- counting, every due it settled comes back, and the school's books read as
-- though the payment had not happened.
--
-- A refund says the opposite. The payment DID happen — it is in the day book,
-- it was counted in the drawer, a parent was handed paper — and some of it has
-- since gone back out. Both facts have to survive: the receipt stays live, and
-- a second record says what left and why.
--
-- Using cancellation for a refund would erase a real collection from a day
-- already reconciled, and leave the money that went out with no record at all.
--
-- ── Why a refund carries allocation lines ─────────────────────────────────
-- A family pays ₹10,000 settling Term 1 (₹6,000) and Term 2 (₹4,000), then
-- leaves after Term 1. The school refunds ₹4,000 — which is exactly Term 2.
--
-- Reversing that proportionally would reopen ₹2,400 of Term 1 and ₹1,600 of
-- Term 2, and both figures would be wrong. So a refund says which lines it
-- un-settles, in the same shape as `fee_receipt_allocations`, and the fee card
-- subtracts them. Anything else is the application deciding something the
-- school was never asked.
--
-- ── The two invariants ────────────────────────────────────────────────────
--   a receipt cannot be refunded for more than it collected
--   a cancelled receipt cannot be refunded at all
--
-- Both in the database rather than the form, because "we gave back more than
-- they gave us" is not a matter of opinion, and the form is one of several ways
-- a row arrives.
-- =============================================================================

create table if not exists public.fee_refunds (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete set null,
  student_id          uuid not null references public.students(id) on delete cascade,
  class_id            uuid references public.classes(id) on delete set null,

  -- Which collection is being given back. Required: a refund with no receipt
  -- behind it is money leaving the school with nothing to reconcile it to.
  receipt_id          uuid not null references public.fee_receipts(id) on delete restrict,

  refund_no           text,
  amount              numeric(12, 2) not null check (amount > 0),

  -- Not optional, and not a remark. Somebody will ask why the school gave money
  -- back, and this is the only place the answer can live.
  reason              text not null check (length(btrim(reason)) >= 10),

  -- How it went back out. Same list as a receipt: `challan` and `qr` are odd
  -- here but a school that took money that way may well return it that way.
  mode                text not null default 'cash'
                        check (mode in ('cash', 'cheque', 'dd', 'challan', 'online', 'card', 'qr', 'other')),
  reference_no        text,
  bank_account_id     uuid references public.bank_accounts(id) on delete set null,

  /**
   * pending  — waiting for approval, and settling nothing yet
   * approved — the school owes this back; the dues reopen from here
   * rejected — refused, with a note
   *
   * Whether 'pending' is ever used is a school's own setting (Fee Settings →
   * Global). With approval off, a refund is written approved and the trail
   * records who wrote it.
   */
  status              text not null default 'pending'
                        check (status in ('pending', 'approved', 'rejected')),

  requested_by        uuid references public.profiles(id) on delete set null,
  requested_at        timestamptz not null default now(),
  decided_by          uuid references public.profiles(id) on delete set null,
  decided_at          timestamptz,
  decision_note       text,

  created_at          timestamptz not null default now()
);

-- Same shape as the receipt and challan number indexes: unique where present,
-- so a row can exist for the instant before the trigger stamps it.
create unique index if not exists fee_refunds_no_uq
  on public.fee_refunds (school_id, refund_no)
  where refund_no is not null;

create index if not exists idx_refunds_receipt on public.fee_refunds (receipt_id);
create index if not exists idx_refunds_student on public.fee_refunds (student_id, created_at desc);
create index if not exists idx_refunds_pending
  on public.fee_refunds (school_id, status, created_at desc);

create table if not exists public.fee_refund_allocations (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  refund_id      uuid not null references public.fee_refunds(id) on delete cascade,
  fee_type_id    uuid not null references public.fee_types(id) on delete restrict,
  installment_id uuid references public.fee_schedule_installments(id) on delete restrict,
  amount         numeric(12, 2) not null check (amount >= 0),
  fine_amount    numeric(12, 2) not null default 0 check (fine_amount >= 0),
  created_at     timestamptz not null default now(),

  constraint fee_refund_allocations_nonzero check (amount > 0 or fine_amount > 0),
  unique (refund_id, fee_type_id, installment_id)
);

create index if not exists idx_refund_alloc_refund on public.fee_refund_allocations (refund_id);
create index if not exists idx_refund_alloc_target
  on public.fee_refund_allocations (school_id, fee_type_id, installment_id);

select public.apply_tenant_rls('fee_refunds', 'fees');
select public.apply_tenant_rls('fee_refund_allocations', 'fees');

-- -----------------------------------------------------------------------------
-- Never more than came in.
--
-- Counts pending AND approved: two clerks each raising a full refund on the
-- same receipt, both waiting for approval, is exactly the case a check on
-- approved alone would wave through — and the second approver would have no
-- way to see it.
--
-- A rejected refund releases its claim, which is what makes rejection useful.
-- -----------------------------------------------------------------------------
create or replace function public.check_refund_total()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_claimed numeric(12, 2);
  v_amount  numeric(12, 2);
  v_dead    timestamptz;
begin
  select r.amount, r.deleted_at into v_amount, v_dead
    from public.fee_receipts r
   where r.id = new.receipt_id;

  if v_amount is null then
    raise exception 'That receipt does not exist.';
  end if;

  if v_dead is not null then
    raise exception
      'Receipt has been cancelled, so there is nothing to refund — cancelling already reversed it.';
  end if;

  select coalesce(sum(f.amount), 0) into v_claimed
    from public.fee_refunds f
   where f.receipt_id = new.receipt_id
     and f.status in ('pending', 'approved')
     and f.id <> new.id;

  if v_claimed + new.amount > v_amount then
    raise exception
      'That receipt collected % and % is already claimed against it, so % cannot be refunded.',
      v_amount, v_claimed, new.amount;
  end if;

  return new;
end $$;

drop trigger if exists trg_refund_total on public.fee_refunds;
create trigger trg_refund_total before insert or update on public.fee_refunds
  for each row execute function public.check_refund_total();

-- A refund cannot un-settle more of a line than the receipt settled on it.
create or replace function public.check_refund_allocation()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_refund uuid := coalesce(new.refund_id, old.refund_id);
  v_total  numeric(12, 2);
  v_amount numeric(12, 2);
begin
  select coalesce(sum(a.amount + a.fine_amount), 0) into v_total
    from public.fee_refund_allocations a
   where a.refund_id = v_refund;

  select f.amount into v_amount from public.fee_refunds f where f.id = v_refund;

  if v_total > v_amount then
    raise exception
      'This refund is for % but % has been allocated against it.', v_amount, v_total;
  end if;

  return new;
end $$;

drop trigger if exists trg_refund_alloc on public.fee_refund_allocations;
create constraint trigger trg_refund_alloc
  after insert or update on public.fee_refund_allocations
  deferrable initially deferred
  for each row execute function public.check_refund_allocation();

-- -----------------------------------------------------------------------------
-- The number.
--
-- A refund voucher is a document the school signs and files, so it needs one.
-- It shares the receipt counter for the same reason a challan does when no
-- series is named: one run of numbers in issue order beats two documents both
-- called RCP0042. `RF` prefixes it so a voucher is never mistaken for a receipt
-- at a glance — which matters more here than anywhere, because the two say
-- opposite things about where the money went.
-- -----------------------------------------------------------------------------
create or replace function public.assign_refund_no()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.refund_no is null then
    new.refund_no := 'RF' || public.next_admission_number(new.school_id, 'receipt');
  end if;
  return new;
end $$;

drop trigger if exists trg_refund_no on public.fee_refunds;
create trigger trg_refund_no before insert on public.fee_refunds
  for each row execute function public.assign_refund_no();

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only. Behaviour is proven by
-- scripts/ci/counter-money.mjs, inside a transaction that rolls back.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.fee_refunds') is null
     or to_regclass('public.fee_refund_allocations') is null then
    raise exception '0067: the refund tables were not created';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_refund_total') then
    raise exception '0067: a receipt could be refunded for more than it collected';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_refund_alloc') then
    raise exception '0067: a refund could un-settle more than it returned';
  end if;

  if not exists (select 1 from pg_trigger where tgname = 'trg_refund_no') then
    raise exception '0067: refunds would have no voucher number';
  end if;
end $$;

notify pgrst, 'reload schema';
