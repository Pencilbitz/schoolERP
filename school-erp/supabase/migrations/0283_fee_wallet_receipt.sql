-- =============================================================================
-- 0283 — THE WALLET DEPOSIT GETS ITS OWN PAPER, AND ITS OWN NUMBER.
--
-- ── What 0281 left as a gap ────────────────────────────────────────────────
-- 0281 made a deposit a `fee_receipts` row, and that was right: money arrives,
-- it reaches the drawer, it is banked, it is counted in the day book. What it
-- did NOT do is give the school anything to hand the parent that says what the
-- money is. The receipt printed was the ordinary fee receipt — a document whose
-- entire layout says "this settles the following instalments" — for a payment
-- that deliberately settles none of them.
--
-- A parent handed that receipt has been told something untrue by a document
-- with the school's name on it, and in nine months, when they come to spend the
-- balance, the only paper they hold says they already paid their fees.
--
-- ── Why the number is a second one, not the receipt's ──────────────────────
-- The deposit keeps its `receipt_no`. It has to: it is a real collection, the
-- day book counts it, the deposit slip lists it, and a receipt book that
-- skipped a number every time somebody left an advance is a receipt book an
-- auditor asks about.
--
-- So the wallet number sits BESIDE it, exactly as `cancellation_no` has since
-- 0276 and for the same reason: two different papers come off one row, each is
-- quoted separately by the office, and one number answering for both is how a
-- register stops reconciling. The wallet receipt prints WAL0007 and quotes
-- RCP0043; the day book goes on showing RCP0043 and knows nothing about this.
--
-- ── Why only a PURE deposit takes one ──────────────────────────────────────
-- A payment that settles ₹3,600 of instalments and holds ₹1,400 back is a fee
-- receipt with a line on it about the change. It is not a deposit, the family
-- is not filing it as one, and issuing a second numbered document for the tail
-- of an ordinary payment would put two papers in a parent's hand for one
-- transaction and burn a number from the wallet book every time a clerk kept a
-- rounding.
--
-- The test is therefore `wallet_credit = amount` — the whole receipt is held —
-- which is precisely what `sync_wallet_from_receipt` already calls a `deposit`
-- rather than an `overpayment`. One definition, two places reading it.
--
-- ── Why a failure here does not block the deposit ──────────────────────────
-- `assign_cancellation_no`'s reasoning, and it applies harder: the money has
-- arrived and the family is standing there. A school whose numbering is
-- misconfigured must still be able to take the deposit; what it loses is the
-- paper, which can be numbered and reprinted later. Compare `assign_reco_no`,
-- which DOES block — there the number is the record and an instrument nobody
-- can quote is useless. Here the record is the receipt and the balance.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The series                                                              */
/* -------------------------------------------------------------------------- */

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission', 'receipt', 'challan', 'refund',
    'cancellation', 'reconciliation', 'wallet_deposit',
    'transfer_certificate', 'letter', 'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode',
    'library_transaction', 'library_stock_verification',
    'application_fee'));

/**
 * `WAL`, no yearly reset, and no session token — the receipt series' reasoning
 * (0089) and the reconciliation number's (0279).
 *
 * A wallet balance outlives the year it was paid in: that is the whole point of
 * not scoping the wallet to a session. A book that restarted every April would
 * make WAL0001 ambiguous across exactly the years a family is most likely to be
 * asking about, because the deposit they are quoting was made in the year
 * BEFORE the one it was spent in.
 *
 * ── Every existing row is restated, and one of them the hard way ───────────
 * 0282 exists because `fee_paid_certificate` and `fee_due_certificate` have now
 * gone missing from this function twice, each time because somebody widened it
 * by copying the version they happened to have in front of them. This
 * definition was read back off the live database immediately before it was
 * written, rather than copied from the last migration in the folder, and the
 * two restored rows are marked so the next person to widen it can see what they
 * must not drop.
 */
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
      -- New in 0283. `WAL` rather than `W` or `WD`: it is read aloud over a
      -- telephone by a parent asking what happened to their advance.
      ('wallet_deposit',            'WAL',            '', 4, 1, 'school',         'never'),
      ('transfer_certificate',      'TC',             '', 4, 1, 'school',         'never'),
      ('letter',                    '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',                  'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',              '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      -- The two 0282 restored. DO NOT DROP THESE when widening this list.
      ('fee_paid_certificate',      'PFC',            '', 4, 1, 'school',         'never'),
      ('fee_due_certificate',       'FDC',            '', 4, 1, 'school',         'never'),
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
/* 2. The design kind                                                         */
/*                                                                            */
/* `drop` then `add`, because a check constraint cannot be widened in place,   */
/* and every existing value restated — 0276 says why at length and the reason  */
/* has not changed: an omission here silently forbids a kind already in use.   */
/* -------------------------------------------------------------------------- */

alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'fee_cancellation_note', 'fee_refund_voucher',
                  'fee_wallet_receipt',
                  'transfer_certificate', 'id_card', 'report_card',
                  'staff_letter', 'staff_id_card',
                  'admission_receipt'));

/**
 * It belongs to the fees office.
 *
 * `is_fee_document` is the single list the twelve template policies from 0061
 * are written against, so widening it here is the whole of the RLS change — the
 * policies are untouched and cannot drift from it.
 */
