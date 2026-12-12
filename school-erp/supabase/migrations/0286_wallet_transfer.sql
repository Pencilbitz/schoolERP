-- =============================================================================
-- 0286 — MOVING A BALANCE TO ANOTHER CHILD.
--
-- ── The thing 0281 refused, and why it is being built anyway ───────────────
-- 0281's header says, under "what is deliberately NOT here":
--
--     "No wallet-to-wallet transfer between siblings. It is a real request and
--      it is two movements — a payout from one and a deposit to the other —
--      which the school can already make and which leaves a trail naming both
--      children. A single 'transfer' row would leave money moving between two
--      families' balances with one signature, and the two children are not
--      always one family."
--
-- The objection was never that the request is wrong. It is that the ACT is
-- dangerous in a way a deposit is not: it can take one family's money and give
-- it to another, and unlike every other movement on a wallet there is no
-- document behind it — no receipt, no voucher, nothing the office can produce
-- if the first family asks where their advance went.
--
-- The two-step workaround 0281 pointed at is worse in practice than it reads.
-- A payout followed by a deposit puts money physically out of the drawer and
-- back into it, twice, for a transfer where no cash ever moved; it burns a
-- refund voucher number and a receipt number on a fiction; and the day book
-- shows a payment arriving that did not arrive. Schools do not do that. They
-- do it in a diary, which is the outcome this module exists to prevent.
--
-- So it is built, and built to answer the objection rather than to ignore it:
--
--   ONE ACT.       Both lines are written by one function inside one
--                  transaction. There is no state in which the money has left
--                  one wallet and not arrived in the other.
--   TWO SIGNATURES OF INTENT. The `approve` grant, checked in the action, for
--                  the reason an adjustment needs it: this is the second
--                  movement with no document behind it.
--   A REASON.      Compulsory, and refused by the database without one. It is
--                  the ONLY record of why a family's money became another
--                  family's, and it is the first thing anybody will ask for.
--   BOTH PASSBOOKS NAME THE OTHER CHILD. Not "adjustment". A parent reading
--                  their own passbook has to see where the money went, by name.
--
-- ── Why it is not a request-and-approve queue ──────────────────────────────
-- Because nothing leaves the school. A refund queue exists because money going
-- out of the building is irreversible once handed over; a transfer is entirely
-- internal and entirely reversible — transfer it back, and both passbooks say
-- so. Putting it behind a queue would price it like a refund while leaving the
-- family without their money in the meantime, which is the worst of both.
--
-- ── Why it does not check the two children are related ─────────────────────
-- Tempting, and wrong. `student_siblings` is a link somebody has to have made,
-- most schools have made none, and a rule enforced against a table that is
-- usually empty is a rule that refuses every legitimate transfer at the
-- schools least likely to understand why. The relationship is SHOWN — the
-- picker leads with recorded siblings — and the decision is left to the person
-- typing the reason, which is where it belongs.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. Two more narrations                                                     */
/*                                                                            */
/* `transfer_out` and `transfer_in` rather than one `transfer` told apart by   */
/* direction, because the passbook prints the kind and the two say different   */
/* things to the person reading them: one family lost money and one gained it. */
/* Direction alone would make both lines read "Transfer", and a parent looking */
/* at their own passbook would have to work out which way it went from a       */
/* column of figures.                                                          */
/* -------------------------------------------------------------------------- */

alter table public.student_wallet_entries
  drop constraint if exists student_wallet_entries_kind_check;

alter table public.student_wallet_entries
  add constraint student_wallet_entries_kind_check
  check (kind in ('deposit', 'overpayment', 'fee_payment', 'payout',
                  'reversal', 'adjustment', 'transfer_in', 'transfer_out'));

alter table public.student_wallet_entries
  drop constraint if exists student_wallet_entries_direction_agrees;

alter table public.student_wallet_entries
  add constraint student_wallet_entries_direction_agrees
  check (
    (kind in ('deposit', 'overpayment', 'transfer_in') and direction = 'in')
    or (kind in ('fee_payment', 'payout', 'transfer_out') and direction = 'out')
    or kind in ('reversal', 'adjustment')
  );

