-- =============================================================================
-- 0703 — A one-off charge is held only by a receipt that still stands.
--
-- `fee_receipt_allocations.adhoc_charge_id` references `fee_adhoc_charges` ON
-- DELETE RESTRICT, so a charge with any receipt line against it could never be
-- withdrawn — including a line on a receipt that has since been cancelled. A
-- cancelled receipt settled nothing: the charge is owed again on the card, yet
-- the office could neither withdraw it nor see it as unpaid in the register.
-- The only way out was a discount for money nobody owes.
--
-- Now, before a charge is deleted:
--   · a line on a LIVE receipt (deleted_at is null) still refuses it — money
--     received is undone by a refund, never by deleting what it paid for;
--   · lines on CANCELLED receipts are unlinked, and each keeps a note of the
--     charge it was written against, so the cancelled paper still explains
--     itself. Its fee head and amount are untouched.
--
-- The foreign key stays RESTRICT: it is still the backstop for any path that
-- skips this trigger.
-- =============================================================================

create or replace function public.release_withdrawn_adhoc_charge()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.fee_receipt_allocations a
      join public.fee_receipts r on r.id = a.receipt_id
     where a.adhoc_charge_id = old.id
       and r.deleted_at is null
  ) then
    raise exception 'Money has been received against this charge, so it cannot be withdrawn. Refund the receipt instead.'
      using errcode = 'foreign_key_violation';
  end if;

  update public.fee_receipt_allocations a
     set adhoc_charge_id = null,
         remark = concat_ws(' · ', nullif(a.remark, ''),
                            'Charge withdrawn after this receipt was cancelled: ' || old.reason)
   where a.adhoc_charge_id = old.id;

  return old;
end $$;

revoke all on function public.release_withdrawn_adhoc_charge() from public, anon, authenticated;

drop trigger if exists trg_fee_adhoc_charges_release on public.fee_adhoc_charges;
create trigger trg_fee_adhoc_charges_release
  before delete on public.fee_adhoc_charges
  for each row execute function public.release_withdrawn_adhoc_charge();
