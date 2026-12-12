-- =============================================================================
-- 0317 — ONE PAYMENT, SEVERAL MODES. THE SPLIT TENDER.
--
-- ── The thing the counter cannot do today ──────────────────────────────────
-- A parent settles a ₹10,000 bill by handing over ₹2,000 in cash and
-- transferring the other ₹8,000. That is one payment for one bill, and it
-- happens at every counter in the country. The receipt can hold exactly one
-- `payment_mode`, so the clerk has three bad answers and no good one:
--
--   • file the whole ₹10,000 as Cash — and the cash box is ₹8,000 short at the
--     end of the day, with nothing on the receipt to say why;
--   • file the whole ₹10,000 as Online — and the drawer is ₹2,000 over;
--   • write two receipts — and the family gets two numbers for one payment,
--     the allocations have to be split by hand across them, and a challan or a
--     concession that belongs to the payment now belongs to whichever of the
--     two the clerk happened to put it on.
--
-- All three end the same way: the day book's mode breakdown is wrong, and it is
-- wrong in the one place a school checks its own honesty — the count of the
-- cash box against the book.
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- The LEG. A receipt may carry several, each naming a mode, an amount and that
-- mode's own instrument details. One receipt, one number, one set of
-- allocations, one challan — and a breakdown underneath it that adds up to the
-- receipt exactly.
--
-- ── Why a table and not columns on the receipt ─────────────────────────────
-- Because "cash_amount, online_amount, card_amount…" is one fact recorded eight
-- times, seven of them null on every row, and it can hold only ONE cheque —
-- while two cheques from two different banks against one bill is precisely the
-- case a family with two accounts produces. It is also the shape that cannot
-- answer "what came in by mode today" without naming every column in the query,
-- so every report would have to be rewritten again the next time a mode is
-- added. A leg is a row.
--
-- ── What `fee_receipts.payment_mode` means now ─────────────────────────────
-- Unchanged for every receipt written before today and for every single-mode
-- payment, which is nearly all of them. On a split receipt it holds THE LARGEST
-- LEG — and that is a deliberate choice over the two alternatives:
--
--   a new 'split' value  would be a mode that is not a mode, and every existing
--                        filter, report, receipt design and merge field would
--                        start showing a word that answers no question a school
--                        asks. Worse, `fee_receipts_payment_mode_check` is read
--                        by 0065's own verification as the list of ways money
--                        arrives, which 'split' is not.
--   null                 would break every one of those readers outright.
--
-- The largest leg is the honest single-word answer to "how did this mostly
-- arrive", it keeps `validate_reference`, the instrument copy-down and the
-- wallet triggers working on the value they were written against, and the
-- EXACT answer is one join away for the two screens that need it — the day
-- book's mode breakdown and the receipt itself.
--
-- ── What may not be split, and why ─────────────────────────────────────────
-- `wallet` cannot be a leg. A wallet receipt debits the family's balance by its
-- WHOLE amount (0281, `post_wallet_entry`), so a ₹2,000 wallet leg on a ₹10,000
-- receipt would take ₹10,000 off the passbook. Making the passbook read a leg
-- instead is a change to the one table in the module whose arithmetic a family
-- is shown; it is not worth making to save a clerk one extra receipt, and a
-- family paying part from credit can still be taken as a wallet payment for
-- what the credit covers.
--
-- A pooled instrument (0279) cannot be split either. `sync_fee_instrument_use`
-- draws the receipt's whole `amount` off the cheque, so a ₹10,000 receipt with
-- a ₹8,000 cheque leg would consume ₹10,000 of the leaf and the reco balance
-- would be wrong by the ₹2,000 that arrived in cash.
--
-- Both are refused here, in the database, and said in a sentence rather than
-- left to a constraint name.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The leg                                                                 */
/* -------------------------------------------------------------------------- */

