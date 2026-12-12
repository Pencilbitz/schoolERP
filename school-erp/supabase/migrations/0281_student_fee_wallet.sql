-- =============================================================================
-- 0281 — THE STUDENT FEE WALLET. MONEY THE SCHOOL IS HOLDING, NOT MONEY IT HAS
--        EARNED.
--
-- ── The sentence 0065 left standing ────────────────────────────────────────
-- 0065 widened `payment_mode` and said, in as many words:
--
--     "Student wallet is absent because there is no wallet. A mode that records
--      money moving out of a balance this product does not keep would be a
--      receipt for a payment that never happened."
--
-- That was right then. This migration keeps the balance, so the mode is now a
-- receipt for a payment that DID happen — the money moved out of a liability
-- the school has been carrying since the day it was handed over.
--
-- ── What a school actually does today, with nowhere to record it ───────────
--   • A parent leaving for a posting pays ₹60,000 in June "for the year", and
--     the office spends the next nine months attaching it to instalments by
--     hand, from a diary.
--   • A family overpays by ₹1,400 at the window. The clerk either forces the
--     figure into the last instalment — which then reads as overpaid forever —
--     or hands back change the school has no record of giving.
--   • A child leaves in October having paid to March. The school owes the
--     residue back; nothing holds it while the transfer certificate, the
--     library dues and the bus card are settled, so it is either refunded too
--     early or forgotten.
--   • A sibling's cheque bounces and the family says "take it off our credit".
--     There is no credit to take it off.
--
-- All four are the same missing thing: a place to put money that has arrived
-- but has not yet been earned.
--
-- ── The three movements, and why they are three ────────────────────────────
--     DEPOSIT   cash arrives    Dr bank            Cr wallet
--     SPEND     a fee is paid   Dr wallet          Cr fee income
--     PAYOUT    cash leaves     Dr wallet          Cr bank
--
-- The middle one is the whole reason this is not "an unallocated receipt with a
-- note on it". A deposit is not income. It is a liability: the school is
-- holding somebody else's money and may have to give all of it back. It becomes
-- income at the moment — and only to the extent — that it settles a fee. A
-- product that counted a deposit as collection would report a year's income
-- that included money it still owed, and would then count the same rupee a
-- second time when it was finally spent.
--
-- ── Why a deposit is still a RECEIPT ───────────────────────────────────────
-- Because money physically arrived. It goes in the drawer, it is banked, it is
-- counted in the day book, and the parent is handed paper with a number on it.
-- Inventing a second document for that would mean a second numbering series, a
-- second register, a second print path and a day book that reconciles against
-- two tables — and the school would still call the piece of paper a receipt.
--
-- What makes it a deposit is `fee_receipts.wallet_credit`: how much of this
-- receipt the school is holding rather than earning. Equal to the amount on a
-- pure deposit, a part of it when a clerk parks the change off an ordinary
-- payment, and zero — the default, and the value on every row written before
-- today — on every other receipt in the product.
--
-- ── Why ONE column and not a flag plus a ledger to reconcile it against ────
-- `wallet_credit` is both the intent and the arithmetic. Fee income for a
-- student is `sum(amount - wallet_credit)` over live receipts: no join, no
-- second opinion, and every existing query that reads `amount` alone keeps
-- meaning exactly what it meant — the money that arrived. The ledger entries
-- below are POSTED FROM this column by trigger, never written beside it, so
-- there is no state in which the passbook and the receipt disagree.
--
-- ── Why the entries are posted by trigger and not by the action ────────────
-- The spend side is the one that matters: a receipt taken in `wallet` mode
-- which failed to post its debit is a fee settled with money nobody had. Making
-- that a second statement in a server action means there is a path — a network
-- blip, an early return added in two years — where the first write lands and
-- the second does not. It is one INSERT on `fee_receipts` and the ledger
-- follows it inside the same transaction, or neither happens.
--
-- ── Why entries are append-only ────────────────────────────────────────────
-- The same reason receipts are cancelled rather than deleted (0126). A wallet
-- is a passbook: the question asked of it a year later is never "what is the
-- balance" — that is one number anybody can read — it is "how did it get to be
-- that". A cancelled deposit that vanished from the passbook leaves a family
-- disputing a balance against a register that has no record of ever having been
-- otherwise. So a reversal is a new line facing the other way, pointing at the
-- line it undoes.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- No interest, and no expiry. Both are things a school might want and neither
-- is something a school may do quietly: money held on behalf of a family is
-- theirs, and a product that quietly grew or absorbed it would be doing
-- something the office could not explain at a window. A school that wants to
-- absorb an unclaimed residue closes the wallet with a reason, by hand, and the
-- passbook says who did it and why.
--
-- No wallet-to-wallet transfer between siblings. It is a real request and it is
-- two movements — a payout from one and a deposit to the other — which the
-- school can already make and which leaves a trail naming both children. A
-- single "transfer" row would leave money moving between two families' balances
-- with one signature, and the two children are not always one family.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The wallet                                                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_fee_wallets (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,

  /**
   * Whose money it is.
   *
   * The STUDENT and not the family, for the reason the "no sibling transfer"
   * note above gives: two children at one school are not reliably one payer,
   * and a balance that spanned them would let the office spend one child's
   * withdrawal residue on another child's brother. A family paying once for
   * three children already has an answer — the pooled instrument (0279).
   *
   * Not scoped to a session. A wallet whose balance reset every April would be
   * a wallet that lost a family's money at the exact moment it was most likely
   * to be holding some: the advance paid in March for the year that starts in
   * April. Carrying forward is therefore not a process this module has to run —
   * it is what happens when nobody does anything, which is the only kind of
   * carry-forward that cannot be forgotten.
   */
  student_id      uuid not null references public.students(id) on delete cascade,

  /**
   * The two totals, recomputed from the entries by `sync_student_wallet` and
   * never written by the application.
   *
   * Stored rather than derived per query for `fee_instruments`' reason (0279):
   * two clerks paying out of the same wallet at two windows in the same second
   * cannot both be refused by a figure computed per query. These are recomputed
   * under a row lock, so the sum can never drift from the lines it came from.
   */
  credited_amount numeric(12, 2) not null default 0 check (credited_amount >= 0),
  debited_amount  numeric(12, 2) not null default 0 check (debited_amount >= 0),

  /** Generated, so "what is left" cannot be a second opinion. */
  balance_amount  numeric(12, 2)
                  generated always as (credited_amount - debited_amount) stored,

  /**
   * Closed: nothing more goes in or out.
   *
   * The two reasons are the child has left and the balance has been settled,
   * and a residue nobody is going to claim. Closing is not emptying — a closed
   * wallet keeps its passbook and its balance, and a school that closes one
   * with money still on it has said in the reason where that money went.
   * Whether that is allowed is a question for the person typing the reason, not
   * for this table; what the table guarantees is that they had to type one.
   */
  closed_at       timestamptz,
  closed_by       uuid references public.profiles(id) on delete set null,
  close_reason    text,

  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  /**
   * The backstop. `sync_student_wallet` refuses an overdraw in a sentence a
   * clerk can act on; this refuses one in any sentence at all — from an import,
   * a fixture, a future second screen, or a bug in that function.
   *
   * A wallet balance is money the school is holding. There is no reading of the
   * world in which it is negative: that would be a family owing the school
   * money they never had, recorded in the one place nobody looks for a debt.
   */
  constraint student_fee_wallets_not_overdrawn
    check (debited_amount <= credited_amount),

  constraint student_fee_wallets_closed_has_reason
    check (closed_at is null or length(btrim(coalesce(close_reason, ''))) > 0)
);

