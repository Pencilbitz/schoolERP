do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_type    uuid;
  v_receipt uuid;
  v_receipt2 uuid;
  v_challan uuid;
  v_challan2 uuid;
  v_receipt3 uuid;
  v_refund   uuid;
  v_status  text;
  v_ok      text := '';
  v_raised  boolean;
begin
  insert into public.schools (name, code) values ('ZZ G13 probe', 'zz-g13-probe')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name) values (v_school, '2099-2100')
    returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Probe') returning id into v_class;
  insert into public.students (school_id, academic_session_id, class_id, first_name)
    values (v_school, v_session, v_class, 'Probe') returning id into v_student;
  insert into public.fee_types (school_id, name) values (v_school, 'Tuition')
    returning id into v_type;

  ---------------------------------------------------------------------------
  -- 1. A receipt may carry a fine, and the two are stored apart.
  ---------------------------------------------------------------------------
  insert into public.fee_receipts (school_id, student_id, fee_for, amount, fine_amount, payment_mode)
    values (v_school, v_student, 'probe', 110, 10, 'challan') returning id into v_receipt;

  insert into public.fee_receipt_allocations (school_id, receipt_id, fee_type_id, amount, fine_amount)
    values (v_school, v_receipt, v_type, 100, 10);
  set constraints all immediate;
  v_ok := v_ok || '1';

  ---------------------------------------------------------------------------
  -- 2. The over-allocation guard counts the fine.
  --    60 fee + 60 fine = 120 against a receipt of 110 must be refused. Before
  --    0064 the guard summed `amount` alone and would have allowed it.
  ---------------------------------------------------------------------------
  v_raised := false;
  begin
    update public.fee_receipt_allocations
       set amount = 60, fine_amount = 60 where receipt_id = v_receipt;
    set constraints all immediate;
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: a receipt of 110 accepted 120 of fee+fine';
  end if;
  v_ok := v_ok || '2';

  ---------------------------------------------------------------------------
  -- 3. A line that is zero on both counts is nothing.
  ---------------------------------------------------------------------------
  v_raised := false;
  begin
    insert into public.fee_receipt_allocations (school_id, receipt_id, fee_type_id, installment_id, amount, fine_amount)
      values (v_school, v_receipt, v_type, null, 0, 0);
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: an allocation of nothing was accepted';
  end if;
  v_ok := v_ok || '3';

  ---------------------------------------------------------------------------
  -- 4. A challan cannot be marked paid without a receipt.
  --    This is the whole point of 0063: money enters through fee_receipts and
  --    nowhere else, so a register with its own paid tick would be a second
  --    set of books.
  ---------------------------------------------------------------------------
  insert into public.fee_challans (school_id, student_id, amount)
    values (v_school, v_student, 110) returning id into v_challan;

  v_raised := false;
  begin
    update public.fee_challans set status = 'paid' where id = v_challan;
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: a challan was marked paid with no receipt behind it';
  end if;
  v_ok := v_ok || '4';

  update public.fee_challans
     set status = 'paid', settled_receipt_id = v_receipt, settled_at = now()
   where id = v_challan;

  ---------------------------------------------------------------------------
  -- 5. One receipt settles one challan.
  ---------------------------------------------------------------------------
  insert into public.fee_challans (school_id, student_id, amount)
    values (v_school, v_student, 110) returning id into v_challan2;

  v_raised := false;
  begin
    update public.fee_challans
       set status = 'paid', settled_receipt_id = v_receipt where id = v_challan2;
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: one receipt settled two challans';
  end if;
  v_ok := v_ok || '5';

  ---------------------------------------------------------------------------
  -- 6. Cancelling the receipt reopens the demand.
  ---------------------------------------------------------------------------
  update public.fee_receipts set deleted_at = now() where id = v_receipt;

  select status into v_status from public.fee_challans where id = v_challan;
  if v_status <> 'issued' then
    raise exception 'G13: cancelling the receipt left the challan %', v_status;
  end if;

  -- and the link survives, so the register can say it was paid and un-paid
  if not exists (
    select 1 from public.fee_challans
     where id = v_challan and settled_receipt_id = v_receipt
  ) then
    raise exception 'G13: reopening the challan erased which receipt had settled it';
  end if;
  v_ok := v_ok || '6';

  ---------------------------------------------------------------------------
  -- 7. The payment modes 0065 opened, and the one 0281 finally implemented.
  --
  -- This assertion used to read "the one it withheld is not": 0065 widened the
  -- list to seven and deliberately left `wallet` out, because there was no
  -- balance for a wallet receipt to spend and a mode that recorded money
  -- leaving one would have been "a receipt for a payment that never happened".
  --
  -- 0281 keeps the balance, so the rule is no longer "wallet is refused" — it
  -- is "wallet is refused unless the school is holding the money". Both halves
  -- are checked here, because a test asserting only the first would now pass by
  -- accident (an empty wallet overdraws) while claiming something untrue.
  ---------------------------------------------------------------------------
  insert into public.fee_receipts (school_id, student_id, fee_for, amount, payment_mode)
    values (v_school, v_student, 'probe dd', 1, 'dd') returning id into v_receipt2;

  -- Nothing on account: refused, and the sentence names both figures.
  v_raised := false;
  begin
    insert into public.fee_receipts (school_id, student_id, fee_for, amount, payment_mode)
      values (v_school, v_student, 'probe wallet', 1, 'wallet');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: a fee was paid out of a wallet holding nothing';
  end if;

  -- Deposited, and now it may be spent. The deposit is a receipt like any
  -- other; what makes it a deposit is `wallet_credit`.
  insert into public.fee_receipts
    (school_id, student_id, fee_for, amount, payment_mode, wallet_credit)
    values (v_school, v_student, 'probe deposit', 500, 'cash', 500);

  if (select balance_amount from public.student_fee_wallets where student_id = v_student)
     <> 500 then
    raise exception 'G13: a 500 deposit did not reach the wallet';
  end if;

  insert into public.fee_receipts (school_id, student_id, fee_for, amount, payment_mode)
    values (v_school, v_student, 'probe wallet spend', 200, 'wallet');

  if (select balance_amount from public.student_fee_wallets where student_id = v_student)
     <> 300 then
    raise exception 'G13: spending 200 of 500 did not leave 300';
  end if;

  -- And it still cannot be overdrawn.
  v_raised := false;
  begin
    insert into public.fee_receipts (school_id, student_id, fee_for, amount, payment_mode)
      values (v_school, v_student, 'probe overdraw', 400, 'wallet');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: a wallet holding 300 paid a fee of 400';
  end if;
  v_ok := v_ok || '7';

  ---------------------------------------------------------------------------
  -- 8. A receipt cannot be refunded for more than it collected.
  --    The check counts PENDING as well as approved: two clerks each raising a
  --    full refund and both waiting is exactly the case a check on approved
  --    alone would wave through.
  ---------------------------------------------------------------------------
  insert into public.fee_receipts (school_id, student_id, fee_for, amount, payment_mode)
    values (v_school, v_student, 'probe refundable', 1000, 'cash')
    returning id into v_receipt3;

  insert into public.fee_refunds (school_id, student_id, receipt_id, amount, reason, status)
    values (v_school, v_student, v_receipt3, 600, 'Left after term one.', 'pending')
    returning id into v_refund;

  v_raised := false;
  begin
    insert into public.fee_refunds (school_id, student_id, receipt_id, amount, reason)
      values (v_school, v_student, v_receipt3, 600, 'A second claim on the same money.');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: 1200 was claimed back against a receipt of 1000';
  end if;
  v_ok := v_ok || '8';

  ---------------------------------------------------------------------------
  -- 9. A refused refund releases its claim, which is what makes refusing
  --    useful — otherwise a mistaken request would block the right one.
  ---------------------------------------------------------------------------
  update public.fee_refunds set status = 'rejected' where id = v_refund;

  insert into public.fee_refunds (school_id, student_id, receipt_id, amount, reason)
    values (v_school, v_student, v_receipt3, 900, 'The corrected claim.');
  v_ok := v_ok || '9';

  ---------------------------------------------------------------------------
  -- 10. A cancelled receipt cannot be refunded: cancelling already reversed
  --     it, and refunding on top would give back money twice.
  ---------------------------------------------------------------------------
  update public.fee_receipts set deleted_at = now() where id = v_receipt3;

  v_raised := false;
  begin
    insert into public.fee_refunds (school_id, student_id, receipt_id, amount, reason)
      values (v_school, v_student, v_receipt3, 10, 'Refunding a cancelled receipt.');
  exception when others then
    v_raised := true;
  end;
  if not v_raised then
    raise exception 'G13: a cancelled receipt was refunded on top of its cancellation';
  end if;
  v_ok := v_ok || 'A';

  ---------------------------------------------------------------------------
  -- 11. A refund voucher is numbered, and never mistaken for a receipt.
  ---------------------------------------------------------------------------
  if not exists (
    select 1 from public.fee_refunds
     where receipt_id = v_receipt3 and refund_no like 'RF%'
  ) then
    raise exception 'G13: a refund voucher has no number, or wears a receipt''s';
  end if;
  v_ok := v_ok || 'B';

  ---------------------------------------------------------------------------
  -- Every assertion passed. Raise, so the whole transaction — school, student,
  -- receipts and all — is rolled back and the database is untouched.
  --
  -- This is why G13 needs no cleanup, and why it can afford to build a fixture
  -- G12 could not tear down: `guard_receipt_delete` refuses every hard delete
  -- of a receipt, so a school that has taken one can never be removed.
  ---------------------------------------------------------------------------
  raise exception 'G13 PASS %', v_ok;
end $$;
