-- =============================================================================
-- 0276 — The two papers a fees counter hands over when money goes back
--
-- A school prints four fee documents today: a receipt, a challan, and the two
-- fee certificates. All four say money came IN, or is owed. Neither of the two
-- occasions where money goes back out had a design at all:
--
--   CANCELLATION NOTE   the receipt was written in error, or the cheque came
--                       back. `cancelFeeReceipt` and `bounceReceipt` both stamp
--                       `deleted_at` and the register shows it — but the family
--                       is standing at the counter holding a receipt the school
--                       has just voided, and there was nothing to hand them
--                       that said so.
--
--   REFUND VOUCHER      the school is giving money back. `fee_refunds` has
--                       carried `refund_no` since 0067 and a number series
--                       since 0094, so the refund has always been NUMBERED —
--                       it simply had no paper. The number was printed on
--                       nothing.
--
-- ── What this migration does ─────────────────────────────────────────────────
--   1. Two new `document_templates.kind` values, reachable by the `fees` grant.
--   2. A `cancellation` number series, and `fee_receipts.cancellation_no` for
--      it to be stamped into.
--   3. The refund allocator rebuilt so a named run can claim a refund the way
--      one claims a receipt — by class and by fee category, with `{code}`
--      available in the prefix.
--
-- ── What it deliberately does NOT do ─────────────────────────────────────────
-- It does not renumber a single refund that has already been issued.
-- `assign_refund_no` only fires `if new.refund_no is null`, and this migration
-- does not touch stored values — a voucher already handed to a family keeps the
-- number that was on it. The rebuilt allocator governs the NEXT one.
--
-- ── Why cancellation gets its own number rather than reusing the receipt's ───
-- Two papers sharing one number is how a register stops reconciling: the
-- cancellation note and the receipt it voids would both answer to RCP0003, and
-- neither the auditor nor the school can say which piece of paper a query is
-- about. So the note carries CAN0001 and QUOTES RCP0003, which is the ordinary
-- shape of a credit note everywhere else in accounting.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The two new design kinds                                                */
/*                                                                            */
/* `drop` then `add`, because a check constraint cannot be widened in place.   */
/* Every existing value is restated: a constraint is the whole list or it is   */
/* nothing, and an omission here silently forbids a kind already in use.      */
/* -------------------------------------------------------------------------- */

alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'fee_cancellation_note', 'fee_refund_voucher',
                  'transfer_certificate', 'id_card', 'report_card',
                  'staff_letter', 'staff_id_card',
                  'admission_receipt'));

/* -------------------------------------------------------------------------- */
/* 2. Both are fee documents                                                  */
/*                                                                            */
/* `is_fee_document` is the single list the twelve template policies from 0061 */
/* are written against, so widening it here is the whole of the RLS change —   */
/* the policies themselves are untouched and cannot drift from this list.      */
/*                                                                            */
/* Both belong to `fees` and not to `admission_forms`: cancelling a receipt    */
/* and paying money back are the fees office's business, and the person who    */
/* lays out an admission letter has no reason to design either.                */
/* -------------------------------------------------------------------------- */

create or replace function public.is_fee_document(p_kind text)
returns boolean language sql immutable set search_path = '' as $$
  select p_kind in ('receipt', 'fee_paid_certificate', 'fee_due_certificate',
                    'fee_challan', 'fee_cancellation_note', 'fee_refund_voucher')
$$;

revoke all on function public.is_fee_document(text) from public, anon;
grant execute on function public.is_fee_document(text) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The cancellation series                                                 */
/* -------------------------------------------------------------------------- */

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission', 'receipt', 'challan', 'refund',
    'cancellation',
    'transfer_certificate', 'letter', 'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode',
    'library_transaction', 'library_stock_verification',
    'application_fee'));