-- One wallet per child. A second row is two balances for one family, and the
-- one that gets spent is whichever the query happened to order first.
create unique index if not exists uq_student_fee_wallets_student
  on public.student_fee_wallets (student_id);

-- "Who is holding money?" — the register's only question, and the year-end
-- review's. Partial, because the answer is a handful of rows out of a roll.
create index if not exists idx_student_wallets_open
  on public.student_fee_wallets (school_id, updated_at desc)
  where closed_at is null and credited_amount > debited_amount;

create index if not exists idx_student_wallets_school
  on public.student_fee_wallets (school_id, created_at desc);

comment on table public.student_fee_wallets is
  'Money a school is holding on a student''s behalf — an advance, a parked '
  'overpayment, or a residue waiting to be returned. A liability, not income: '
  'it becomes income only when a receipt in `wallet` mode spends it. See 0281.';

comment on column public.student_fee_wallets.balance_amount is
  'What the school still holds. Generated from the two totals, which are '
  'recomputed from student_wallet_entries — never incremented, so no sequence '
  'of deposits, spends, payouts and cancellations can make it drift.';

drop trigger if exists trg_student_wallets_touch on public.student_fee_wallets;
create trigger trg_student_wallets_touch before update on public.student_fee_wallets
  for each row execute function public.touch_updated_at();


/* -------------------------------------------------------------------------- */
/* 2. The passbook                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.student_wallet_entries (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  wallet_id      uuid not null references public.student_fee_wallets(id) on delete cascade,

  /**
   * Which way the money went, from the WALLET's point of view.
   *
   *   in  — the school now holds more of this family's money
   *   out — it holds less
   *
   * Held as its own column rather than inferred from the kind, because two of
   * the kinds go both ways and every query this table exists to answer — the
   * balance, the running total down a passbook — is a question about direction
   * and not about reason.
   */
  direction      text not null check (direction in ('in', 'out')),

  /**
   * Why it moved. The passbook's narration, and the only thing that makes a
   * line explicable a year later.
   *
   *   deposit     — money handed in to be held. IN.
   *   overpayment — the part of an ordinary payment the clerk parked rather
   *                 than forcing into an instalment. IN.
   *   fee_payment — spent settling a fee, by a receipt in `wallet` mode. OUT.
   *   payout      — given back to the family against a refund voucher. OUT.
   *   reversal    — the line that undoes another, when the receipt behind it
   *                 was cancelled or bounced. EITHER, facing whichever way the
   *                 line it reverses did not.
   *   adjustment  — a correction somebody made by hand, with a reason. EITHER.
   */
  kind           text not null
                 check (kind in ('deposit', 'overpayment', 'fee_payment',
                                 'payout', 'reversal', 'adjustment')),

  amount         numeric(12, 2) not null check (amount > 0),

  /**
   * The year the movement happened in — not the year the money is for.
   *
   * A wallet does not belong to a session (see the table above), but every
   * movement happened on a particular day inside one, and the year-end review
   * is the question "what moved while this year was open, and what is left now
   * that it is closing". Nullable because a school with no session configured
   * still has to be able to take money.
   */
  academic_session_id uuid references public.academic_sessions(id) on delete set null,

  /**
   * The receipt this line came off.
   *
   * `on delete restrict` rather than cascade, and it costs nothing: a receipt
   * is never deleted in this product (0126) — it is cancelled, which is an
   * update, and which posts a reversal below rather than removing anything.
   * The restrict is there to make that a rule rather than a habit.
   */
  receipt_id     uuid references public.fee_receipts(id) on delete restrict,

  /** The voucher this line was paid out against. */
  refund_id      uuid references public.fee_refunds(id) on delete restrict,

  /** The line this one undoes. Set on reversals, null everywhere else. */
  reverses_id    uuid references public.student_wallet_entries(id) on delete restrict,

  /**
   * What the office would say about this line if asked.
   *
   * Required on an adjustment — a balance that moved by hand with nobody's
   * sentence on it is the state this whole table exists to prevent — and
   * optional elsewhere, where the receipt or the voucher already says it.
   */
  note           text,

  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),

  /**
   * The four kinds that can only go one way, stated so a mis-posted line is
   * refused rather than quietly halving somebody's balance.
   */
  constraint student_wallet_entries_direction_agrees
    check (
      (kind in ('deposit', 'overpayment') and direction = 'in')
      or (kind in ('fee_payment', 'payout') and direction = 'out')
      or kind in ('reversal', 'adjustment')
    ),

  constraint student_wallet_entries_reversal_points_somewhere
    check ((kind = 'reversal') = (reverses_id is not null)),

  constraint student_wallet_entries_adjustment_explains_itself
    check (kind <> 'adjustment' or length(btrim(coalesce(note, ''))) >= 10)
);