create or replace function public.is_fee_document(p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_kind in ('receipt', 'fee_paid_certificate', 'fee_due_certificate',
                    'fee_challan', 'fee_cancellation_note', 'fee_refund_voucher',
                    'fee_wallet_receipt')
$$;

revoke all on function public.is_fee_document(text) from public, anon;
grant execute on function public.is_fee_document(text) to authenticated;


/* -------------------------------------------------------------------------- */
/* 3. The number on the row                                                   */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists wallet_no text;

comment on column public.fee_receipts.wallet_no is
  'The number on the wallet deposit receipt (0283). Stamped on insert when the '
  'WHOLE receipt is held on account (wallet_credit = amount) and never '
  'otherwise — a payment that merely parks its change is a fee receipt with a '
  'line about the change, not a deposit. Sits beside receipt_no, which the '
  'deposit also keeps: two papers off one row, as with cancellation_no (0276).';

create unique index if not exists fee_receipts_wallet_no_uq
  on public.fee_receipts (school_id, wallet_no)
  where wallet_no is not null;

create index if not exists idx_fee_receipts_wallet_no
  on public.fee_receipts (school_id, created_at desc)
  where wallet_no is not null;

/**
 * Stamped on insert, and a failure NEVER blocks the deposit.
 *
 * `assign_cancellation_no`'s shape, for a stronger version of its reason: the
 * money has arrived and a parent is standing at the window. A school whose
 * numbering is misconfigured must still be able to take the deposit. What it
 * loses is a numbered piece of paper, which can be issued later; what it must
 * not lose is the money.
 *
 * The class and fee category are passed so a named run may claim this book the
 * way it claims the receipt book — the facts a BEFORE INSERT trigger on this
 * table actually holds, which is what `next_fee_targeted_no` established and
 * what `assign_refund_no` follows.
 */
create or replace function public.assign_wallet_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_class text;
begin
  if new.wallet_credit > 0
     and new.wallet_credit = new.amount
     and new.student_id is not null
     and new.wallet_no is null
  then
    begin
      select c.name into v_class from public.classes c where c.id = new.class_id;

      new.wallet_no := public.next_series_no(
        new.school_id, 'wallet_deposit', null, v_class,
        null::uuid, public.series_student_category(new.student_id),
        null::uuid, new.class_id);
    exception when others then
      raise warning 'wallet deposit number not assigned for receipt %: %',
        new.id, sqlerrm;
    end;
  end if;

  return new;
end $$;

revoke all on function public.assign_wallet_no() from public, anon;

drop trigger if exists trg_wallet_no on public.fee_receipts;
create trigger trg_wallet_no before insert on public.fee_receipts
  for each row execute function public.assign_wallet_no();

comment on function public.assign_wallet_no() is
  'Stamps fee_receipts.wallet_no on a pure wallet deposit (0283). Never '
  'overwrites, and never blocks the deposit — the money matters more than the '
  'paper, which can be numbered later.';


/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_pure    uuid;
  v_mixed   uuid;
  v_no      text;
begin
  /* ---- The two restored defaults are still here ------------------------ */
  if (select prefix from public.number_series_defaults('fee_paid_certificate')) is null
     or (select prefix from public.number_series_defaults('fee_due_certificate')) is null then
    raise exception '0283: widening the defaults dropped the certificates again';
  end if;

  if (select prefix from public.number_series_defaults('wallet_deposit')) <> 'WAL' then
    raise exception '0283: the wallet series has no default shape';
  end if;

  if not public.is_fee_document('fee_wallet_receipt') then
    raise exception '0283: the wallet receipt is not a fee document, so nobody may design one';
  end if;

  insert into public.schools (name, code)
  values ('ZZ 0283 probe', 'ZZ0283') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0283', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0283 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0283', 'active') returning id into v_student;

  /* ---- A design of the new kind may exist ------------------------------ */
  insert into public.document_templates (school_id, kind, name)
  values (v_school, 'fee_wallet_receipt', '0283 wallet receipt');

  /* ---- A pure deposit takes a wallet number AND keeps its receipt one --- */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_student, v_class, 'Fee wallet deposit', 5000,
          'cash', 5000)
  returning id, wallet_no into v_pure, v_no;

  if v_no is null then
    raise exception '0283: a deposit was taken with no wallet receipt number';
  end if;

  if v_no not like 'WAL%' then
    raise exception '0283: the wallet number came out as %, not from the WAL book', v_no;
  end if;

  if (select receipt_no from public.fee_receipts where id = v_pure) is null then
    raise exception '0283: a deposit lost its receipt number, so the day book has a gap';
  end if;

  /* ---- Parked change does NOT ------------------------------------------ */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_student, v_class, 'Term 1', 5000, 'cash', 1400)
  returning id into v_mixed;

  if (select wallet_no from public.fee_receipts where id = v_mixed) is not null then
    raise exception '0283: an ordinary payment that kept its change burnt a wallet number';
  end if;

  /* ---- Nor does an ordinary receipt ------------------------------------ */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, 'Term 2', 1000, 'cash');

  if (select count(*) from public.fee_receipts
       where school_id = v_school and wallet_no is not null) <> 1 then
    raise exception '0283: more than one receipt in the probe school took a wallet number';
  end if;

  /* ---- The book counts on, and does not repeat ------------------------- */
  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount,
     payment_mode, wallet_credit)
  values (v_school, v_session, v_student, v_class, 'Fee wallet deposit', 200, 'cash', 200);

  if (select count(distinct wallet_no) from public.fee_receipts
       where school_id = v_school and wallet_no is not null) <> 2 then
    raise exception '0283: two deposits did not take two different wallet numbers';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
