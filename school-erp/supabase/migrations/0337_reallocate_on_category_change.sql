-- 0337_reallocate_on_category_change.sql
--
-- Why a receipt line needs to be able to say why it moved.
--
-- Moving a student's fee category re-prices their whole year. Until now the
-- receipts already taken were left pointing at the OLD price list: allocations
-- against instalments the new structure may not have, in amounts it no longer
-- charges. The money was never lost — it still counted toward what the family
-- had paid — but it stopped saying which instalment it had settled, and the
-- fee card quietly reclassified it as unattributed credit.
--
-- Reallocation fixes the pointing. This column is what stops the fix from being
-- indistinguishable from a clerk having done it by hand: every line the machine
-- rewrites carries the sentence saying when, and from which category to which.
--
-- ── Why the rows are rewritten and not replaced ────────────────────────────
-- `fee_receipt_allocations` carries `refuse_fee_delete` — the module refuses to
-- destroy a row a bill may have been computed against. So a reallocation
-- UPDATES the existing lines onto their new targets, adds any the new plan
-- needs, and zeroes any left over. A zeroed line keeps its receipt and its
-- remark, which is the record of a settlement that was undone by a re-pricing
-- rather than a row that was never there.

alter table public.fee_receipt_allocations
  add column if not exists remark text;

comment on column public.fee_receipt_allocations.remark is
  'Why this line points where it does, when a machine moved it (0337). Null on every allocation written by an ordinary payment.';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name   = 'fee_receipt_allocations'
       and column_name  = 'remark'
  ) then
    raise exception '0337: the remark column is missing';
  end if;

  -- Every line written before today was written by a payment, not by a
  -- reallocation, and must read as one.
  if exists (select 1 from public.fee_receipt_allocations where remark is not null) then
    raise exception '0337: an existing allocation already carries a remark';
  end if;
end $$;
