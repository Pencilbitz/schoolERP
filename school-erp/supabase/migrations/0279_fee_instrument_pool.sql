-- =============================================================================
-- 0279 — ONE CHEQUE, SEVERAL CHILDREN. THE RECONCILIATION NUMBER.
--
-- ── The thing the counter cannot do today ──────────────────────────────────
-- A parent with three children at the school writes ONE cheque for ₹45,000 and
-- hands it over. The counter can only take it as three receipts, and each of
-- those receipts records the same cheque number as though it were a separate
-- cheque. Nothing anywhere says the three are one instrument. So:
--
--   • `validate_reference` — the school's own "no reference twice" rule —
--     refuses the second child outright, because cheque 004417 is already on a
--     live receipt. The clerk's workaround is to turn the rule off, or to type
--     004417-A, and both destroy the thing the rule existed for.
--   • The bank statement shows ONE debit of ₹45,000 and the receipt book shows
--     three credits that look like three cheques. Reconciling them is done on
--     paper, from memory, by whoever remembers the family.
--   • Nothing knows how much of the cheque is still unspent. A parent saying
--     "put the rest on my daughter's transport" is answered by adding up the
--     receipts by hand and hoping none was missed.
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- The instrument becomes a row of its own — the thing the school is holding —
-- and receipts are drawn against it. It carries its own number, the
-- RECONCILIATION NUMBER, issued from the school's own numbering (see part 1) so
-- it looks like every other number the office quotes. The first child's payment
-- opens it at the cheque's FACE VALUE; each receipt draws the balance down; the
-- next child is taken by picking the reco number rather than retyping the
-- cheque.
--
-- ── Why the instrument is a row and not a column on the first receipt ──────
-- Because "the first receipt" is not a fact about a cheque, it is an accident
-- of which child was in the queue first. Cancelling that receipt would take the
-- cheque with it and orphan the other two. A cheque is one thing the school
-- holds, several receipts point at it, and it outlives any of them — which is a
-- table.
--
-- ── Why the balance is stored and not derived ──────────────────────────────
-- Two clerks at two windows can draw on the same cheque in the same second, and
-- a balance computed per query cannot refuse the second of them. `utilised_
-- amount` is recomputed — not incremented — by a trigger on `fee_receipts`
-- under a row lock on the instrument, so the two are serialised and the sum can
-- never drift from the receipts it came from. `balance_amount` is generated
-- from it, and `fee_instruments_not_overdrawn` is the backstop that would
-- refuse an overdraw even if every sentence above turned out to be wrong.
--
-- ── Which modes may pool ───────────────────────────────────────────────────
-- Cheque and demand draft, and nothing else. Those are the two instruments a
-- school physically holds one of while owing several receipts against it. Cash
-- is counted per payment; a card swipe, a UPI collect and a bank transfer are
-- each already one transaction per receipt with a reference the bank issued —
-- pooling them would invent a shared thing that does not exist.
--
-- ── What does NOT change ───────────────────────────────────────────────────
-- A cheque taken for one child is still taken exactly as it was: no instrument
-- row, `instrument_id` null, the number and date and bank on the receipt itself
-- as 0278 left them. Pooling is something a clerk asks for at the moment they
-- are holding a cheque that covers more than one child. A school that never
-- does it will never see this.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The reconciliation number joins the school's own numbering              */
/*                                                                            */
/* A school asked to quote "reco number RECO0007" over a phone will want it to */
/* look like the rest of its paperwork, and the one place it says what its     */
/* numbers look like is Fees → Autonumbering. So this is a `number_series`     */
/* doc type like the receipt and the cancellation note, not a counter of its   */
/* own — which is what every number in this product was before 0089 and what   */
/* 0089 exists to stop happening again.                                       */
/* -------------------------------------------------------------------------- */

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission', 'receipt', 'challan', 'refund',
    'cancellation', 'reconciliation',
    'transfer_certificate', 'letter', 'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode',
    'library_transaction', 'library_stock_verification',
    'application_fee'));

