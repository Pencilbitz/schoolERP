-- =============================================================================
-- 0064 — A RECEIPT CAN CARRY A FINE.
--
-- ── The gap this closes ────────────────────────────────────────────────────
-- `fee_fines` has priced late payment since 0006, and the fee card has shown
-- what a family owes in late fees since — computed nightly from the due dates,
-- never stored, deliberately kept OUT of `totals.net` because a late fee is a
-- charge the school may waive at the window.
--
-- What has never existed is a way to actually TAKE it. A clerk collecting
-- ₹71,972 where ₹1,200 of it is late fee had exactly two options: leave it out
-- of the receipt, or fold it into the fee and let the instalment appear
-- overpaid. The counter screen the school asked for has a Fine column per line,
-- so the receipt has to be able to say which rupees were fee and which were
-- penalty.
--
-- ── Why the fine sits on the allocation, not just the receipt ──────────────
-- A fine is incurred per late instalment. Recording only a receipt-level total
-- would answer "how much penalty came in" and never "which instalment was late"
-- — which is the question asked when a parent disputes one.
--
-- The receipt-level column is a denormalised sum, present because the day book
-- and the collection register read receipts and should not have to join
-- allocations to say how much of a morning's takings was penalty.
-- =============================================================================

alter table public.fee_receipts
  add column if not exists fine_amount numeric(12, 2) not null default 0;

alter table public.fee_receipts drop constraint if exists fee_receipts_fine_nonneg;
alter table public.fee_receipts
  add constraint fee_receipts_fine_nonneg check (fine_amount >= 0);

comment on column public.fee_receipts.fine_amount is
  'How much of `amount` was late fee rather than fee. A denormalised sum of the '
  'allocations, kept so the day book need not join to split a morning''s takings.';

alter table public.fee_receipt_allocations
  add column if not exists fine_amount numeric(12, 2) not null default 0;

-- -----------------------------------------------------------------------------
-- A line may now be fine-only.
--
-- The original `check (amount > 0)` was right when an allocation could only be
-- fee. An instalment whose fee is settled but whose ₹600 penalty is being paid
-- today is a real line with amount 0 — and a row that is zero on BOTH counts is
-- still nothing, so that stays refused.
-- -----------------------------------------------------------------------------
alter table public.fee_receipt_allocations
  drop constraint if exists fee_receipt_allocations_amount_check;

alter table public.fee_receipt_allocations
  drop constraint if exists fee_receipt_allocations_nonzero;

alter table public.fee_receipt_allocations
  add constraint fee_receipt_allocations_nonzero
  check (amount >= 0 and fine_amount >= 0 and (amount > 0 or fine_amount > 0));

-- -----------------------------------------------------------------------------
-- The over-allocation guard has to count the fine.
--
-- 0053 refused allocating more than the receipt collected. Now that part of a
-- receipt can be penalty, summing only `amount` would let a ₹1,000 receipt
-- carry ₹1,000 of fee and ₹600 of fine — ₹1,600 attributed against ₹1,000
-- taken, and every dues figure in the product overstating collection by the
-- difference. Exactly the failure 0053 exists to prevent, through a door 0053
-- could not have known about.
-- -----------------------------------------------------------------------------
create or replace function public.check_receipt_allocation()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_receipt uuid := coalesce(new.receipt_id, old.receipt_id);
  v_total   numeric(12, 2);
  v_amount  numeric(12, 2);
begin
  select coalesce(sum(a.amount + a.fine_amount), 0) into v_total
    from public.fee_receipt_allocations a
   where a.receipt_id = v_receipt;

  select r.amount into v_amount
    from public.fee_receipts r
   where r.id = v_receipt;

  if v_total > v_amount then
    raise exception
      'This receipt is for % but % has been allocated against it.', v_amount, v_total;
  end if;

  return new;
end $$;

create or replace function public.check_receipt_amount()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_total numeric(12, 2);
begin
  if new.amount >= old.amount then
    return new;
  end if;

  select coalesce(sum(a.amount + a.fine_amount), 0) into v_total
    from public.fee_receipt_allocations a
   where a.receipt_id = new.id;

  if v_total > new.amount then
    raise exception
      'This receipt already has % allocated against it and cannot be reduced to %.',
      v_total, new.amount;
  end if;

  return new;
end $$;

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'fee_receipt_allocations'
       and column_name = 'fine_amount'
  ) then
    raise exception '0064: allocations cannot carry a fine';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'fee_receipts'
       and column_name = 'fine_amount'
  ) then
    raise exception '0064: receipts cannot carry a fine';
  end if;

  -- The whole point of the migration: the guard must count penalty money.
  if not exists (
    select 1 from pg_proc
     where proname = 'check_receipt_allocation'
       and prosrc like '%fine_amount%'
  ) then
    raise exception '0064: the over-allocation guard still ignores fines';
  end if;

  if not exists (
    select 1 from pg_proc
     where proname = 'check_receipt_amount'
       and prosrc like '%fine_amount%'
  ) then
    raise exception '0064: reducing a receipt still ignores allocated fines';
  end if;
end $$;

notify pgrst, 'reload schema';