-- The passbook, in the order it is read: newest first, one wallet at a time.
create index if not exists idx_wallet_entries_book
  on public.student_wallet_entries (wallet_id, created_at desc);

-- "Has this receipt already been reversed?" — asked by the strike trigger on
-- every cancellation, and by nothing else.
create index if not exists idx_wallet_entries_receipt
  on public.student_wallet_entries (receipt_id)
  where receipt_id is not null;

create index if not exists idx_wallet_entries_refund
  on public.student_wallet_entries (refund_id)
  where refund_id is not null;

-- One reversal per line. Two clerks cancelling the same receipt in the same
-- second would otherwise post two reversals and take the money out twice.
create unique index if not exists uq_wallet_entries_reversal
  on public.student_wallet_entries (reverses_id)
  where reverses_id is not null;

create index if not exists idx_wallet_entries_school
  on public.student_wallet_entries (school_id, created_at desc);

comment on table public.student_wallet_entries is
  'The passbook. Append-only: a line is never edited or removed, and undoing '
  'one means posting a reversal that faces the other way and points at it. '
  'See 0281.';


/* -------------------------------------------------------------------------- */
/* 3. A line, once written, stands                                            */
/* -------------------------------------------------------------------------- */

/**
 * Append-only, enforced rather than agreed.
 *
 * `note` is the one thing that may still be corrected — a clerk who typed the
 * wrong sentence about the right money should not have to reverse a real
 * movement to fix a spelling — and nothing that bears on the balance may move
 * at all. Everything else is refused by name, so the failure says which column
 * somebody tried to change rather than "update not allowed".
 */
create or replace function public.guard_wallet_entry_immutable()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    /*
     * The tenant purge, and nothing else — 0126's hatch, on 0126's reasoning.
     * A school being removed has to go all the way, and a passbook that
     * outlived its school would be rows nobody can read pointing at students
     * who no longer exist. Transaction-local by construction: a
     * `set_config(..., true)` cannot outlive the statement that set it.
     */
    if coalesce(current_setting('app.purge_tenant', true), '') = 'on' then
      return old;
    end if;

    raise exception
      'A passbook line is never removed. Reverse it — the reversal is the record.'
      using errcode = 'check_violation';
  end if;

  if new.wallet_id   is distinct from old.wallet_id
     or new.direction is distinct from old.direction
     or new.kind      is distinct from old.kind
     or new.amount    is distinct from old.amount
     or new.receipt_id  is distinct from old.receipt_id
     or new.refund_id   is distinct from old.refund_id
     or new.reverses_id is distinct from old.reverses_id then
    raise exception
      'A passbook line cannot be rewritten. Post a reversal or an adjustment instead.'
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

revoke all on function public.guard_wallet_entry_immutable() from public, anon;

drop trigger if exists trg_wallet_entry_immutable on public.student_wallet_entries;
create trigger trg_wallet_entry_immutable
  before update or delete on public.student_wallet_entries
  for each row execute function public.guard_wallet_entry_immutable();


/**
 * The row lock, taken before the line is written.
 *
 * `fee_instruments` (0279) makes the same argument at more length and it is the
 * same argument: two clerks paying out of one wallet at two windows are
 * serialised HERE, in the BEFORE trigger, so that the recompute which follows
 * runs on a snapshot already containing whichever of them went first — and
 * refuses the second. Locking only in the AFTER trigger would leave a window in
 * which both had passed their check and neither had written.
 *
 * A closed wallet is refused here too, which is the other thing that must be
 * decided under the lock: closing and spending race exactly as two spends do.
 */
create or replace function public.check_wallet_entry()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  w public.student_fee_wallets;
begin
  select * into w
    from public.student_fee_wallets
   where id = new.wallet_id
     for update;

  if not found then
    raise exception 'That wallet no longer exists.' using errcode = 'check_violation';
  end if;

  if w.school_id <> new.school_id then
    raise exception 'That wallet belongs to another school.' using errcode = 'check_violation';
  end if;

  /*
   * A reversal is exempt.
   *
   * Closing a wallet must not be able to strand a cancellation: a school that
   * closed a wallet on Friday and cancelled Thursday's deposit on Monday would
   * otherwise be unable to take the credit back off it, and the balance would
   * stand on money the school has said it never received.
   */
  if w.closed_at is not null and new.kind <> 'reversal' then
    raise exception
      'That wallet was closed — %. Nothing more goes in or out of it.',
      coalesce(w.close_reason, 'no reason recorded')
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

revoke all on function public.check_wallet_entry() from public, anon;

