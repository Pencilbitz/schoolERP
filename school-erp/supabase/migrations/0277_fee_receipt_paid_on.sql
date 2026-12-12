-- =============================================================================
-- 0277 — A RECEIPT IS DATED BY THE DAY THE MONEY ARRIVED, NOT THE DAY IT WAS
--         TYPED IN.
--
-- ── The act this is about ──────────────────────────────────────────────────
-- A parent pays cash at the window on Saturday. The office is shut on Sunday,
-- and the clerk enters it on Monday. Until now the receipt was dated Monday,
-- because `created_at` was the only date it had — so the paper handed to the
-- family said Monday, Saturday's cash box did not reconcile against Saturday's
-- day book, and the fine that had already bitten on Sunday stayed bitten.
--
-- Every school does this. A counter that cannot say "this came in on the 29th"
-- forces the school to either lie on the receipt or keep the real date in a
-- notebook, and a fee module whose dates live in a notebook is a fee module
-- nobody can audit.
--
-- ── Why a new column and not `created_at` ──────────────────────────────────
-- They are two different facts and both are wanted. `created_at` is when the
-- ROW was written: it is what an audit reads to ask who entered what and when,
-- and it must stay untouchable — a clerk who could move it could hide a late
-- entry entirely. `paid_on` is when the MONEY arrived: it is what the receipt
-- prints, what the day book counts, and what a collection report groups by.
--
-- Keeping both means a back-dated receipt is visible AS back-dated — entered
-- Monday, paid Saturday — which is exactly what somebody reconciling a cash box
-- needs to see. Overwriting `created_at` would have destroyed that.
--
-- ── Why `date` and not `timestamptz` ───────────────────────────────────────
-- Nobody at a counter knows, or is asked, what time on Saturday the money came
-- in. A timestamp would invent a precision the school does not have, and every
-- screen would then have to pick a timezone to render it in — which is the
-- exact bug `daybook-data` already carries a long note about. A day is what is
-- known, so a day is what is stored.
--
-- ── The backfill, and why it is offset ─────────────────────────────────────
-- Every existing receipt was paid the day it was entered, because there was no
-- other option — so `created_at` IS the payment date for all of them. It is
-- converted at Asia/Kolkata rather than at UTC: a receipt written at 9pm IST is
-- 15:30 UTC the same day, but one written at 6am IST is 00:30 UTC on a date that
-- is still yesterday in UTC, and backfilling those at UTC would silently move a
-- morning's takings into the previous day's book.
--
-- ── What is NOT constrained here ───────────────────────────────────────────
-- There is no check refusing a future date. `current_date` is not immutable, so
-- a check built on it would let rows become invalid where they sit — a receipt
-- legal on the day it was written failing a later table rewrite. The rule that
-- a payment cannot have arrived tomorrow is enforced in `recordStudentFee`,
-- where it can also say so in a sentence.
-- =============================================================================

alter table public.fee_receipts
  add column if not exists paid_on date;

-- Backfill before the NOT NULL, so an existing school is never momentarily in
-- violation of a constraint its rows were written before.
update public.fee_receipts
   set paid_on = ((created_at at time zone 'Asia/Kolkata')::date)
 where paid_on is null;

alter table public.fee_receipts
  alter column paid_on set default current_date;

alter table public.fee_receipts
  alter column paid_on set not null;

comment on column public.fee_receipts.paid_on is
  'The day the money arrived — what the receipt prints and what the day book '
  'counts. Distinct from created_at, which is when the row was written and '
  'which a clerk cannot move. Defaults to today; back-dating is allowed and a '
  'future date is refused by recordStudentFee.';

-- The day book and every collection report ask "what came in between these two
-- dates, for this school". That was an index on (school_id, created_at); it is
-- now this question.
create index if not exists fee_receipts_paid_on_idx
  on public.fee_receipts (school_id, paid_on);
