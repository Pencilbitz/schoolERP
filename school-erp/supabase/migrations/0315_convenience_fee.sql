-- =============================================================================
-- 0315 — THE GATEWAY'S CHARGE, PUT ON THE PAYER.
--
-- ── The complaint ──────────────────────────────────────────────────────────
-- A school bills ₹2,000 and receives ₹1,952.80. The gateway took 2% and GST on
-- the 2%, and it took it out of the school's money — so a fee card that says
-- ₹2,000 is settled, a bank statement that says ₹1,952.80, and a bursar who has
-- to explain the ₹47.20 to a trustee every month.
--
-- Schools do not want to absorb it. What they want, and what every other Indian
-- billing system does, is add it to what the parent pays: the parent is charged
-- ₹2,047.20, the gateway keeps its ₹47.20, and the school receives the ₹2,000 it
-- billed.
--
-- ── Why this is a column and not arithmetic at read time ───────────────────
-- Because the rate changes. A school renegotiating its gateway contract in
-- March, or moving from 2% to 1.75%, must not silently restate what every
-- family was charged last August. The surcharge that was actually applied is a
-- fact about THAT payment, so it is stamped on the order when the order is
-- raised — the same reasoning `bank_account_id` and `linked_account_id` are
-- stamped rather than resolved later.
--
-- ── What `amount` means now, and why it did not change ─────────────────────
-- `amount` stays THE TOTAL THE PARENT IS CHARGED. It has to: it is the figure
-- sent to the gateway, and it is the figure the webhook compares against when
-- it decides whether to believe a payment. Changing its meaning would silently
-- break `settlePayment`'s amount check, which is the one guard standing between
-- this system and a gateway reporting ₹100 against a ₹10,000 order.
--
-- So the school's money is `amount - convenience_fee`, and that is:
--
--   · what the receipt is written for — a convenience fee is not fee income,
--     it never belonged to the school, and a receipt naming ₹2,047.20 would
--     overstate collection in every report that sums receipts;
--   · what a Route transfer moves into the school's linked account, leaving the
--     surcharge in the merchant balance where the gateway's own commission is
--     deducted from.
--
-- ── Zero is the default, and it means "as before" ──────────────────────────
-- Every existing order, and every school that leaves the setting alone, has a
-- surcharge of zero — so `amount - convenience_fee` is `amount` and nothing in
-- the payment path behaves differently. This migration adds an option; it
-- changes no existing behaviour.
-- =============================================================================

alter table public.fee_payment_orders
  add column if not exists convenience_fee numeric(12, 2) not null default 0
    check (convenience_fee >= 0);

comment on column public.fee_payment_orders.convenience_fee is
  'The gateway surcharge added to what the parent pays, when the school has '
  'chosen to pass it on (0315). NOT fee income: the school''s money is '
  '`amount - convenience_fee`, which is what the receipt is written for and '
  'what a Route transfer moves. Zero on every order raised before this and on '
  'every school that absorbs the charge itself.';

-- The rate that produced it lives in `fee_settings.options -> global ->
-- convenience_fee`, which is jsonb and needs no migration. Recorded here
-- because the next person to look for it will look in this file.
comment on table public.fee_payment_orders is
  'One attempt to take money through a gateway. `amount` is what the PARENT is '
  'charged — including any convenience fee (0315) — because that is what the '
  'gateway processes and what the webhook verifies. The school''s own income is '
  '`amount - convenience_fee`.';


/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* Two claims: the surcharge is stamped and survives, and a negative one is    */
/* refused — a "convenience fee" that gives money back is a discount, which is */
/* a different feature with different approval rules.                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_order   uuid;
  v_got     record;
  v_refused boolean;
begin
  insert into public.schools (name, code)
  values ('0315 probe', '0315-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date, is_active)
  values (v_school, '0315', current_date, current_date + 300, true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'X') returning id into v_class;
  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, 'Probe', 'active') returning id into v_student;

  /* ₹2,000 billed, 2% + 18% GST on it passed to the parent. */
  insert into public.fee_payment_orders
    (school_id, student_id, provider, amount, convenience_fee, status)
  values (v_school, v_student, 'razorpay', 2047.20, 47.20, 'paid')
  returning id into v_order;

  select o.amount, o.convenience_fee, (o.amount - o.convenience_fee) as school_money
    into v_got
    from public.fee_payment_orders o where o.id = v_order;

  if v_got.school_money <> 2000 then
    raise exception '0315: the school''s share came to % rather than 2000', v_got.school_money;
  end if;

  /* An order raised before this migration is unaffected. */
  insert into public.fee_payment_orders
    (school_id, student_id, provider, amount, status)
  values (v_school, v_student, 'razorpay', 2000, 'paid')
  returning id into v_order;

  select o.convenience_fee into v_got from public.fee_payment_orders o where o.id = v_order;
  if v_got.convenience_fee <> 0 then
    raise exception '0315: an order with no surcharge did not default to zero';
  end if;

  /* A negative surcharge is a discount, and is refused. */
  v_refused := false;
  begin
    insert into public.fee_payment_orders
      (school_id, student_id, provider, amount, convenience_fee, status)
    values (v_school, v_student, 'razorpay', 2000, -50, 'created');
  exception when check_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0315: a negative convenience fee was accepted';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