/**
 * The pair, joined.
 *
 * One uuid shared by both lines — not a pointer from one to the other. A
 * pointer has a direction, and the passbook needs to walk it from whichever end
 * the reader happens to be standing at; two nullable pointers kept in step
 * would be two chances for half a transfer to exist. `direction` already tells
 * the two lines apart, so a shared key is the whole of what is missing.
 */
alter table public.student_wallet_entries
  add column if not exists transfer_id uuid;

comment on column public.student_wallet_entries.transfer_id is
  'Shared by the two lines of one wallet-to-wallet transfer (0286) — the '
  'transfer_out on the giving wallet and the transfer_in on the receiving one. '
  'Null on every other line. Both are written by transfer_student_wallet() in '
  'one statement, so a transfer_id is never half-present.';

alter table public.student_wallet_entries
  drop constraint if exists student_wallet_entries_transfer_paired;

alter table public.student_wallet_entries
  add constraint student_wallet_entries_transfer_paired
  check ((kind in ('transfer_in', 'transfer_out')) = (transfer_id is not null));

/**
 * A transfer says why, in the same words a hand adjustment must.
 *
 * It is the only record of why one family's money became another's — there is
 * no receipt and no voucher — so it is refused without one, and ten characters
 * is the floor every other permanent reason in this module carries.
 */
alter table public.student_wallet_entries
  drop constraint if exists student_wallet_entries_adjustment_explains_itself;

alter table public.student_wallet_entries
  add constraint student_wallet_entries_adjustment_explains_itself
  check (
    kind not in ('adjustment', 'transfer_in', 'transfer_out')
    or length(btrim(coalesce(note, ''))) >= 10
  );

-- Walking a transfer from either end: "show me the other half of this line".
create index if not exists idx_wallet_entries_transfer
  on public.student_wallet_entries (transfer_id)
  where transfer_id is not null;


/* -------------------------------------------------------------------------- */
/* 2. The act                                                                 */
/*                                                                            */
/* One function, because the whole safety argument above rests on both lines   */
/* being written together or not at all. Two statements from a server action   */
/* have a gap between them — a network fault, an early return added in two     */
/* years — and the failure mode of that gap is a family's money that has left  */
/* one wallet and arrived nowhere.                                            */
/*                                                                            */
/* `security definer` for `student_wallet_id`'s reason: it opens the receiving */
/* wallet if this is the first money that child has ever been left, and the    */
/* RLS that decides whether this clerk may touch either wallet has already run */
/* on the read the action made before calling this.                            */
/* -------------------------------------------------------------------------- */