-- `RECO` rather than `REC`, which is one letter from `RCP` and would be read as
-- a receipt by the person least able to afford the confusion — the clerk
-- reading a number off a cheque envelope at a window.
--
-- No yearly reset, and no session token, on the receipt series' reasoning: the
-- number's whole job is to be quoted back months later against a bank
-- statement, and a register that restarts every April makes RECO0001 ambiguous
-- across years in exactly the way that matters here.
create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',                   'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',               'APP',            '', 4, 1, 'school',         'never'),
      ('admission',                 'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',                   'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',                   'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',                    'RF',             '', 4, 1, 'school',         'never'),
      ('cancellation',              'CAN',            '', 4, 1, 'school',         'never'),
      ('reconciliation',            'RECO',           '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      ('library_book_code',         'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',         'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',           'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',       'LIB-TXN-',       '', 6, 1, 'school',         'never'),
      ('library_stock_verification','LIB-SV-',        '', 5, 1, 'school',         'never'),
      ('application_fee',           'APF-{session}-', '', 4, 1, 'school',         'yearly')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

revoke all on function public.number_series_defaults(text) from public, anon;
grant execute on function public.number_series_defaults(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 2. The instrument                                                          */
/* -------------------------------------------------------------------------- */

create table if not exists public.fee_instruments (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,

  /**
   * What the office quotes. Stamped by `assign_reco_no` from the school's
   * `reconciliation` series, never written by the application — for the reason
   * 0089 gives about every other number in the product: a number the caller
   * chooses is a number two callers can choose the same value for.
   */
  reco_no         text not null,

  /**
   * Cheque or draft, and nothing else — see the header. Held here and not read
   * off the receipts, because it is a fact about the paper in the drawer and
   * has to be knowable before the first receipt exists.
   */
  payment_mode    text not null
                    check (payment_mode in ('cheque', 'dd')),

  /**
   * The instrument's own three facts, 0278's columns moved up a level.
   *
   * They live here rather than on each receipt because they describe ONE piece
   * of paper: three receipts carrying three copies of "004417 / HDFC /
   * 2026-08-28" are three copies that can disagree, and the one that is wrong
   * is the one the bank will ask about. The receipts still carry them — the
   * trigger in part 4 copies them down — so every query written against
   * `fee_receipts` before today keeps working, but the instrument is the
   * source and the receipt is the copy.
   */
  reference_no    text not null
                    constraint fee_instruments_reference_present
                    check (length(btrim(reference_no)) > 0),
  instrument_date date,
  instrument_bank text,

  /** The school's account it is banked into. The OTHER side from `instrument_bank`. */
  bank_account_id uuid references public.bank_accounts(id) on delete set null,

  /** The face value — what is written on the cheque, not what has been used. */
  amount          numeric(12, 2) not null check (amount > 0),

  /**
   * The sum of every live receipt drawn on it, recomputed by trigger. Never
   * written by the application; see `sync_fee_instrument_use`.
   */
  utilised_amount numeric(12, 2) not null default 0 check (utilised_amount >= 0),

  /**
   * Generated, so "what is left" cannot be a second opinion. This is the figure
   * the counter shows and the figure a draw is checked against, and there is
   * exactly one of it.
   */
  balance_amount  numeric(12, 2) generated always as (amount - utilised_amount) stored,

  /** Whose cheque it is, in words, for the clerk who did not take it. */
  remark          text,

  /**
   * Closed: nothing more may be drawn on it.
   *
   * The two reasons a school closes one are that the cheque came back, and that
   * the family is not going to spend the residue — a ₹200 remainder nobody will
   * ever claim otherwise sits in the picker forever, and a clerk scanning it
   * for "which cheque has money on it" learns to ignore the list. Closing is
   * not cancelling: the receipts already drawn on a closed instrument stand,
   * and cancelling those is the receipt register's job, not this table's.
   */
  closed_at       timestamptz,
  closed_by       uuid references public.profiles(id) on delete set null,
  close_reason    text,

  created_by      uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),

  /**
   * The backstop. `sync_fee_instrument_use` refuses an overdraw in a sentence a
   * clerk can act on; this refuses one in any sentence at all, from an import,
   * a fixture, a future second screen, or a bug in that function.
   */
  constraint fee_instruments_not_overdrawn check (utilised_amount <= amount),

  /**
   * A closed instrument says why. "Closed" with no reason is a balance that
   * vanished from the counter with nobody's name on it, which is the state this
   * whole table exists to stop.
   */
  constraint fee_instruments_closed_has_reason
    check (closed_at is null or length(btrim(coalesce(close_reason, ''))) > 0)
);

-- One reco number per school. Unique rather than a plain index because a
-- duplicate here is two cheques answering to one number, which is the failure
-- the number exists to prevent.
create unique index if not exists uq_fee_instruments_reco_no
  on public.fee_instruments (school_id, reco_no);

-- "Which cheques still have money on them" — the counter's only question, asked
-- on every payment in a poolable mode.
create index if not exists idx_fee_instruments_open
  on public.fee_instruments (school_id, created_at desc)
  where closed_at is null;

-- "Have we already got this cheque?" — asked when a clerk opens a new pool, so
-- the same leaf is not banked twice under two reco numbers.
create index if not exists idx_fee_instruments_reference
  on public.fee_instruments (school_id, payment_mode, reference_no);

comment on table public.fee_instruments is
  'One cheque or draft the school is holding, with its face value and how much '
  'of it has been receipted. Several students'' receipts draw on one row. '
  'Quoted by reco_no, which comes from the school''s reconciliation series. '
  'See 0279.';

comment on column public.fee_instruments.utilised_amount is
  'Sum of live (not cancelled, not bounced) receipts drawn on this instrument. '
  'Maintained by sync_fee_instrument_use — recomputed, never incremented, so it '
  'cannot drift from the receipts it describes.';

drop trigger if exists trg_fee_instruments_touch on public.fee_instruments;
create trigger trg_fee_instruments_touch before update on public.fee_instruments
  for each row execute function public.touch_updated_at();

/**
 * Read and written with the fees page.
 *
 * Not with `settings`, even though the NUMBER's shape is a settings concern:
 * the row is a payment the counter took, and the person who takes payments is
 * the person who has to see what is left on a cheque.
 */
select public.apply_tenant_rls('fee_instruments', 'fees');

/* -------------------------------------------------------------------------- */
/* 3. The number                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Stamped on insert, and a failure here STOPS the insert.
 *
 * Deliberately unlike `assign_cancellation_no`, which swallows its allocator's
 * failure and logs a warning. That is right for a cancellation note: the money
 * has to come off the books whether or not a piece of paper can be numbered.
 * It is wrong here, because the number IS the record — an instrument with no
 * reco number is one nobody can quote at the second window, which is the only
 * thing this row is for.
 */
create or replace function public.assign_reco_no()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reco_no is null or btrim(new.reco_no) = '' then
    new.reco_no := public.next_series_no(new.school_id, 'reconciliation');
  end if;
  return new;
end $$;

revoke all on function public.assign_reco_no() from public, anon;

drop trigger if exists trg_fee_instruments_reco_no on public.fee_instruments;
create trigger trg_fee_instruments_reco_no before insert on public.fee_instruments
  for each row execute function public.assign_reco_no();

comment on function public.assign_reco_no() is
  'Stamps fee_instruments.reco_no from the school''s reconciliation series '
  '(0279). Blocks the insert if it cannot — the number is the record.';

/* -------------------------------------------------------------------------- */
/* 4. The receipt draws on it                                                 */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists instrument_id uuid
    references public.fee_instruments(id) on delete restrict;

comment on column public.fee_receipts.instrument_id is
  'The pooled cheque or draft this receipt was drawn against (0279). Null for '
  'every payment taken as its own instrument, which is nearly all of them. '
  'When set, reference_no, instrument_date and instrument_bank on this row are '
  'copies of the instrument''s and are maintained by trigger.';

create index if not exists idx_fee_receipts_instrument
  on public.fee_receipts (instrument_id)
  where instrument_id is not null;

/**
 * Everything that must be true of a receipt drawn on an instrument, checked
 * where it cannot be skipped.
 *
 * The three instrument facts are COPIED DOWN rather than validated: the
 * application posts what the clerk saw on screen, and if that has drifted from
 * the row — a second clerk corrected the bank name between the page loading and
 * Save being pressed — the row is right and the screen is stale. Copying is
 * also what keeps every existing query working: `reversal-print`, the day book,
 * the deposit slip and the receipt design all read `reference_no` off the
 * receipt and none of them needs to learn about this table.
 *
 * `for update` is taken here, in the BEFORE trigger, and not in the recompute
 * that follows. Two clerks drawing on the same cheque at the same moment are
 * serialised at this line; the second one's recompute then runs on a snapshot
 * that already contains the first one's receipt, and refuses the overdraw.
 * Locking only in the AFTER trigger would leave a window where both had passed
 * their check and neither had written.
 */
create or replace function public.check_fee_receipt_instrument()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v public.fee_instruments;
begin
  if new.instrument_id is null then
    return new;
  end if;

  select * into v
    from public.fee_instruments i
   where i.id = new.instrument_id
     for update;

  if not found then
    raise exception 'That cheque is no longer on file.';
  end if;

  if v.school_id <> new.school_id then
    raise exception 'That cheque belongs to another school.';
  end if;

  if new.payment_mode <> v.payment_mode then
    raise exception 'Reco % is a %, so a receipt against it cannot be taken as %',
      v.reco_no, v.payment_mode, new.payment_mode;
  end if;

  /*
   * Closed is checked on INSERT only. An UPDATE to a receipt that was drawn
   * before the instrument closed — a cancellation, a remark corrected — must
   * still go through, and refusing it would leave a school unable to cancel a
   * receipt because it had tidied the cheque away.
   */
  if tg_op = 'INSERT' and v.closed_at is not null then
    raise exception 'Cheque % (reco %) was closed — %. Nothing more can be drawn on it.',
      v.reference_no, v.reco_no, v.close_reason;
  end if;

  new.reference_no    := v.reference_no;
  new.instrument_date := v.instrument_date;
  new.instrument_bank := v.instrument_bank;

  -- Only when the instrument names one: a pooled cheque with no account on it
  -- leaves the receipt's own answer alone rather than blanking it.
  if v.bank_account_id is not null then
    new.bank_account_id := v.bank_account_id;
  end if;

  return new;
end $$;

revoke all on function public.check_fee_receipt_instrument() from public, anon;

drop trigger if exists trg_fee_receipts_instrument on public.fee_receipts;
create trigger trg_fee_receipts_instrument
  before insert or update of instrument_id, amount, payment_mode on public.fee_receipts
  for each row execute function public.check_fee_receipt_instrument();

/**
 * What is left on the cheque, recomputed from the receipts every time one moves.
 *
 * Recomputed and not incremented, which costs one aggregate per payment and
 * buys the property that matters: there is no sequence of events — a
 * cancellation, a bounce, a restore, a re-cancellation, a receipt moved from
 * one instrument to another — after which the stored figure and the receipts
 * disagree. An incrementing counter is correct only if every path that touches
 * a receipt remembers to adjust it, and 0053, 0179 and 0276 are three such
 * paths written years apart.
 *
 * A cancelled receipt (`deleted_at`) and a bounced one (which sets
 * `deleted_at` too) both stop counting, so the balance returns to the pool the
 * moment the money leaves the books. That is the correct reading: if one child's
 * ₹15,000 receipt off a ₹45,000 cheque is voided, the school is holding a cheque
 * with ₹15,000 more of unspent value on it, and the counter should say so.
 */
create or replace function public.sync_fee_instrument_use()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_id    uuid;
  v_used  numeric(12, 2);
  v_row   public.fee_instruments;
begin
  for v_id in
    select distinct t.id
      from unnest(array[
             case when tg_op <> 'INSERT' then old.instrument_id end,
             case when tg_op <> 'DELETE' then new.instrument_id end
           ]) as t(id)
     where t.id is not null
  loop
    select * into v_row
      from public.fee_instruments i
     where i.id = v_id
       for update;

    if not found then
      continue;
    end if;

    select coalesce(sum(r.amount), 0) into v_used
      from public.fee_receipts r
     where r.instrument_id = v_id
       and r.deleted_at is null;

    if v_used > v_row.amount then
      raise exception
        'Cheque % (reco %) is for ₹%. Receipts against it would come to ₹%, which is ₹% more than the cheque covers. Only ₹% is left on it.',
        v_row.reference_no,
        v_row.reco_no,
        to_char(v_row.amount, 'FM999999999990.00'),
        to_char(v_used, 'FM999999999990.00'),
        to_char(v_used - v_row.amount, 'FM999999999990.00'),
        to_char(v_row.balance_amount, 'FM999999999990.00');
    end if;

    update public.fee_instruments
       set utilised_amount = v_used
     where id = v_id;
  end loop;

  return null;
end $$;

revoke all on function public.sync_fee_instrument_use() from public, anon;

drop trigger if exists trg_fee_receipts_instrument_use on public.fee_receipts;
create trigger trg_fee_receipts_instrument_use
  after insert or delete or update of instrument_id, amount, deleted_at
  on public.fee_receipts
  for each row execute function public.sync_fee_instrument_use();

comment on function public.sync_fee_instrument_use() is
  'Recomputes fee_instruments.utilised_amount from the live receipts drawn on '
  'it, and refuses an overdraw in words a clerk can act on (0279).';

/* -------------------------------------------------------------------------- */
/* 5. Self-verification                                                       */
/*                                                                            */
/* No probe school and no probe rows: everything below is a statement about    */
/* the schema itself, which is what this migration changed. A migration that   */
/* left the series out of the defaults would produce instruments that cannot   */
/* be numbered, and the first anybody would hear of it is a clerk at a window. */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (select 1 from public.number_series_defaults('reconciliation')) then
    raise exception '0279: the reconciliation series has no built-in shape';
  end if;

  -- The constraint has to accept what the defaults offer, or the series can be
  -- previewed and never saved.
  begin
    insert into public.number_series (school_id, doc_type)
    values ('00000000-0000-0000-0000-000000000000', 'reconciliation');
    raise exception '0279: the probe insert should have failed on the school FK';
  exception
    when foreign_key_violation then null;                -- reached the FK: doc_type was accepted
    when check_violation then
      raise exception '0279: number_series still refuses doc_type = reconciliation';
  end;

  if to_regclass('public.fee_instruments') is null then
    raise exception '0279: fee_instruments was not created';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'fee_receipts'
       and column_name = 'instrument_id'
  ) then
    raise exception '0279: fee_receipts.instrument_id is missing';
  end if;
end $$;