create table if not exists public.fee_receipt_tenders (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,

  /**
   * Cascades. A leg is not a record in its own right — it describes part of a
   * receipt, and a leg whose receipt is gone describes nothing. The receipts
   * that matter are never deleted anyway: cancelling one sets `deleted_at`, and
   * the legs stay with it so the reversal note can say what is being handed
   * back and in what form.
   */
  receipt_id      uuid not null references public.fee_receipts(id) on delete cascade,

  /**
   * The order the clerk entered them in, and the order they print in.
   *
   * Stored rather than derived from `created_at`, which on rows written in one
   * insert is the same timestamp for all of them — so a receipt would list its
   * own legs in whatever order the planner returned them, and a parent
   * comparing two prints of one receipt would see two different documents.
   *
   * Six is a ceiling and not a rule of accounting: a payment arriving in seven
   * pieces is a clerk using the counter as a scratchpad, and the cap is what
   * turns that into a refusal here rather than a receipt nobody can read.
   */
  seq             smallint not null check (seq between 1 and 6),

  /**
   * How THIS part arrived. The eight ways money reaches a school — 0065's list,
   * verbatim — and deliberately not `wallet`; see the header.
   */
  payment_mode    text not null
                    check (payment_mode in
                      ('cash', 'cheque', 'dd', 'challan', 'online', 'card', 'qr', 'other')),

  amount          numeric(12, 2) not null check (amount > 0),

  /**
   * The leg's own instrument, on 0278's reasoning applied one level down: a
   * cheque is a number, a date and a bank, and a payment that is half cash and
   * half cheque has exactly one of each — belonging to the cheque, not to the
   * receipt.
   *
   * The receipt still carries a copy of the LARGEST leg's, so `reversal-print`,
   * the deposit slip, the reference-clash check and every receipt design keep
   * reading `fee_receipts.reference_no` and none of them needs to learn about
   * this table.
   */
  reference_no    text,
  instrument_date date,
  instrument_bank text,

  /**
   * The school's own account this leg landed in.
   *
   * Per leg because that is the fact: ₹2,000 of cash goes to the cash account
   * and ₹8,000 of transfer goes to the current account, and a reconciliation
   * that attributed both to one of them would be wrong about both. Null falls
   * back to the receipt's own account, which is what a school with one account
   * — nearly all of them — will always have.
   */
  bank_account_id uuid references public.bank_accounts(id) on delete set null,

  created_at      timestamptz not null default now(),

  constraint uq_fee_receipt_tenders_seq unique (receipt_id, seq)
);

-- The only read this table gets: "what are the legs of this receipt", asked by
-- the receipt print and by the day book over a day's worth of receipt ids.
create index if not exists idx_fee_receipt_tenders_receipt
  on public.fee_receipt_tenders (receipt_id);

-- "What came in by mode, in this range" — the day book's breakdown and the
-- collection report's, once they read legs rather than the receipt's one word.
create index if not exists idx_fee_receipt_tenders_mode
  on public.fee_receipt_tenders (school_id, payment_mode);

comment on table public.fee_receipt_tenders is
  'One part of a split payment: how much of a receipt arrived by which mode '
  '(0317). Absent on single-mode receipts, which is nearly all of them — a '
  'receipt with no legs arrived entirely as fee_receipts.payment_mode says. '
  'When legs exist they sum to fee_receipts.amount exactly, and the receipt''s '
  'own payment_mode is the largest of them.';

comment on column public.fee_receipt_tenders.amount is
  'What arrived by this mode. The legs of one receipt sum to its amount — '
  'enforced by check_receipt_tenders, deferred, so a multi-row insert is judged '
  'once it is complete rather than after its first row.';

comment on column public.fee_receipt_tenders.bank_account_id is
  'Where THIS leg landed. Null means the receipt''s own account, which is what '
  'a school with a single account will always have.';