drop trigger if exists trg_wallet_entry_check on public.student_wallet_entries;
create trigger trg_wallet_entry_check before insert on public.student_wallet_entries
  for each row execute function public.check_wallet_entry();


/**
 * The balance, recomputed from the passbook every time a line is posted.
 *
 * Recomputed and not incremented, for `sync_fee_instrument_use`'s reason: there
 * is no sequence of events — a deposit, a spend, a cancellation, a reversal of
 * that cancellation — after which the stored figure and the lines disagree. An
 * incrementing counter is correct only if every path that writes a line
 * remembers to adjust it, and the paths that write lines here are four
 * triggers, an action and whatever gets written next year.
 *
 * The overdraw is refused with a sentence naming both figures, because the
 * clerk who hits it is standing in front of somebody who believes they have
 * more credit than they do.
 */
create or replace function public.sync_student_wallet()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_wallet uuid := coalesce(new.wallet_id, old.wallet_id);
  v_in     numeric(12, 2);
  v_out    numeric(12, 2);
begin
  select coalesce(sum(e.amount) filter (where e.direction = 'in'), 0),
         coalesce(sum(e.amount) filter (where e.direction = 'out'), 0)
    into v_in, v_out
    from public.student_wallet_entries e
   where e.wallet_id = v_wallet;

  if v_out > v_in then
    raise exception
      'This wallet holds % and % is being taken out of it.',
      to_char(v_in - (v_out - new.amount), 'FM999999990.00'),
      to_char(new.amount, 'FM999999990.00')
      using errcode = 'check_violation';
  end if;

  update public.student_fee_wallets
     set credited_amount = v_in,
         debited_amount  = v_out
   where id = v_wallet;

  return null;
end $$;

revoke all on function public.sync_student_wallet() from public, anon;

drop trigger if exists trg_wallet_entry_sync on public.student_wallet_entries;
create trigger trg_wallet_entry_sync
  after insert on public.student_wallet_entries
  for each row execute function public.sync_student_wallet();


/* -------------------------------------------------------------------------- */
/* 4. Finding — or opening — a child's wallet                                 */
/* -------------------------------------------------------------------------- */

/**
 * The wallet for a student, opened if this is the first money.
 *
 * A function rather than "the application inserts one first", because three
 * triggers and two server actions all need the same answer and two of them run
 * inside a statement that has already started. `on conflict` makes it safe for
 * two windows to ask at once.
 *
 * `security definer` so it can open a wallet from inside a trigger fired by a
 * clerk whose grant is on `fees` rather than on this table by name. The RLS
 * that decides whether they may take the payment at all has already run on
 * `fee_receipts` by the time this is reached.
 */
