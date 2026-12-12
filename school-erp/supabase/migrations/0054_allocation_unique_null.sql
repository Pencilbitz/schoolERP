-- =============================================================================
-- 0054 — The same null-distinctness trap, caught the same way
--
-- 0053 declared `unique (receipt_id, fee_type_id, installment_id)` and said in
-- its own comment that this meant "one line per head per instalment". It does
-- not, for the case that matters most: `installment_id` is nullable, nulls are
-- distinct in Postgres, and a head charged for the year — which is exactly the
-- null case — could take two allocation lines on one receipt.
--
-- Two lines are not merely untidy. Every screen that asks "how much of this
-- head has been settled" sums the lines, so a duplicate would report a family
-- as having paid twice what the receipt collected. The receipt-total trigger
-- would not catch it either: two lines of 600 against a 1000 receipt is 1200
-- and would be refused, but two lines of 300 is 600 and passes, while claiming
-- 600 settled against a head the school only received 300 for.
--
-- This is the identical mistake 0048 fixed on `student_fee_concessions`, made
-- again three migrations later. Written down here rather than quietly patched,
-- because the lesson is the pattern: a unique constraint containing a nullable
-- column does not constrain the null rows, and in this schema the null row is
-- usually the common case rather than the exception.
--
-- Found by trying it, not by reading it back.
-- =============================================================================

create unique index if not exists idx_receipt_alloc_whole_year
  on public.fee_receipt_allocations (receipt_id, fee_type_id)
  where installment_id is null;

comment on index public.idx_receipt_alloc_whole_year is
  'The table''s unique constraint includes the nullable installment_id, and '
  'nulls are distinct — without this, one receipt could carry two allocation '
  'lines for the same year-charged head and report double what it settled.';