/**
 * Read and written with the fee counter, exactly like the allocations beside
 * them. Whoever may see what a receipt settled may see how it arrived; a
 * separate resource would be a permission nobody would ever grant differently.
 */
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_receipt_tenders', 'admission.fees',
   'Child of fee_receipts — how one receipt arrived, mode by mode.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_receipt_tenders', 'fees');

/* -------------------------------------------------------------------------- */
/* 2. The legs add up, and only where they may exist at all                   */
/* -------------------------------------------------------------------------- */

/**
 * Everything that must be true of a receipt's legs, checked where it cannot be
 * skipped.
 *
 * ── Why it is deferred ─────────────────────────────────────────────────────
 * A split receipt's legs arrive as one multi-row insert, and any check that
 * fired per row would refuse the first leg for not adding up to the receipt on
 * its own. Deferring to commit is what lets the invariant be stated as the
 * whole truth — the legs sum to the receipt — rather than as something weaker
 * that happens to be true row by row. `check_receipt_allocation` (0053) defers
 * for the same reason.
 *
 * ── Why the sum must be EXACT and not merely "not more" ────────────────────
 * Allocations may total less than the receipt: a round figure taken towards
 * fees settles nothing in particular, and that is an ordinary Tuesday. Legs may
 * not. A receipt for ₹10,000 whose legs come to ₹9,000 is a receipt saying it
 * cannot account for ₹1,000 of itself — and since the whole reason this table
 * exists is that the day book's mode breakdown must reconcile against the cash
 * box, a leg set that does not add up would defeat its only purpose.
 */
create or replace function public.check_receipt_tenders()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_receipt uuid := coalesce(new.receipt_id, old.receipt_id);
  v_legs    numeric(12, 2);
  v_count   int;
  v_r       public.fee_receipts;
begin
  select coalesce(sum(t.amount), 0), count(*)
    into v_legs, v_count
    from public.fee_receipt_tenders t
   where t.receipt_id = v_receipt;

  -- Every leg removed. The receipt is a single-mode payment again, which is a
  -- legitimate state and the one every receipt written before today is in.
  if v_count = 0 then
    return null;
  end if;

  select * into v_r from public.fee_receipts r where r.id = v_receipt;

  -- The receipt is gone: the legs went with it on the cascade, and there is
  -- nothing left to be consistent with.
  if v_r.id is null then
    return null;
  end if;

  if v_legs <> v_r.amount then
    raise exception
      'This receipt is for % but its payment modes add up to %. They have to match exactly.',
      to_char(v_r.amount, 'FM999999990.00'), to_char(v_legs, 'FM999999990.00');
  end if;

  /*
   * A wallet payment is one act against a balance — see the header. Refused
   * here rather than left to `post_wallet_entry`, which would happily debit the
   * whole receipt and leave the passbook wrong with nobody told.
   */
  if v_r.payment_mode = 'wallet' then
    raise exception
      'A payment made from the wallet cannot be split across modes — the balance is debited for the whole receipt.';
  end if;

  /*
   * And a pooled cheque draws its whole `amount` off the leaf, so splitting one
   * would consume more of the instrument than actually came in on it.
   */
  if v_r.instrument_id is not null then
    raise exception
      'A payment drawn on a pooled cheque cannot be split across modes — the whole receipt is drawn off that instrument.';
  end if;

  /*
   * The receipt's own word has to be one the legs actually contain, and the
   * largest of them at that. Not cosmetic: it is the value every existing
   * report, filter, receipt design and merge field reads, and a receipt filed
   * under a mode no part of it arrived by would make each of them lie.
   */
  if not exists (
    select 1 from public.fee_receipt_tenders t
     where t.receipt_id = v_receipt
       and t.payment_mode = v_r.payment_mode
       and t.amount = (select max(x.amount) from public.fee_receipt_tenders x
                        where x.receipt_id = v_receipt)
  ) then
    raise exception
      'This receipt is filed as % but that is not its largest payment mode.', v_r.payment_mode;
  end if;

  return null;
end $$;