create or replace function public.student_wallet_id(
  p_school  uuid,
  p_student uuid,
  p_actor   uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
begin
  select id into v_id
    from public.student_fee_wallets
   where student_id = p_student;

  if v_id is not null then
    return v_id;
  end if;

  insert into public.student_fee_wallets (school_id, student_id, created_by)
  values (p_school, p_student, p_actor)
  on conflict (student_id) do update set updated_at = now()
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.student_wallet_id(uuid, uuid, uuid) from public, anon;
grant execute on function public.student_wallet_id(uuid, uuid, uuid) to authenticated;

comment on function public.student_wallet_id(uuid, uuid, uuid) is
  'The student''s wallet, opened on first use. Idempotent under concurrency. '
  'See 0281.';


/* -------------------------------------------------------------------------- */
/* 5. The receipt side                                                        */
/* -------------------------------------------------------------------------- */

/**
 * `wallet` joins the modes.
 *
 * Widened by rewriting the list, with the same do-block 0065 used to prove
 * nothing was dropped on the way — that is exactly how an existing value
 * disappears by accident.
 */
alter table public.fee_receipts drop constraint if exists fee_receipts_payment_mode_check;

alter table public.fee_receipts
  add constraint fee_receipts_payment_mode_check
  check (payment_mode in ('cash', 'cheque', 'dd', 'challan', 'online',
                          'card', 'qr', 'other', 'wallet'));

comment on column public.fee_receipts.payment_mode is
  'How the money arrived. `challan` means it was paid at a bank against a slip '
  'this system issued — see fee_challans.settled_receipt_id. `wallet` means no '
  'money arrived at all: the fee was settled out of a balance the school was '
  'already holding, banked on the day it was deposited (0281). A wallet receipt '
  'must therefore be left OUT of any figure that answers "what came in today".';

alter table public.fee_receipts
  add column if not exists wallet_credit numeric(12, 2) not null default 0;

comment on column public.fee_receipts.wallet_credit is
  'How much of this receipt the school is HOLDING rather than earning (0281). '
  'Equal to `amount` on a pure wallet deposit, a part of it when a clerk parks '
  'the change off an ordinary payment, and zero on every other receipt — which '
  'is every row written before 0281. Fee income is sum(amount - wallet_credit); '
  'the day book still counts `amount`, because that is what reached the drawer.';

alter table public.fee_receipts
  drop constraint if exists fee_receipts_wallet_credit_range;

alter table public.fee_receipts
  add constraint fee_receipts_wallet_credit_range
  check (wallet_credit >= 0 and wallet_credit <= amount);

/**
 * A wallet receipt holds nothing back, banks nowhere, and pools with nothing.
 *
 * All three say the same thing from different directions: no money arrived.
 * Parking part of a payment that was itself made out of the balance would move
 * money from a wallet to the same wallet and report it twice; naming a bank
 * account would put a deposit slip in front of a clerk for cash that is not
 * there; drawing on a pooled cheque would spend a cheque leaf that this
 * payment never touched.
 */
alter table public.fee_receipts
  drop constraint if exists fee_receipts_wallet_mode_is_not_cash;

alter table public.fee_receipts
  add constraint fee_receipts_wallet_mode_is_not_cash
  check (
    payment_mode <> 'wallet'
    or (wallet_credit = 0 and bank_account_id is null and instrument_id is null)
  );

create index if not exists idx_fee_receipts_wallet_credit
  on public.fee_receipts (school_id, created_at desc)
  where wallet_credit > 0;


/**
 * What a receipt does to the wallet, posted from the receipt itself.
 *
 * Four cases, and the trigger is the only thing that writes a `deposit`,
 * `overpayment` or `fee_payment` line anywhere in the product:
 *
 *   INSERT with wallet_credit > 0     the school is holding this much. IN.
 *                                     `deposit` when it is the whole receipt,
 *                                     `overpayment` when it is the change off
 *                                     an ordinary payment — a distinction the
 *                                     passbook needs and nobody has to type.
 *   INSERT in `wallet` mode           the balance paid this fee. OUT.
 *   cancelled / bounced               every line off this receipt is reversed.
 *   un-cancelled                      the reversals are themselves reversed.
 *
 * The last two are the same loop run in opposite directions, which is why they
 * are one function: a cancellation that reversed a deposit and a restore that
 * did not re-post it would be a family's money disappearing on a round trip.
 *
 * A reversal is posted for the OTHER direction, so a cancelled spend hands the
 * balance back and a cancelled deposit takes it away. The second of those can
 * fail — the money may already be spent — and failing is correct: the school
 * cannot un-receive money a family has already had the benefit of. The sentence
 * `sync_student_wallet` raises says so with both figures in it.
 */
create or replace function public.sync_wallet_from_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_wallet uuid;
  e        record;
begin
  if tg_op = 'INSERT' then
    if new.student_id is null then
      /*
       * An enquiry receipt. An applicant is not a student yet and has no
       * wallet; the constraint below refuses the combination outright so this
       * branch is unreachable from a well-formed row, and it is here so that a
       * future admission-side wallet is a decision somebody makes rather than
       * something that starts happening.
       */
      return null;
    end if;

    if new.wallet_credit > 0 then
      v_wallet := public.student_wallet_id(new.school_id, new.student_id, new.created_by);

      insert into public.student_wallet_entries
        (school_id, wallet_id, direction, kind, amount,
         academic_session_id, receipt_id, created_by)
      values (new.school_id, v_wallet, 'in',
              case when new.wallet_credit = new.amount then 'deposit' else 'overpayment' end,
              new.wallet_credit, new.academic_session_id, new.id, new.created_by);
    end if;

    if new.payment_mode = 'wallet' then
      v_wallet := public.student_wallet_id(new.school_id, new.student_id, new.created_by);

      insert into public.student_wallet_entries
        (school_id, wallet_id, direction, kind, amount,
         academic_session_id, receipt_id, created_by)
      values (new.school_id, v_wallet, 'out', 'fee_payment',
              new.amount, new.academic_session_id, new.id, new.created_by);
    end if;

    return null;
  end if;

  /* ---- Cancelled, or bounced ------------------------------------------- */
  if old.deleted_at is null and new.deleted_at is not null then
    for e in
      select en.*
        from public.student_wallet_entries en
       where en.receipt_id = new.id
         and en.kind <> 'reversal'
         and not exists (
           select 1 from public.student_wallet_entries r where r.reverses_id = en.id
         )
    loop
      insert into public.student_wallet_entries
        (school_id, wallet_id, direction, kind, amount,
         academic_session_id, receipt_id, reverses_id, created_by, note)
      values (e.school_id, e.wallet_id,
              case when e.direction = 'in' then 'out' else 'in' end,
              'reversal', e.amount, e.academic_session_id, new.id, e.id,
              new.deleted_by,
              'Receipt ' || coalesce(new.receipt_no, '') || ' cancelled');
    end loop;

    return null;
  end if;

  /* ---- Un-cancelled ----------------------------------------------------- */
  if old.deleted_at is not null and new.deleted_at is null then
    for e in
      select en.*
        from public.student_wallet_entries en
       where en.receipt_id = new.id
         and en.kind = 'reversal'
         and not exists (
           select 1 from public.student_wallet_entries r where r.reverses_id = en.id
         )
    loop
      insert into public.student_wallet_entries
        (school_id, wallet_id, direction, kind, amount,
         academic_session_id, receipt_id, reverses_id, created_by, note)
      values (e.school_id, e.wallet_id,
              case when e.direction = 'in' then 'out' else 'in' end,
              'reversal', e.amount, e.academic_session_id, new.id, e.id,
              auth.uid(),
              'Receipt ' || coalesce(new.receipt_no, '') || ' reinstated');
    end loop;
  end if;

  return null;
end $$;

revoke all on function public.sync_wallet_from_receipt() from public, anon;

drop trigger if exists trg_receipt_wallet on public.fee_receipts;
create trigger trg_receipt_wallet
  after insert or update of deleted_at on public.fee_receipts
  for each row execute function public.sync_wallet_from_receipt();


/**
 * The money-bearing columns of a receipt that has moved a wallet are frozen.
 *
 * The passbook line was posted FROM `amount` and `wallet_credit`. Editing
 * either afterwards would leave a balance built on a figure that is no longer
 * on the receipt it cites, and the passbook would be arithmetic nobody could
 * reproduce. Cancelling is the way to undo a receipt, and it posts a reversal.
 */
create or replace function public.guard_receipt_wallet_columns()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.amount is not distinct from old.amount
     and new.wallet_credit is not distinct from old.wallet_credit
     and new.payment_mode is not distinct from old.payment_mode then
    return new;
  end if;

  if exists (select 1 from public.student_wallet_entries e where e.receipt_id = new.id) then
    raise exception
      'Receipt % has moved a fee wallet, so its amount and mode cannot be changed. Cancel it — the reversal is the record.',
      coalesce(new.receipt_no, '')
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

revoke all on function public.guard_receipt_wallet_columns() from public, anon;

drop trigger if exists trg_receipt_wallet_frozen on public.fee_receipts;
create trigger trg_receipt_wallet_frozen
  before update of amount, wallet_credit, payment_mode on public.fee_receipts
  for each row execute function public.guard_receipt_wallet_columns();


/**
 * An enquiry cannot hold a balance.
 *
 * `fee_receipts` serves two counters — admission fees from applicants (0006)
 * and student fees — and an applicant has no student row to hang a wallet on.
 * Refused rather than ignored, so a school that wants applicant credit gets a
 * sentence instead of a receipt that silently loses the money.
 */
alter table public.fee_receipts
  drop constraint if exists fee_receipts_wallet_needs_student;

alter table public.fee_receipts
  add constraint fee_receipts_wallet_needs_student
  check (student_id is not null or (wallet_credit = 0 and payment_mode <> 'wallet'));


/* -------------------------------------------------------------------------- */
/* 6. Paying it back                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A payout is a refund, and deliberately so.
 *
 * Everything a school needs around money leaving the building already exists on
 * `fee_refunds` and was built carefully: the voucher number, the reason floor,
 * the approval bands (0280), the register, the printed reversal note, the
 * four-eyes rule. A second "wallet payout" table would be a second register
 * where half the money going out is invisible to the first, and an approver
 * would have to learn which of two screens holds the thing they are deciding.
 *
 * What differs is what it is drawn against. An ordinary refund names a receipt,
 * because it gives back part of a specific collection and un-settles specific
 * instalments. A payout names the WALLET: the money it returns was never
 * attached to an instalment — that is the entire point of it — and forcing it
 * onto whichever deposit receipt happened to still have room would make the
 * voucher cite a document that has nothing to do with the sum on it.
 */
alter table public.fee_refunds
  add column if not exists wallet_id uuid references public.student_fee_wallets(id) on delete restrict;

comment on column public.fee_refunds.wallet_id is
  'The wallet this voucher pays out of (0281). Exactly one of wallet_id and '
  'receipt_id is set: a refund gives back part of a collection, a payout gives '
  'back a balance that was never attached to one.';

alter table public.fee_refunds alter column receipt_id drop not null;

alter table public.fee_refunds
  drop constraint if exists fee_refunds_drawn_against_one_thing;

alter table public.fee_refunds
  add constraint fee_refunds_drawn_against_one_thing
  check ((receipt_id is not null) <> (wallet_id is not null));

create index if not exists idx_refunds_wallet
  on public.fee_refunds (wallet_id)
  where wallet_id is not null;


/**
 * Never more than the school is holding.
 *
 * `check_refund_total` (0067) already says this about a receipt. The wallet
 * needs the same sentence and cannot use the same arithmetic, because the two
 * are stated against different figures:
 *
 *   a receipt's ceiling is fixed — what it collected, once, forever
 *   a wallet's ceiling moves     — it is spent, topped up and paid out of
 *
 * An APPROVED payout has already been posted to the passbook by
 * `post_wallet_payout` below, so it is inside `balance_amount` and must not be
 * counted twice. A PENDING one has not, and it is a claim: the money is spoken
 * for and a second clerk must not be able to promise it as well. So the
 * headroom is the balance less what is pending — which is also exactly the
 * figure the payout dialog shows.
 */
create or replace function public.check_refund_total()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_claimed numeric(12, 2);
  v_amount  numeric(12, 2);
  v_dead    timestamptz;
  v_balance numeric(12, 2);
begin
  /*
   * Neither, said in a sentence.
   *
   * `fee_refunds_drawn_against_one_thing` refuses this too, and it is the rule.
   * But a BEFORE trigger runs ahead of a table check, so without this branch the
   * message a caller actually receives is "That receipt does not exist" about a
   * receipt they never named — which sends whoever reads the log looking for a
   * missing row rather than a missing column.
   */
  if new.receipt_id is null and new.wallet_id is null then
    raise exception
      'A voucher gives back part of a receipt or a balance out of a wallet. This one names neither.';
  end if;

  if new.wallet_id is not null then
    select w.balance_amount into v_balance
      from public.student_fee_wallets w
     where w.id = new.wallet_id;

    if v_balance is null then
      raise exception 'That wallet does not exist.';
    end if;

    select coalesce(sum(f.amount), 0) into v_claimed
      from public.fee_refunds f
     where f.wallet_id = new.wallet_id
       and f.status = 'pending'
       and f.id <> new.id;

    /*
     * Checked on the way IN and on the way to approval, not on a refusal: a
     * rejected voucher releases its claim, and refusing one must not be
     * blocked by a balance that has moved since it was raised.
     */
    if new.status in ('pending', 'approved') and v_claimed + new.amount > v_balance then
      raise exception
        'This wallet holds %, % is already waiting to be paid out of it, so % cannot be returned.',
        to_char(v_balance, 'FM999999990.00'),
        to_char(v_claimed, 'FM999999990.00'),
        to_char(new.amount, 'FM999999990.00');
    end if;

    return new;
  end if;

  select r.amount, r.deleted_at into v_amount, v_dead
    from public.fee_receipts r
   where r.id = new.receipt_id;

  if v_amount is null then
    raise exception 'That receipt does not exist.';
  end if;

  if v_dead is not null then
    raise exception
      'Receipt has been cancelled, so there is nothing to refund — cancelling already reversed it.';
  end if;

  select coalesce(sum(f.amount), 0) into v_claimed
    from public.fee_refunds f
   where f.receipt_id = new.receipt_id
     and f.status in ('pending', 'approved')
     and f.id <> new.id;

  if v_claimed + new.amount > v_amount then
    raise exception
      'That receipt collected % and % is already claimed against it, so % cannot be refunded.',
      v_amount, v_claimed, new.amount;
  end if;

  return new;
end $$;


/**
 * The money leaves the wallet when — and only when — somebody has agreed it may.
 *
 * Not when the voucher is raised. A pending payout is a request, and a family
 * whose balance dropped the moment a clerk started a form would be shown a
 * figure the school has not agreed to. The claim above is what stops the same
 * money being promised twice in the meantime.
 *
 * A payout raised on a school with no approval band is written `approved` as it
 * is typed (see `requestFeeRefund`), and the INSERT branch here catches exactly
 * that case — otherwise the commonest payout in the product would post nothing.
 */
create or replace function public.post_wallet_payout()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.wallet_id is null or new.status <> 'approved' then
    return null;
  end if;

  if tg_op = 'UPDATE' and old.status = 'approved' then
    return null;
  end if;

  insert into public.student_wallet_entries
    (school_id, wallet_id, direction, kind, amount,
     academic_session_id, refund_id, created_by, note)
  values (new.school_id, new.wallet_id, 'out', 'payout', new.amount,
          new.academic_session_id, new.id, coalesce(new.decided_by, new.requested_by),
          'Voucher ' || coalesce(new.refund_no, ''));

  return null;
end $$;

revoke all on function public.post_wallet_payout() from public, anon;

drop trigger if exists trg_refund_wallet_payout on public.fee_refunds;
create trigger trg_refund_wallet_payout
  after insert or update of status on public.fee_refunds
  for each row execute function public.post_wallet_payout();


/**
 * A payout un-settles nothing, so it carries no allocation lines.
 *
 * An ordinary refund says which instalments it reopens, because the money it
 * returns had settled them. Wallet money settled nothing — it was being held —
 * so a line against a payout would reopen a due that was never paid, and the
 * family's card would show a debt nobody owes.
 */
create or replace function public.guard_wallet_refund_allocation()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.fee_refunds f
     where f.id = new.refund_id and f.wallet_id is not null
  ) then
    raise exception
      'A wallet payout returns money that was never attached to an instalment, so it cannot reopen one.'
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

