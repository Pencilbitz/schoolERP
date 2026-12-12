-- =============================================================================
-- 0278 — A CHEQUE IS A NUMBER, A DATE AND A BANK. THE COUNTER ONLY KEPT THE
--         NUMBER.
--
-- ── The gap this closes ────────────────────────────────────────────────────
-- `reference_no` has carried every instrument the counter takes: a cheque
-- number, a demand draft number, a UTR, an acquirer's approval code. That one
-- column is right for the number and wrong for everything else about the
-- instrument, and the two facts it could not hold are exactly the two a school
-- needs when something goes wrong:
--
--   THE DATE. A cheque is stale three months after the date written on it, and
--   a bank will refuse it. The receipt is dated when the money was taken (0277)
--   — which is not the date on the cheque, and cannot be made to be. A school
--   that banks a fortnight's cheques on a Friday has no way, today, to see
--   which of them are about to go out of date.
--
--   THE BANK IT IS DRAWN ON. When a cheque bounces, "cheque 004417" is not
--   enough to find it; "004417, HDFC" is. It is also what goes on the deposit
--   slip that carries it to the bank, which a clerk currently rebuilds from
--   memory or from the paper cheque itself.
--
-- ── Why two general columns and not per-mode ones ──────────────────────────
-- The obvious shape is `cheque_date`, `dd_date`, `challan_deposit_date` — and
-- it is wrong, because they are one fact recorded eight ways. A receipt has one
-- instrument, its mode says what kind, and the date on it means "the date on
-- the instrument" whether that instrument is a cheque, a draft or a transfer.
-- Per-mode columns would be seven of them null on every row and a query that
-- had to know the mode before it could ask when something was dated.
--
-- `instrument_bank` is the OTHER party's bank — who the cheque is drawn on, who
-- issued the draft. Where OUR money landed is `bank_account_id`, which already
-- exists and is a different question; a school reconciling a statement needs
-- both and they must not be conflated.
--
-- ── Why both are nullable ──────────────────────────────────────────────────
-- Cash has neither. A card payment has no meaningful date beyond the day it was
-- taken. Every receipt written before this migration has neither, and
-- back-filling a guess would be inventing a record. Which modes ask for them,
-- and which of those refuse to save without them, is decided in
-- `mode-fields.ts` and enforced in `recordStudentFee` — where the rule can say
-- why in a sentence, and where a school's own `require_reference` setting still
-- governs whether the number itself is compulsory.
-- =============================================================================

alter table public.fee_receipts
  add column if not exists instrument_date date;

alter table public.fee_receipts
  add column if not exists instrument_bank text;

comment on column public.fee_receipts.instrument_date is
  'The date written on the instrument — the cheque date, the draft date, the '
  'date of the transfer. Null for cash and for anything with no date of its '
  'own. Distinct from paid_on (when the school took it) and from created_at '
  '(when the row was written).';

comment on column public.fee_receipts.instrument_bank is
  'The bank the instrument is drawn on or issued by — the OTHER party''s bank. '
  'Where the money landed is bank_account_id, which is a different question.';

-- "Which cheques are going stale" is the query this exists for, and it is asked
-- per school over a date range.
create index if not exists fee_receipts_instrument_date_idx
  on public.fee_receipts (school_id, instrument_date)
  where instrument_date is not null;
