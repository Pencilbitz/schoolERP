-- =============================================================================
-- 0065 — MORE WAYS TO PAY.
--
-- `fee_receipts.payment_mode` has accepted four values since 0006: cash,
-- online, cheque, card. A school counter takes more than that, and two of the
-- missing ones are not conveniences:
--
--   challan — the parent paid at the bank against a slip this system issued
--             (0062) and the stamped copy is now on the counter. Without this
--             value there is no way to record that a receipt CLOSES a challan,
--             and the reconciliation added in 0063 has no door into it.
--   dd      — a demand draft is not a cheque: it cannot bounce, so a school
--             that requires a clearance wait for cheques does not for these.
--
-- `qr` and `other` are added because a counter that cannot describe how money
-- arrived gets described as cash, and cash is the one figure that has to be
-- counted by hand at the end of the day.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- Credit card and debit card stay a single `card`. Splitting them would rename
-- nothing and explain nothing — the acquirer's reference already says which,
-- and every existing row would have to be guessed at.
--
-- Student wallet is absent because there is no wallet. A mode that records
-- money moving out of a balance this product does not keep would be a receipt
-- for a payment that never happened.
-- =============================================================================

alter table public.fee_receipts drop constraint if exists fee_receipts_payment_mode_check;

alter table public.fee_receipts
  add constraint fee_receipts_payment_mode_check
  check (payment_mode in ('cash', 'cheque', 'dd', 'challan', 'online', 'card', 'qr', 'other'));

comment on column public.fee_receipts.payment_mode is
  'How the money arrived. `challan` means it was paid at a bank against a slip '
  'this system issued — see fee_challans.settled_receipt_id.';

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'fee_receipts_payment_mode_check'
       and pg_get_constraintdef(oid) like '%challan%'
       and pg_get_constraintdef(oid) like '%dd%'
  ) then
    raise exception '0065: the counter still cannot record a challan payment';
  end if;

  -- The four original values must still be accepted; widening a constraint by
  -- rewriting its list is exactly how an old value gets dropped by accident.
  if exists (
    select 1 from unnest(array['cash', 'online', 'cheque', 'card']) as v(mode)
     where pg_get_constraintdef(
             (select oid from pg_constraint where conname = 'fee_receipts_payment_mode_check')
           ) not like '%''' || v.mode || '''%'
  ) then
    raise exception '0065: an existing payment mode was dropped from the constraint';
  end if;
end $$;

notify pgrst, 'reload schema';