-- The starting shape of a run a school has never configured. `CAN` rather than
-- `CN`, which reads as "credit note" to half of them and as nothing to the
-- other half. No session token and no yearly reset, matching the receipt series
-- it shadows: a cancellation is counted alongside the receipts it voids, and a
-- register that restarts every April makes "CAN0001" ambiguous across years in
-- exactly the way the receipt book is not.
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
/* 4. Where a cancellation number is kept                                     */
/*                                                                            */
/* On `fee_receipts`, beside `deleted_at`, rather than in a table of its own.  */
/* A cancellation is not an entity a school ever lists on its own — it is a    */
/* fact about one receipt, it happens at most once, and 0053 already keeps     */
/* `deleted_at`, `deleted_by` and `bounced_at` here for exactly that reason.   */
/* A `fee_cancellations` table would be a one-row-per-receipt join that could  */
/* disagree with `deleted_at`, and the disagreement would be unresolvable.     */
/* -------------------------------------------------------------------------- */

alter table public.fee_receipts
  add column if not exists cancellation_no text;

comment on column public.fee_receipts.cancellation_no is
  'The number on the cancellation note handed to the family (0276). Stamped by '
  'trg_cancellation_no when deleted_at is first set — by a cancellation or by a '
  'bounce, which is a cancellation with a reason nobody at the school chose. '
  'Null on every receipt cancelled before 0276, and on every live receipt.';

-- Unique per school, and only where one exists. A partial index rather than a
-- constraint: the column is null on every live receipt and on every receipt
-- cancelled before this migration, and a plain unique would be fine with that
-- but would also index millions of nulls to no purpose.
create unique index if not exists idx_fee_receipts_cancellation_no
  on public.fee_receipts (school_id, cancellation_no)
  where cancellation_no is not null;

/*
 * Stamped on the UPDATE that cancels, not on insert.
 *
 * `deleted_at is distinct from` is the test rather than `new.deleted_at is not
 * null`: a later edit to a cancelled receipt — a remark corrected, a bounce
 * recorded over a cancellation — must not consume a second number for a
 * cancellation that already has one. Guarded on the stored value too, so a
 * restored-then-recancelled receipt keeps its original note rather than
 * silently minting a second piece of paper for the same event.
 *
 * A failure here must not stop a cancellation. Money that has to come off the
 * books comes off the books; a note that could not be numbered is a printing
 * problem, and refusing the cancellation because of one would leave the school
 * holding a receipt it has already told a family is void. So the allocator is
 * wrapped and its failure logged, exactly as `recordAudit` is in the
 * application layer.
 */
create or replace function public.assign_cancellation_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_class text;
begin
  if new.deleted_at is not null
     and old.deleted_at is null
     and new.cancellation_no is null
  then
    begin
      select c.name into v_class from public.classes c where c.id = new.class_id;

      new.cancellation_no := public.next_series_no(
        new.school_id, 'cancellation', null, v_class,
        null::uuid, public.series_student_category(new.student_id),
        null::uuid, new.class_id);
    exception when others then
      raise warning 'cancellation number not assigned for receipt %: %',
        new.id, sqlerrm;
    end;
  end if;
  return new;
end $$;

revoke all on function public.assign_cancellation_no() from public, anon;

drop trigger if exists trg_cancellation_no on public.fee_receipts;
create trigger trg_cancellation_no before update on public.fee_receipts
  for each row execute function public.assign_cancellation_no();

comment on function public.assign_cancellation_no() is
  'Stamps fee_receipts.cancellation_no the first time a receipt is cancelled or '
  'bounced (0276). Never overwrites, and never blocks the cancellation.';

/* -------------------------------------------------------------------------- */
/* 5. The refund voucher, rebuilt alongside its design                        */
/*                                                                            */
/* 0094 already passed the family's class and fee category into the refund     */
/* allocator, so a named run could claim one by either. What it could not do   */
/* is what a receipt does: short-circuit onto a run that names the DESIGN, so  */
/* a school running two voucher layouts — one for a leaving refund, one for a  */
/* fee correction — could number them apart. `p_template_id` was hard-null.    */
/*                                                                            */
/* The design is chosen when the voucher is printed and not when the refund    */
/* row is written, which is why the allocator cannot simply be handed one. So  */
/* the resolution runs the other way, exactly as `next_fee_targeted_no` does   */
/* for a receipt: the run is found from the facts the row DOES carry, and a    */
/* named run wins over the default. A school with one voucher layout and no    */
/* named runs sees the identical number off the identical counter — this is    */
/* additive, and `series_counter_key` ignores a dimension until its switch is  */
/* on.                                                                        */
/* -------------------------------------------------------------------------- */

