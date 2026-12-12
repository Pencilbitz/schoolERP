-- =============================================================================
-- 0318 — A PARENT SEES HOW THEY PAID.
--
-- ── The gap 0317 left ──────────────────────────────────────────────────────
-- A family settles ₹10,000 with ₹2,000 in cash and an ₹8,000 transfer. The
-- counter records both, the printed receipt names both, the day book counts
-- both. The parent portal shows "Cheque" — because `fee_receipt_tenders` went
-- in under `apply_tenant_rls('fee_receipt_tenders', 'fees')`, which is a STAFF
-- grant, and the portal's own arm was never written.
--
-- So the one screen the family can reach by themselves is the one screen that
-- states the payment wrongly, and it is wrong in the direction that causes a
-- phone call: "you have us down as paying by cheque, we paid you cash".
--
-- ── Why an EXISTS and not a student_id column ──────────────────────────────
-- A leg has no student of its own and must not be given one. It describes part
-- of a receipt; the receipt says whose money it was. A denormalised
-- `student_id` here would be a second answer to that question, and the two
-- would eventually disagree — which on a table a parent reads is the worst
-- place for them to.
--
-- `self_select_expr` is interpolated straight into the policy's `using` clause
-- by `apply_tenant_rls`, so a subquery is expressible. The arm mirrors
-- `fee_receipts`' own, one join further out: the same `guardian_student_ids()`,
-- the same `parent_fees` grant, so a school that has switched the fees tab off
-- in the portal switches this off with it and does not have to know legs exist.
--
-- ── Read-only, and only that ───────────────────────────────────────────────
-- `self_select_expr` feeds the SELECT policy alone; insert, update and delete
-- keep the staff shape they were given in 0317. A parent may see how a payment
-- arrived. Nobody outside the counter may say how one arrived.
-- =============================================================================

update iam.scope_map
   set self_select_expr =
     'exists (select 1 from public.fee_receipts r'
     || '       where r.id = receipt_id'
     || '         and r.student_id = any((select iam.guardian_student_ids())::uuid[]))'
     || ' and (select public.can_access(''parent_fees'', false))'
 where table_name = 'fee_receipt_tenders';

/*
 * Regenerated AFTER the update, and that order is the whole point.
 * `apply_tenant_rls` reads `scope_map` at CALL time, so a migration that
 * updates the row and does not call it again gets the old policy and NO error
 * at all — the silent failure 0073 documents and 0133's own verification block
 * exists to catch.
 */
select public.apply_tenant_rls('fee_receipt_tenders', 'fees');

comment on table public.fee_receipt_tenders is
  'One part of a split payment: how much of a receipt arrived by which mode '
  '(0317). Absent on single-mode receipts, which is nearly all of them — a '
  'receipt with no legs arrived entirely as fee_receipts.payment_mode says. '
  'When legs exist they sum to fee_receipts.amount exactly, and the receipt''s '
  'own payment_mode is the largest of them. Readable by the paying family '
  'through the portal (0318), on the same grant that shows them the receipt.';


/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* One claim, and it is the one that fails silently: the arm actually reached  */
/* the policy. Checked by reading the generated policy back rather than by     */
/* signing a parent in — a fixture parent with a guardian link, a portal role  */
/* and a session is half a seed script, and the failure mode being guarded     */
/* against is textual.                                                        */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_qual text;
begin
  select p.qual into v_qual
    from pg_policies p
   where p.schemaname = 'public'
     and p.tablename = 'fee_receipt_tenders'
     and p.policyname = 'fee_receipt_tenders_select';

  if v_qual is null then
    raise exception '0318: fee_receipt_tenders has no select policy at all';
  end if;

  if v_qual not like '%guardian_student_ids%' then
    raise exception
      '0318: the select policy does not admit a parent — the self-read clause '
      'was updated but the policy was not regenerated';
  end if;

  if v_qual not like '%parent_fees%' then
    raise exception
      '0318: the parent arm is not gated on parent_fees, so a school that '
      'hid the portal fees tab would still be showing legs';
  end if;

  /* And the staff side is untouched: writing is still the counter's alone. */
  if exists (
    select 1 from pg_policies p
     where p.schemaname = 'public'
       and p.tablename = 'fee_receipt_tenders'
       and p.policyname = 'fee_receipt_tenders_insert'
       and p.with_check like '%guardian_student_ids%'
  ) then
    raise exception '0318: a parent was given the ability to write a payment leg';
  end if;
end $$;

notify pgrst, 'reload schema';