revoke all on function public.guard_wallet_refund_allocation() from public, anon;

drop trigger if exists trg_refund_alloc_wallet on public.fee_refund_allocations;
create trigger trg_refund_alloc_wallet
  before insert on public.fee_refund_allocations
  for each row execute function public.guard_wallet_refund_allocation();


/* -------------------------------------------------------------------------- */
/* 7. RLS                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Read and written under `fees`, like every other table in the module.
 *
 * Not under a grant of its own. The person who holds a family's money is the
 * person at the counter, and a wallet nobody at the counter could read would be
 * a balance the clerk could not quote to the parent asking about it.
 */
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('student_fee_wallets', 'fees',
   'Money the school is holding on a student''s behalf.', true),
  ('student_wallet_entries', 'fees',
   'The wallet passbook — every movement, append-only.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('student_fee_wallets',   'fees');
select public.apply_tenant_rls('student_wallet_entries', 'fees');


/* -------------------------------------------------------------------------- */
/* 8. Verification                                                            */
/*                                                                            */
/* Exercised, not read back from the catalogue: every rule below is one a      */
/* do-block checking `information_schema` would pass while the trigger sat     */
/* there doing nothing.                                                       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_student  uuid;
  v_other    uuid;
  v_wallet   uuid;
  v_deposit  uuid;
  v_spend    uuid;
  v_refund   uuid;
  v_balance  numeric(12, 2);
  v_lines    int;
begin
  insert into public.schools (name, code)
  values ('ZZ 0281 probe', 'ZZ0281') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0281', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0281 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0281', 'active') returning id into v_student;

  /* ---- A deposit opens a wallet and credits it ------------------------- */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_student, v_class, 'Fee wallet deposit', 10000,
          'cash', 10000)
  returning id into v_deposit;

  select id, balance_amount into v_wallet, v_balance
    from public.student_fee_wallets where student_id = v_student;

  if v_wallet is null then
    raise exception '0281: a deposit did not open a wallet';
  end if;

  if v_balance <> 10000 then
    raise exception '0281: a 10000 deposit left a balance of %', v_balance;
  end if;

  if not exists (
    select 1 from public.student_wallet_entries
     where receipt_id = v_deposit and kind = 'deposit' and direction = 'in'
  ) then
    raise exception '0281: the deposit was not narrated as a deposit';
  end if;

  /* ---- Parked change is an overpayment, not a deposit ------------------ */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_student, v_class, 'Term 1', 5000, 'cash', 1400);

  if not exists (
    select 1 from public.student_wallet_entries
     where kind = 'overpayment' and amount = 1400 and wallet_id = v_wallet
  ) then
    raise exception '0281: parked change was not narrated as an overpayment';
  end if;

  if (select balance_amount from public.student_fee_wallets where id = v_wallet) <> 11400 then
    raise exception '0281: the parked change did not reach the balance';
  end if;

  /* ---- Spending it debits the wallet ----------------------------------- */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, 'Term 2', 4000, 'wallet')
  returning id into v_spend;

  if (select balance_amount from public.student_fee_wallets where id = v_wallet) <> 7400 then
    raise exception '0281: spending 4000 out of 11400 did not leave 7400';
  end if;

  /* ---- And cannot spend what is not there ------------------------------ */
  begin
    insert into public.fee_receipts
      (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
    values (v_school, v_session, v_student, v_class, 'Term 3', 99999, 'wallet');
    raise exception '0281: a wallet was overdrawn';
  exception when check_violation then null;
  end;

  /* ---- A wallet receipt banks nowhere ---------------------------------- */
  begin
    insert into public.fee_receipts
      (school_id, academic_session_id, student_id, class_id, fee_for, amount,
       payment_mode, wallet_credit)
    values (v_school, v_session, v_student, v_class, 'Term 3', 100, 'wallet', 100);
    raise exception '0281: a wallet receipt was allowed to park its own money';
  exception when check_violation then null;
  end;

  /* ---- Cancelling a spend hands the money back ------------------------- */
  update public.fee_receipts set deleted_at = now() where id = v_spend;

  if (select balance_amount from public.student_fee_wallets where id = v_wallet) <> 11400 then
    raise exception '0281: cancelling a wallet payment did not restore the balance';
  end if;

  select count(*) into v_lines
    from public.student_wallet_entries where receipt_id = v_spend;

  if v_lines <> 2 then
    raise exception '0281: a cancelled spend left % passbook lines, not 2', v_lines;
  end if;

  -- Cancelling twice must not reverse twice. The update is a no-op on
  -- `deleted_at`, so the trigger's branch does not fire at all.
  update public.fee_receipts set remark = 'again' where id = v_spend;

  if (select balance_amount from public.student_fee_wallets where id = v_wallet) <> 11400 then
    raise exception '0281: a second update reversed the same receipt twice';
  end if;

  /* ---- A passbook line is never rewritten or removed ------------------- */
  begin
    update public.student_wallet_entries set amount = 1 where wallet_id = v_wallet;
    raise exception '0281: a passbook line was rewritten';
  exception when check_violation then null;
  end;

  begin
    delete from public.student_wallet_entries where wallet_id = v_wallet;
    raise exception '0281: a passbook line was deleted';
  exception when check_violation then null;
  end;

  /* ---- A receipt that moved a wallet is frozen ------------------------- */
  begin
    update public.fee_receipts set amount = 20000 where id = v_deposit;
    raise exception '0281: a wallet receipt had its amount rewritten';
  exception when check_violation then null;
  end;

  /* ---- Cancelling a deposit whose money is spent is refused ------------ */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, 'Term 2 again', 11000, 'wallet');

  begin
    update public.fee_receipts set deleted_at = now() where id = v_deposit;
    raise exception '0281: a spent deposit was cancelled, leaving a negative balance';
  exception when check_violation then null;
  end;

  /* ---- The payout ------------------------------------------------------ */
  insert into public.fee_refunds
    (school_id, academic_session_id, student_id, class_id, wallet_id,
     amount, reason, mode, status)
  values (v_school, v_session, v_student, v_class, v_wallet,
          400, 'the child has left in October', 'cash', 'approved')
  returning id into v_refund;

  if (select balance_amount from public.student_fee_wallets where id = v_wallet) <> 0 then
    raise exception '0281: an approved payout did not leave the wallet';
  end if;

  -- And never more than is held.
  begin
    insert into public.fee_refunds
      (school_id, academic_session_id, student_id, class_id, wallet_id,
       amount, reason, mode, status)
    values (v_school, v_session, v_student, v_class, v_wallet,
            100, 'paying out an empty wallet', 'cash', 'pending');
    raise exception '0281: an empty wallet was paid out of';
  exception when raise_exception then null;
  end;

  -- A payout reopens nothing.
  begin
    insert into public.fee_refund_allocations (school_id, refund_id, fee_type_id, amount)
    values (v_school, v_refund, gen_random_uuid(), 100);
    raise exception '0281: a payout was allowed to reopen an instalment';
  exception when check_violation or foreign_key_violation then null;
  end;

  /* ---- A voucher names a receipt or a wallet, never both nor neither --- */
  begin
    insert into public.fee_refunds
      (school_id, academic_session_id, student_id, class_id,
       amount, reason, mode, status)
    values (v_school, v_session, v_student, v_class,
            100, 'drawn against nothing at all', 'cash', 'pending');
    raise exception '0281: a voucher was drawn against neither a receipt nor a wallet';
  exception when raise_exception then null;
  end;

  /* ---- An applicant cannot hold a balance ------------------------------ */
  begin
    insert into public.fee_receipts
      (school_id, academic_session_id, class_id, enquiry_id, fee_for, amount,
       payment_mode, wallet_credit)
    values (v_school, v_session, v_class, gen_random_uuid(), 'Application Fee',
            500, 'cash', 500);
    raise exception '0281: an enquiry receipt held a wallet credit';
  exception when check_violation or foreign_key_violation then null;
  end;

  /* ---- A closed wallet takes nothing more ------------------------------ */
  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0281b', 'active') returning id into v_other;

  perform public.student_wallet_id(v_school, v_other, null);

  update public.student_fee_wallets
     set closed_at = now(), close_reason = 'the family has left and been settled'
   where student_id = v_other;

  begin
    insert into public.fee_receipts
      (school_id, academic_session_id, student_id, class_id, fee_for, amount,
       payment_mode, wallet_credit)
    values (v_school, v_session, v_other, v_class, 'Fee wallet deposit', 100, 'cash', 100);
    raise exception '0281: a closed wallet took a deposit';
  exception when check_violation then null;
  end;

  -- Closed without a reason is refused outright.
  begin
    update public.student_fee_wallets
       set closed_at = now(), close_reason = null
     where student_id = v_student;
    raise exception '0281: a wallet was closed with nobody''s reason on it';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