revoke all on function public.check_receipt_tenders() from public, anon;

drop trigger if exists trg_receipt_tenders on public.fee_receipt_tenders;
create constraint trigger trg_receipt_tenders
  after insert or update or delete on public.fee_receipt_tenders
  deferrable initially deferred
  for each row execute function public.check_receipt_tenders();

comment on function public.check_receipt_tenders() is
  'The legs of a receipt sum to it exactly, name its own payment_mode as the '
  'largest of them, and exist only on receipts that are neither wallet '
  'payments nor drawn on a pooled instrument (0317). Deferred: a split arrives '
  'as one multi-row insert and is judged once it is complete.';

/**
 * And from the receipt's side, for the same reason 0053 checks both: the
 * trigger above hangs off the LEG table, so nothing fires when only the parent
 * moves — and a receipt whose total or whose filed mode was changed after its
 * legs were written would leave a breakdown that no longer describes it.
 *
 * Not deferred — this one is judged against rows that already exist, so it can
 * refuse at the statement and name the figure it refused.
 *
 * Both edits are refused outright rather than adjusted for. A split receipt is
 * a statement about money that arrived in named parts; correcting it means
 * cancelling it and taking it again, which is the rule 0281 already applies to
 * a receipt that moved a wallet and for the same reason — the reversal is the
 * record.
 */
create or replace function public.check_receipt_against_tenders()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_legs  numeric(12, 2);
  v_top   numeric(12, 2);
begin
  if new.amount is not distinct from old.amount
     and new.payment_mode is not distinct from old.payment_mode then
    return new;
  end if;

  select coalesce(sum(t.amount), 0), coalesce(max(t.amount), 0)
    into v_legs, v_top
    from public.fee_receipt_tenders t
   where t.receipt_id = new.id;

  -- No legs: a single-mode receipt, which is nearly all of them and every one
  -- written before 0317. Nothing here has an opinion about it.
  if v_legs = 0 then
    return new;
  end if;

  if v_legs <> new.amount then
    raise exception
      'Receipt % arrived in parts adding up to %, so its total cannot be changed to %. Cancel it — the reversal is the record.',
      coalesce(new.receipt_no, '(unnumbered)'),
      to_char(v_legs, 'FM999999990.00'),
      to_char(new.amount, 'FM999999990.00');
  end if;

  if not exists (
    select 1 from public.fee_receipt_tenders t
     where t.receipt_id = new.id
       and t.payment_mode = new.payment_mode
       and t.amount = v_top
  ) then
    raise exception
      'Receipt % cannot be filed as % — that is not its largest payment mode.',
      coalesce(new.receipt_no, '(unnumbered)'), new.payment_mode;
  end if;

  return new;
end $$;

revoke all on function public.check_receipt_against_tenders() from public, anon;

drop trigger if exists trg_receipt_amount_tenders on public.fee_receipts;
drop trigger if exists trg_receipt_tenders_parent on public.fee_receipts;
create trigger trg_receipt_tenders_parent
  before update of amount, payment_mode on public.fee_receipts
  for each row execute function public.check_receipt_against_tenders();

comment on function public.check_receipt_against_tenders() is
  'A receipt with legs (0317) keeps the total and the filed mode its legs '
  'describe. Changing either is refused; cancelling and re-taking it is how a '
  'split payment is corrected.';