create or replace function public.transfer_student_wallet(
  p_school   uuid,
  p_from     uuid,
  p_to       uuid,
  p_amount   numeric,
  p_note     text,
  p_actor    uuid,
  p_session  uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_from_wallet uuid;
  v_to_wallet   uuid;
  v_transfer    uuid := gen_random_uuid();
  v_from_name   text;
  v_to_name     text;
  v_balance     numeric(12, 2);
  v_closed      timestamptz;
  v_reason      text;
begin
  if p_from = p_to then
    raise exception 'A balance cannot be moved to the same student.'
      using errcode = 'check_violation';
  end if;

  if p_amount is null or p_amount <= 0 then
    raise exception 'Enter an amount greater than zero.'
      using errcode = 'check_violation';
  end if;

  if length(btrim(coalesce(p_note, ''))) < 10 then
    raise exception 'Say why the balance is moving — it is the only record of it.'
      using errcode = 'check_violation';
  end if;

  /*
   * Both children must be on THIS school's roll.
   *
   * Checked here and not left to RLS, because this function is `security
   * definer` and therefore runs past it. Two students at two schools sharing
   * one transfer would be money crossing a tenant boundary, which is the one
   * thing multi-tenancy may never allow.
   */
  select s.first_name || coalesce(' ' || s.last_name, '') into v_from_name
    from public.students s where s.id = p_from and s.school_id = p_school;

  select s.first_name || coalesce(' ' || s.last_name, '') into v_to_name
    from public.students s where s.id = p_to and s.school_id = p_school;

  if v_from_name is null or v_to_name is null then
    raise exception 'Both students have to be on this school''s roll.'
      using errcode = 'check_violation';
  end if;

  /*
   * The giving wallet must already exist. A transfer out of a wallet nobody has
   * ever put money into is not a transfer — `student_wallet_id` would helpfully
   * open an empty one and the overdraw guard would then refuse it with a
   * sentence about balances, which is a confusing way to say "that child has no
   * wallet".
   */
  select w.id, w.balance_amount, w.closed_at, w.close_reason
    into v_from_wallet, v_balance, v_closed, v_reason
    from public.student_fee_wallets w
   where w.student_id = p_from;

  if v_from_wallet is null then
    raise exception '% has no fee wallet, so there is no balance to move.', v_from_name
      using errcode = 'check_violation';
  end if;

  if v_closed is not null then
    raise exception '%''s wallet was closed — %. Nothing more goes in or out of it.',
      v_from_name, coalesce(v_reason, 'no reason recorded')
      using errcode = 'check_violation';
  end if;

  /*
   * Checked here for a sentence naming the child, and enforced anyway by
   * `sync_student_wallet` under the row lock it takes — which is the only place
   * two clerks at two windows can be told apart. This one arrives first and
   * reads better; that one is what makes it true.
   */
  if v_balance < p_amount then
    raise exception '%''s wallet holds % and % is being moved off it.',
      v_from_name,
      to_char(v_balance, 'FM999999990.00'),
      to_char(p_amount, 'FM999999990.00')
      using errcode = 'check_violation';
  end if;

  -- Opened on demand, exactly as a deposit opens one: the receiving child is
  -- very often one who has never had money left with the school.
  v_to_wallet := public.student_wallet_id(p_school, p_to, p_actor);

  /*
   * OUT first, and it matters.
   *
   * Writing the credit first would leave a window — inside the transaction, but
   * visible to the trigger that recomputes the receiving balance — in which the
   * school's total liability had risen without anything falling. Taking it off
   * first means the worst intermediate state is money that has left and not yet
   * arrived, which the debit's own guard has already proved is affordable.
   */
  insert into public.student_wallet_entries
    (school_id, wallet_id, direction, kind, amount, academic_session_id,
     transfer_id, note, created_by)
  values (p_school, v_from_wallet, 'out', 'transfer_out', p_amount, p_session,
          v_transfer, 'To ' || v_to_name || ' — ' || btrim(p_note), p_actor);

  insert into public.student_wallet_entries
    (school_id, wallet_id, direction, kind, amount, academic_session_id,
     transfer_id, note, created_by)
  values (p_school, v_to_wallet, 'in', 'transfer_in', p_amount, p_session,
          v_transfer, 'From ' || v_from_name || ' — ' || btrim(p_note), p_actor);

  return v_transfer;
end $$;

revoke all on function public.transfer_student_wallet(uuid, uuid, uuid, numeric, text, uuid, uuid)
  from public, anon;
grant execute on function public.transfer_student_wallet(uuid, uuid, uuid, numeric, text, uuid, uuid)
  to authenticated;

comment on function public.transfer_student_wallet(uuid, uuid, uuid, numeric, text, uuid, uuid) is
  'Moves a balance from one student''s wallet to another''s as one act (0286). '
  'Both passbook lines are written together or neither is, and each names the '
  'other child. Refuses a closed wallet, a cross-school pair, and more than is '
  'held. Whether the caller MAY do this is the action''s business — it needs '
  'the approve grant.';


/* -------------------------------------------------------------------------- */
/* 3. Verification                                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_other   uuid;
  v_session uuid;
  v_class   uuid;
  v_a       uuid;
  v_b       uuid;
  v_far     uuid;
  v_far_ses uuid;
  v_far_cls uuid;
  v_move    uuid;
  v_lines   int;
begin
  insert into public.schools (name, code)
  values ('ZZ 0286 probe', 'ZZ0286') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0286', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0286 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, 'Asha', 'active') returning id into v_a;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, 'Bala', 'active') returning id into v_b;

  /* ---- Nothing to move yet --------------------------------------------- */
  begin
    perform public.transfer_student_wallet(
      v_school, v_a, v_b, 100, 'moving from a wallet that does not exist', null, v_session);
    raise exception '0286: a transfer came off a student with no wallet';
  exception when check_violation then null;
  end;

  -- Asha is left ₹10,000.
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_a, v_class, 'Fee wallet deposit', 10000, 'cash', 10000);

  /* ---- The refusals ----------------------------------------------------- */
  begin
    perform public.transfer_student_wallet(
      v_school, v_a, v_a, 100, 'moving a balance onto itself', null, v_session);
    raise exception '0286: a balance was moved to the same student';
  exception when check_violation then null;
  end;

  begin
    perform public.transfer_student_wallet(v_school, v_a, v_b, 100, 'short', null, v_session);
    raise exception '0286: a transfer was made with no reason on it';
  exception when check_violation then null;
  end;

  begin
    perform public.transfer_student_wallet(
      v_school, v_a, v_b, 99999, 'more than the family ever left with us', null, v_session);
    raise exception '0286: more was moved than the wallet held';
  exception when check_violation then null;
  end;

  /* ---- Money cannot cross a tenant boundary ----------------------------- */
  insert into public.schools (name, code)
  values ('ZZ 0286 other', 'ZZ286B') returning id into v_other;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_other, '0286b', '2020-04-01', '2021-03-31') returning id into v_far_ses;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_other, v_far_ses, '0286b class') returning id into v_far_cls;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_other, v_far_ses, v_far_cls, 'Chandra', 'active') returning id into v_far;

  begin
    perform public.transfer_student_wallet(
      v_school, v_a, v_far, 100, 'sending money to another school entirely', null, v_session);
    raise exception '0286: money crossed a school boundary';
  exception when check_violation then null;
  end;

  /* ---- And the transfer itself ------------------------------------------ */
  v_move := public.transfer_student_wallet(
    v_school, v_a, v_b, 4000, 'the advance was meant for her brother', null, v_session);

  if (select balance_amount from public.student_fee_wallets where student_id = v_a) <> 6000 then
    raise exception '0286: moving 4000 off 10000 did not leave 6000';
  end if;

  if (select balance_amount from public.student_fee_wallets where student_id = v_b) <> 4000 then
    raise exception '0286: the 4000 did not arrive on the other wallet';
  end if;

  select count(*) into v_lines
    from public.student_wallet_entries where transfer_id = v_move;

  if v_lines <> 2 then
    raise exception '0286: one transfer wrote % lines, not 2', v_lines;
  end if;

  -- Each line names the other child, which is the whole point of the pair.
  if not exists (
    select 1 from public.student_wallet_entries
     where transfer_id = v_move and kind = 'transfer_out' and note like 'To Bala%'
  ) or not exists (
    select 1 from public.student_wallet_entries
     where transfer_id = v_move and kind = 'transfer_in' and note like 'From Asha%'
  ) then
    raise exception '0286: a passbook line does not say who the money went to or came from';
  end if;

  /* ---- It goes back the same way, which is why there is no queue -------- */
  perform public.transfer_student_wallet(
    v_school, v_b, v_a, 4000, 'moved back, it was the wrong child', null, v_session);

  if (select balance_amount from public.student_fee_wallets where student_id = v_a) <> 10000
     or (select balance_amount from public.student_fee_wallets where student_id = v_b) <> 0 then
    raise exception '0286: moving a transfer back did not restore both balances';
  end if;

  /* ---- A closed wallet gives nothing away ------------------------------- */
  update public.student_fee_wallets
     set closed_at = now(), close_reason = 'the family has left and been settled'
   where student_id = v_a;

  begin
    perform public.transfer_student_wallet(
      v_school, v_a, v_b, 100, 'taking money off a wallet that is shut', null, v_session);
    raise exception '0286: a closed wallet was transferred out of';
  exception when check_violation then null;
  end;

  /* ---- A transfer line cannot exist without its pairing key ------------- */
  begin
    insert into public.student_wallet_entries
      (school_id, wallet_id, direction, kind, amount, note)
    select v_school, w.id, 'out', 'transfer_out', 1, 'a half transfer with no pair'
      from public.student_fee_wallets w where w.student_id = v_b;
    raise exception '0286: half a transfer was written with no transfer_id';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_other);
  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