create or replace function public.assign_refund_no()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_class text;
  v_cat   uuid;
begin
  if new.refund_no is null then
    select c.name into v_class from public.classes c where c.id = new.class_id;
    v_cat := public.series_student_category(new.student_id);

    -- A named run first, on the same rule the receipt book follows: a run
    -- somebody deliberately created and pointed at these families outranks the
    -- school-wide default. `next_fee_targeted_no` returns null when no named
    -- run claims it, which is the ordinary case and falls straight through.
    new.refund_no := coalesce(
      public.next_fee_targeted_no(new.school_id, 'refund', new.class_id,
                                  new.student_id, null),
      public.next_series_no(new.school_id, 'refund', null, v_class,
                            null::uuid, v_cat, null::uuid, new.class_id));
  end if;
  return new;
end $$;

drop trigger if exists trg_refund_no on public.fee_refunds;
create trigger trg_refund_no before insert on public.fee_refunds
  for each row execute function public.assign_refund_no();

comment on function public.assign_refund_no() is
  'Numbers a refund voucher, preferring a named run that claims the family over '
  'the school-wide default (0276). Never overwrites an existing refund_no, so '
  'vouchers already issued keep the number that was printed on them.';

/* -------------------------------------------------------------------------- */
/* 6. The tokens, in the designer's Labels panel                              */
/*                                                                            */
/* `template_merge_fields` is per school, so this seeds every school that      */
/* exists and the trigger that provisions a new one keeps its own list — which */
/* is why the insert is a cross join and not a template.                       */
/*                                                                            */
/* Filed under Fee-Receipt-Details rather than a category of their own. A      */
/* cancellation note and a receipt are laid out by the same person in the same */
/* sitting, and a seventh accordion holding six labels is a place to lose them.*/
/*                                                                            */
/* `amount` is the plain word on purpose: one design serves both papers, and a */
/* token whose name asserted which one — `refund_amount` — would be wrong on   */
/* the other.                                                                 */
/* -------------------------------------------------------------------------- */

-- `source_key` mirrors the token on every row this table already holds, and the
-- merge map is keyed on the token — so anything else here would be a second
-- name for one thing, differing only where somebody typed it wrong.
insert into public.template_merge_fields
       (school_id, category, label, token, source_key, sort_order)
select s.id, 'Fee-Receipt-Details', f.label, f.token, f.token, f.sort_order
  from public.schools s
  cross join (values
    ('Cancellation No', 'cancellation_no', 300),
    ('Refund Voucher No', 'refund_no',     301),
    ('Document No',    'document_no',      302),
    ('Receipt Date',   'receipt_date',     303),
    ('Amount',         'amount',           304),
    -- `amount_words` is deliberately absent: the receipt tokens already carry
    -- it, and both papers use that same one.
    ('Reason',         'reason',           306),
    ('Approved By',    'approved_by',      307),
    ('Decided On',     'decided_on',       308)
  ) as f(label, token, sort_order)
 where not exists (
   select 1 from public.template_merge_fields m
    where m.school_id = s.id and m.token = f.token
 );

/* -------------------------------------------------------------------------- */
/* 7. Self-check                                                              */
/*                                                                            */
/* Reads only — nothing is written, so there is no probe school to purge. The  */
/* three things worth failing the migration over are the three a later screen  */
/* would otherwise fail on silently: a kind the constraint rejects, a doc type */
/* the series rejects, and a column the stamp has nowhere to go.               */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not public.is_fee_document('fee_cancellation_note')
     or not public.is_fee_document('fee_refund_voucher') then
    raise exception '0276: the new kinds are not fee documents, so the fees grant cannot reach them';
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'fee_receipts'
       and column_name = 'cancellation_no'
  ) then
    raise exception '0276: fee_receipts.cancellation_no was not added';
  end if;

  if not exists (select 1 from public.number_series_defaults('cancellation')) then
    raise exception '0276: the cancellation series has no defaults, so no school can start one';
  end if;
end $$;
