/*
 * 0542 — a receipt records the concession it was given.
 *
 * ── What 0535 decided, and why it is being revisited ────────────────────────
 * 0535 gave the fee module six printable words for a concession and deliberately
 * withheld them from the RECEIPT. Its reasoning is on the file and still stands
 * as far as it goes:
 *
 *   · nothing on a `fee_receipts` row records a concession;
 *   · answering the tokens would mean loading a fee card per receipt, and a
 *     bulk stack is two hundred of them printed while a clerk waits;
 *   · a reprint in March would state a concession the April original did not,
 *     because a card is computed live from today's prices and approvals.
 *
 * Every one of those is an argument against COMPUTING the concession at print
 * time. None of them is an argument against RECORDING it at collection time,
 * which is what this migration does — and recording it answers all three at
 * once: the receipt carries its own figure, the print path reads a column
 * instead of building a card, and a reprint in March prints April's number
 * because April is when it was written down.
 *
 * ── Why a school asked for it ───────────────────────────────────────────────
 * The receipt is the only fee document a family reliably keeps. A school that
 * gives a staff ward 50% off hands over paper for ₹6,000 against a price list
 * that says ₹12,000, and 0535's own sentence about the challan applies here
 * word for word: every one of those is a phone call to the office, and the
 * office has no document to point at. The challan that demanded the money
 * explains the price to the family who still has the challan.
 *
 * ── What is recorded, and what is deliberately not ──────────────────────────
 * Three columns, all of them SNAPSHOTS. They are written once, by the action
 * that takes the money, from the fee card as it stood at that moment — and
 * nothing ever recomputes them. A concession renamed, re-approved, withdrawn or
 * re-targeted next term does not move a receipt already in a parent's hands.
 *
 *   fee_receipt_allocations.concession_amount
 *     What the concession took off the part of THIS line the receipt settled.
 *     A share, not the whole instalment's discount — the same rule the challan
 *     follows (0535) and for the same reason: a part payment whose concession
 *     column described the whole line would not subtract to the figure beside
 *     it. So `amount + concession_amount` is the line's gross share, and the
 *     two read across as one sum on every receipt, full payment or not.
 *
 *   fee_receipts.concession_amount
 *     The sum of the above, denormalised exactly as `fine_amount` is (0064) and
 *     for the same reason: a register splitting a morning's takings should not
 *     have to join allocations to say how much was allowed.
 *
 *   fee_receipts.concession_names
 *     The school's own names for the schemes that counted, frozen. Names rather
 *     than ids because the receipt is a statement made on a day, and resolving
 *     ids at print time would put this year's wording on last year's paper —
 *     which is the drift the whole snapshot exists to prevent.
 *
 * ── THE ONE THING THIS MUST NOT BECOME ──────────────────────────────────────
 * `concession_amount` IS NOT MONEY. Nobody handed it over, no ledger receives
 * it, and no total may count it.
 *
 * That matters here more than it reads, because this table has two triggers
 * whose whole job is to refuse a receipt claiming to settle more than it
 * collected — `check_receipt_allocation` and `check_receipt_amount`, both
 * rewritten by 0064 the last time a non-fee column landed on an allocation.
 * They sum `amount + fine_amount`, and they are LEFT EXACTLY AS THEY ARE:
 * a ₹9,000 instalment settled by a ₹6,000 receipt against a ₹3,000 concession
 * is ₹6,000 of money, and a guard that counted the discount would refuse the
 * only correct way to record it. The self-verification at the bottom asserts
 * that neither function has learnt about this column.
 *
 * The `_nonzero` check is left alone for the same reason: a line must still
 * settle fee, penalty, or both. A concession on its own is not a receipt line —
 * it is an annotation on the line that the money it discounted appears on.
 */

-- -----------------------------------------------------------------------------
-- The line's own share of the discount.
-- -----------------------------------------------------------------------------
alter table public.fee_receipt_allocations
  add column if not exists concession_amount numeric(12, 2) not null default 0;

alter table public.fee_receipt_allocations
  drop constraint if exists fee_receipt_allocations_concession_nonneg;

alter table public.fee_receipt_allocations
  add constraint fee_receipt_allocations_concession_nonneg
  check (concession_amount >= 0);

comment on column public.fee_receipt_allocations.concession_amount is
  'What the concession took off the part of this line the receipt settled, as it '
  'stood when the money was taken. NOT money: no total counts it, and the '
  'over-allocation triggers sum amount + fine_amount only. `amount + '
  'concession_amount` is the line''s gross share, so the columns read across as '
  'one sum on a part payment too. Zero on every receipt written before 0542.';

-- -----------------------------------------------------------------------------
-- The receipt's own totals.
-- -----------------------------------------------------------------------------
alter table public.fee_receipts
  add column if not exists concession_amount numeric(12, 2) not null default 0;

alter table public.fee_receipts
  drop constraint if exists fee_receipts_concession_nonneg;

alter table public.fee_receipts
  add constraint fee_receipts_concession_nonneg
  check (concession_amount >= 0);

comment on column public.fee_receipts.concession_amount is
  'How much the concessions took off what this receipt settled. A denormalised '
  'sum of the allocations, kept for the reason `fine_amount` is (0064): the day '
  'book should not have to join to say how much of a morning was allowed rather '
  'than collected. NOT part of `amount` — see 0542.';

alter table public.fee_receipts
  add column if not exists concession_names text[] not null default '{}';

comment on column public.fee_receipts.concession_names is
  'The school''s own names for the schemes that discounted this receipt, frozen '
  'at collection. Names and not ids on purpose: a receipt states what was true '
  'on the day it was handed over, and a scheme renamed next term must not '
  'rewrite paper a family already holds. Empty for a family with no concession, '
  'and on every receipt written before 0542.';

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only, as 0064 did.
--
-- No probe receipt: writing one would need a school, a student, a head and a
-- number series, and a migration that builds a family to check a column is a
-- migration that leaves one behind.
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text[] := '{}';
  v_counting text[] := '{}';
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'fee_receipt_allocations'
       and column_name = 'concession_amount'
  ) then
    v_missing := v_missing || 'fee_receipt_allocations.concession_amount';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'fee_receipts'
       and column_name = 'concession_amount'
  ) then
    v_missing := v_missing || 'fee_receipts.concession_amount';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name = 'fee_receipts'
       and column_name = 'concession_names'
  ) then
    v_missing := v_missing || 'fee_receipts.concession_names';
  end if;

  if array_length(v_missing, 1) > 0 then
    raise exception 'Receipt concession: % did not land.', array_to_string(v_missing, ', ');
  end if;

  /*
   * The half that is easy to break later. A future migration rewriting either
   * guard "to count everything on the line" would start refusing every
   * discounted receipt, and the symptom is a clerk who cannot take a payment
   * from exactly the families the school charges least.
   */
  for v_counting in
    select array_agg(p.proname::text)
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and p.proname in ('check_receipt_allocation', 'check_receipt_amount')
       and pg_get_functiondef(p.oid) like '%concession_amount%'
  loop
    if v_counting is not null and array_length(v_counting, 1) > 0 then
      raise exception
        'Receipt concession: % counts the discount as money. A concession is not '
        'collected and must not be allocated.', array_to_string(v_counting, ', ');
    end if;
  end loop;

  raise notice
    'Receipt concession: three columns in place, and neither over-allocation '
    'guard counts the discount.';
end $$;