/* -------------------------------------------------------------------------- */
/* 3. Verification                                                            */
/*                                                                            */
/* Four claims, and three of them are refusals — which is what this migration  */
/* is mostly made of. The deferred trigger is forced with SET CONSTRAINTS      */
/* rather than waited for: a `do` block commits once, at the end, and a probe  */
/* that let the check fire there would report every failure as the same        */
/* failure and take the school's teardown down with it.                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_receipt uuid;
  v_wallet  uuid;
  v_legs    numeric(12, 2);
  v_ok      boolean;
begin
  insert into public.schools (name, code)
  values ('ZZ 0317 probe', 'ZZ0317') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0317', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0317 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0317', 'active') returning id into v_student;

  /* ---- The case this migration exists for ------------------------------
     Ten thousand rupees: two in cash across the counter, eight transferred.
     One receipt, filed under the larger of the two. */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, 'Term 1', 10000, 'online')
  returning id into v_receipt;

  insert into public.fee_receipt_tenders
    (school_id, receipt_id, seq, payment_mode, amount, reference_no)
  values (v_school, v_receipt, 1, 'cash',   2000, null),
         (v_school, v_receipt, 2, 'online', 8000, 'HDFCN0317');

  set constraints all immediate;
  set constraints all deferred;

  select coalesce(sum(t.amount), 0) into v_legs
    from public.fee_receipt_tenders t where t.receipt_id = v_receipt;

  if v_legs <> 10000 then
    raise exception '0317: the legs of a 10000 receipt came to %', v_legs;
  end if;

  /* ---- Legs that do not add up to the receipt --------------------------- */
  v_ok := false;
  begin
    update public.fee_receipt_tenders set amount = 7000
     where receipt_id = v_receipt and seq = 2;
    set constraints all immediate;
  exception when others then v_ok := true;
  end;
  set constraints all deferred;
  if not v_ok then
    raise exception '0317: legs adding up to 9000 were accepted on a 10000 receipt';
  end if;

  /* The subtransaction above rolled the update back; the pair still stands. */
  select coalesce(sum(t.amount), 0) into v_legs
    from public.fee_receipt_tenders t where t.receipt_id = v_receipt;
  if v_legs <> 10000 then
    raise exception '0317: a refused change left the legs at %', v_legs;
  end if;

  /* ---- The receipt must be filed under its largest leg ------------------ */
  v_ok := false;
  begin
    update public.fee_receipts set payment_mode = 'cash' where id = v_receipt;
    set constraints all immediate;
  exception when others then v_ok := true;
  end;
  set constraints all deferred;
  if not v_ok then
    raise exception '0317: a receipt was filed under its 2000 leg rather than its 8000 one';
  end if;

  /* ---- Moving the total afterwards -------------------------------------
     Refused by the immediate trigger, so it never reaches commit. */
  v_ok := false;
  begin
    update public.fee_receipts set amount = 12000 where id = v_receipt;
  exception when others then v_ok := true;
  end;
  if not v_ok then
    raise exception '0317: a split receipt total was changed out from under its legs';
  end if;

  /* ---- A wallet payment cannot be split --------------------------------
     Funded first: the refusal has to come from this migration and not from
     `post_wallet_entry` refusing to overdraw an empty balance. */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_student, v_class, 'Fee wallet deposit', 5000, 'cash', 5000);

  select id into v_wallet from public.student_fee_wallets where student_id = v_student;
  if v_wallet is null then
    raise exception '0317: the probe deposit did not open a wallet';
  end if;

  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, 'Term 2', 3000, 'wallet')
  returning id into v_receipt;

  v_ok := false;
  begin
    insert into public.fee_receipt_tenders
      (school_id, receipt_id, seq, payment_mode, amount)
    values (v_school, v_receipt, 1, 'cash', 1000),
           (v_school, v_receipt, 2, 'online', 2000);
    set constraints all immediate;
  exception when others then v_ok := true;
  end;
  set constraints all deferred;
  if not v_ok then
    raise exception '0317: a wallet payment was split across modes';
  end if;

  /* ---- And a single-mode receipt still needs no legs at all ------------- */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, 'Term 3', 1500, 'cash')
  returning id into v_receipt;

  set constraints all immediate;
  set constraints all deferred;

  /* `purge_school` and not a delete: a probe school reaches tables this
     migration has never heard of, and the ones it does reach refuse a plain
     delete on purpose. */
  perform public.purge_school(v_school);
end $$;


notify pgrst, 'reload schema';
