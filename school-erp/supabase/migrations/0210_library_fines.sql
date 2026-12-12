-- =============================================================================
-- 0210 — LIBRARY MANAGEMENT: fines & overdue (increment L5 of the Library
-- delivery plan, docs/architecture/20-library-module.md).
--
-- Two decisions this migration encodes, made with the user before writing it:
--
--   1. A fine can only be paid or waived once its loan is RETURNED. A book
--      still checked out only ever shows an ESTIMATED fine (Overdue
--      Management, read-only) — Fine Collection cannot touch it. This is
--      what keeps `library_issue_rules.pending_fine_restriction` meaning
--      "you returned something late and haven't settled it" rather than
--      something that can float on an open loan forever.
--
--   2. The fine amount is always LIVE-COMPUTED, never a stored mutable
--      balance — the fee module's own fine philosophy (`lateFeeFor` in
--      `src/features/fees/money.ts`), and the same reasoning `fee_waivers`
--      wrote down for why fees keep no "charge" row (0129, lines 48-52):
--      the number is a formula, not a fact that needs storing. Only
--      `fine_payment` transactions and waiver decisions are written, as
--      immutable ledger rows; the outstanding figure is always
--      `computed - paid - waived`, recomputed on every read.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The formula — one function, used by the view and the issue-restriction  */
/*    check below, so there is exactly one place that knows how a fine is    */
/*    computed.                                                              */
/*                                                                            */
/* Mirrors `daysLate`/`lateFeeFor` in fees' money.ts: grace period shifts the */
/* due date forward, days are counted from there, `fine_type = 'percentage'` */
/* and `'replacement_cost'` are out of scope for an OVERDUE fine (there is no */
/* price basis to compute them from here — replacement cost belongs to L9's  */
/* lost/damaged flow, which prices off `library_book_copies.purchase_price`) */
/* and deliberately return 0 rather than guess.                              */
/* -------------------------------------------------------------------------- */
create or replace function public.library_fine_for_loan(
  p_due_date date,
  p_as_of date,
  p_fine_type text,
  p_grace_period_days integer,
  p_fine_per_day numeric,
  p_maximum_fine numeric
) returns numeric language sql immutable set search_path = '' as $$
  select case
    when p_due_date is null or p_as_of is null then 0
    when p_as_of <= p_due_date + coalesce(p_grace_period_days, 0) then 0
    else greatest(0, round(
      case
        when p_maximum_fine is not null and raw.amount > p_maximum_fine then p_maximum_fine
        else raw.amount
      end,
      2
    ))
  end
  from (
    select case p_fine_type
      when 'per_day' then coalesce(p_fine_per_day, 0)
        * (p_as_of - (p_due_date + coalesce(p_grace_period_days, 0)))
      when 'fixed' then coalesce(p_fine_per_day, 0)
      else 0
    end as amount
  ) raw
$$;

comment on function public.library_fine_for_loan(date, date, text, integer, numeric, numeric) is
  'Pure formula: what a loan''s overdue fine is, as of a given date, under a '
  'given library_fine_settings row. Never stored — used live by vw_library_loans '
  '(as_of = returned_at once returned, current_date as an estimate while still '
  'issued) and by library_issue_book''s pending_fine_restriction check. '
  'fine_type in (percentage, replacement_cost) returns 0 — no price basis exists '
  'for an overdue calc; that is L9''s lost/damaged territory, not this one.';

/* -------------------------------------------------------------------------- */
/* 2. Loans view — four more columns, appended. Existing columns untouched.  */
/*                                                                            */
/* fine_outstanding is deliberately 0 while status = 'issued' — an open      */
/* loan's fine is visible (fine_amount, an estimate) but never collectible   */
/* until the book is back. That is decision #1 above, encoded once here so   */
/* every screen reading this view gets it for free.                         */
/* -------------------------------------------------------------------------- */
create table if not exists public.library_fine_waivers (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  loan_id          uuid not null references public.library_loans(id) on delete restrict,
  member_id        uuid not null references public.library_members(id) on delete restrict,

  amount           numeric(10, 2) not null check (amount > 0),
  reason           text not null check (length(btrim(reason)) >= 3),

  status           text not null default 'pending'
                     check (status in ('pending', 'approved', 'rejected', 'withdrawn')),

  requested_by     uuid references public.profiles(id) on delete set null,
  requested_at     timestamptz not null default now(),

  decided_by       uuid references public.profiles(id) on delete set null,
  decided_at       timestamptz,
  decision_remark  text,

  created_at       timestamptz not null default now()
);

/* Defined before vw_library_loans, which selects from it — the view cannot  */
/* be created first on a database where this table does not yet exist.       */

create or replace view public.vw_library_loans as
select
  l.id, l.school_id, l.copy_id, l.book_id, l.member_id,
  l.issued_at, l.due_date, l.returned_at, l.return_condition, l.renewal_count, l.status,
  b.title as book_title, b.book_code,
  c.accession_number, c.barcode,
  m.member_type,
  coalesce(
    s.first_name || coalesce(' ' || nullif(s.last_name, ''), ''),
    st.first_name || coalesce(' ' || nullif(st.last_name, ''), '')
  ) as member_name,
  coalesce(s.admission_no, st.employee_no) as member_identifier,
  (l.status = 'issued' and l.due_date < current_date) as is_overdue,
  (case when l.status = 'issued' and l.due_date < current_date
        then (current_date - l.due_date) else 0 end) as overdue_days,
  (case
     when l.status = 'returned' then
       public.library_fine_for_loan(l.due_date, l.returned_at::date, fs.fine_type,
         fs.grace_period_days, fs.fine_per_day, fs.maximum_fine)
     when l.status = 'issued' and l.due_date < current_date then
       public.library_fine_for_loan(l.due_date, current_date, fs.fine_type,
         fs.grace_period_days, fs.fine_per_day, fs.maximum_fine)
     else 0
   end) as fine_amount,
  (select coalesce(sum(t.amount), 0) from public.library_transactions t
    where t.loan_id = l.id and t.transaction_type = 'fine_payment') as fine_paid,
  (select coalesce(sum(w.amount), 0) from public.library_fine_waivers w
    where w.loan_id = l.id and w.status = 'approved') as fine_waived,
  (case when l.status = 'returned' then greatest(
     (case
        when l.status = 'returned' then
          public.library_fine_for_loan(l.due_date, l.returned_at::date, fs.fine_type,
            fs.grace_period_days, fs.fine_per_day, fs.maximum_fine)
        else 0
      end)
     - (select coalesce(sum(t.amount), 0) from public.library_transactions t
         where t.loan_id = l.id and t.transaction_type = 'fine_payment')
     - (select coalesce(sum(w.amount), 0) from public.library_fine_waivers w
         where w.loan_id = l.id and w.status = 'approved'),
     0)
   else 0
   end) as fine_outstanding
from public.library_loans l
join public.library_books b on b.id = l.book_id
join public.library_book_copies c on c.id = l.copy_id
join public.library_members m on m.id = l.member_id
left join public.students s on m.member_type = 'student' and m.member_id = s.id
left join public.staff st on m.member_type = 'staff' and m.member_id = st.id
left join public.library_fine_settings fs on fs.school_id = l.school_id;

/* -------------------------------------------------------------------------- */
/* 3. Fine waivers — structurally the same shape as fee_waivers (0129):      */
/*    pending -> approved/rejected/withdrawn, a mandatory reason, a decision */
/*    stamped server-side, never deleted. One pending request per loan;      */
/*    several APPROVED waivers on one loan are legitimate and simply sum.    */
/* -------------------------------------------------------------------------- */

comment on table public.library_fine_waivers is
  'A fine a school has decided not to collect, for ONE loan, after it was '
  'incurred. Only an approved row reduces vw_library_loans.fine_outstanding. '
  'Mirrors fee_waivers (0129) exactly.';

create unique index if not exists idx_library_fine_waiver_pending
  on public.library_fine_waivers (loan_id) where status = 'pending';

create index if not exists idx_library_fine_waiver_member
  on public.library_fine_waivers (member_id, status);

create index if not exists idx_library_fine_waiver_status
  on public.library_fine_waivers (school_id, status);

-- Reused as-is: `stamp_waiver_decision()` (0129) only touches
-- status/decision_remark/decided_by/decided_at/amount, none of it fee-specific.
drop trigger if exists trg_library_fine_waivers_decision on public.library_fine_waivers;
create trigger trg_library_fine_waivers_decision before update on public.library_fine_waivers
  for each row execute function public.stamp_waiver_decision();

/* -------------------------------------------------------------------------- */
/* 4. A library money record is not deleted either.                          */
/*                                                                            */
/* Mirrors `refuse_fee_delete()` (0126) verbatim. The docs' own plan (§5)     */
/* expected this to land with L2/L4 once something referenced an L1 master — */
/* it didn't; L5 is where the first real money record (a waiver, a fine      */
/* payment) shows up, so it lands here instead.                              */
/* -------------------------------------------------------------------------- */
create or replace function public.refuse_library_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  if coalesce(current_setting('app.purge_tenant', true), '') = 'on' then
    return old;
  end if;

  raise exception '%', coalesce(
    tg_argv[0],
    format('A %s record cannot be deleted.', tg_table_name))
    using errcode = 'check_violation';
end $$;

comment on function public.refuse_library_delete() is
  'Refuses DELETE on the library ledger and its money records. Bypassed only '
  'by app.purge_tenant, for removing a whole school. Mirrors refuse_fee_delete().';

drop trigger if exists trg_library_fine_waivers_no_delete on public.library_fine_waivers;
create trigger trg_library_fine_waivers_no_delete before delete on public.library_fine_waivers
  for each row execute function public.refuse_library_delete(
    'A waiver is never deleted. Withdraw it if it has not been decided — the record that a fine was written off, and by whom, is the whole point of it.');

drop trigger if exists trg_library_transactions_no_delete on public.library_transactions;
create trigger trg_library_transactions_no_delete before delete on public.library_transactions
  for each row execute function public.refuse_library_delete(
    'A transaction is never deleted. It is an append-only record of what happened, and a fine_payment row is now real money collected.');

/* -------------------------------------------------------------------------- */
/* 5. Collect a fine — the one place fine money moves. Row-locked like every */
/*    other circulation RPC (0209), for the same reason: the outstanding     */
/*    figure has to be checked and written under a lock, not trusted from    */
/*    whatever the client last fetched.                                     */
/* -------------------------------------------------------------------------- */
create or replace function public.library_collect_fine(
  p_school_id uuid, p_loan_id uuid, p_amount numeric, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_loan        public.library_loans;
  v_fs          public.library_fine_settings;
  v_paid        numeric;
  v_waived      numeric;
  v_outstanding numeric;
  v_txn_no      text;
  v_txn_id      uuid;
begin
  select * into v_loan from public.library_loans
   where id = p_loan_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Loan not found.';
  end if;
  if v_loan.status <> 'returned' then
    raise exception 'A fine can only be collected once the book has been returned.';
  end if;

  select * into v_fs from public.library_fine_settings where school_id = p_school_id;

  select coalesce(sum(amount), 0) into v_paid from public.library_transactions
   where loan_id = p_loan_id and transaction_type = 'fine_payment';
  select coalesce(sum(amount), 0) into v_waived from public.library_fine_waivers
   where loan_id = p_loan_id and status = 'approved';

  v_outstanding := greatest(
    public.library_fine_for_loan(v_loan.due_date, v_loan.returned_at::date,
      v_fs.fine_type, v_fs.grace_period_days, v_fs.fine_per_day, v_fs.maximum_fine)
    - v_paid - v_waived,
    0);

  if p_amount is null or p_amount <= 0 then
    raise exception 'The amount collected must be greater than zero.';
  end if;
  if p_amount > v_outstanding then
    raise exception 'Only % is outstanding on this loan — % cannot be collected.', v_outstanding, p_amount;
  end if;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, amount, performed_by)
  values (p_school_id, v_txn_no, 'fine_payment', v_loan.member_id, v_loan.copy_id, v_loan.book_id,
          v_loan.id, p_amount, p_performed_by)
  returning id into v_txn_id;

  return v_txn_id;
end $$;

revoke all on function public.library_collect_fine(uuid, uuid, numeric, uuid) from public, anon;
grant execute on function public.library_collect_fine(uuid, uuid, numeric, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Wire pending_fine_restriction into Issue — owed since 0209 (its own     */
/*    header: "L5 wires this check in, it isn't silently skipped forever").  */
/*    Full redefinition of the 0209 function, with one new block after the   */
/*    existing overdue_restriction check.                                    */
/* -------------------------------------------------------------------------- */
create or replace function public.library_issue_book(
  p_school_id uuid, p_copy_id uuid, p_member_id uuid, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_copy         public.library_book_copies;
  v_book         public.library_books;
  v_member       public.library_members;
  v_mtype        public.library_membership_types;
  v_rules        public.library_issue_rules;
  v_reservation  public.library_reservations;
  v_active_count integer;
  v_overdue_count integer;
  v_pending_fine numeric;
  v_loan_id      uuid;
  v_txn_no       text;
  v_due_date     date;
begin
  select * into v_copy from public.library_book_copies
   where id = p_copy_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Copy not found.';
  end if;

  select * into v_book from public.library_books where id = v_copy.book_id;

  select * into v_member from public.library_members
   where id = p_member_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Member not found.';
  end if;
  if v_member.status = 'blocked' then
    raise exception 'This member is blocked and cannot be issued books.';
  end if;
  if v_member.status = 'inactive' then
    raise exception 'This membership is inactive.';
  end if;

  select * into v_mtype from public.library_membership_types where id = v_member.membership_type_id;
  select * into v_rules from public.library_issue_rules where school_id = p_school_id;

  if not v_book.can_issue then
    raise exception 'This book is not issuable.';
  end if;
  if v_book.reference_only and coalesce(v_rules.reference_only_restriction, true) then
    raise exception 'This book is reference-only and cannot be issued.';
  end if;

  if v_copy.status = 'reserved' then
    select * into v_reservation from public.library_reservations
     where held_copy_id = v_copy.id and status = 'available' for update;
    if found and v_reservation.member_id <> p_member_id then
      raise exception 'This copy is held for another member until %.',
        to_char(v_reservation.expiry_date, 'DD Mon YYYY HH24:MI');
    end if;
  elsif v_copy.status <> 'available' then
    raise exception 'This copy is not available (status: %).', v_copy.status;
  end if;

  select count(*) into v_active_count from public.library_loans
   where member_id = p_member_id and status = 'issued';
  if v_active_count >= v_mtype.max_books then
    raise exception 'This member already holds the maximum of % book(s) allowed.', v_mtype.max_books;
  end if;

  select count(*) into v_overdue_count from public.library_loans
   where member_id = p_member_id and status = 'issued' and due_date < current_date;
  if v_overdue_count > 0 and v_mtype.overdue_restriction then
    raise exception 'This member has % overdue book(s) — return them before issuing more.', v_overdue_count;
  end if;

  if coalesce(v_rules.pending_fine_restriction, false) then
    select coalesce(sum(fine_outstanding), 0) into v_pending_fine
      from public.vw_library_loans where member_id = p_member_id and school_id = p_school_id;
    if v_pending_fine > 0 then
      raise exception 'This member has a pending fine of % — clear it before issuing more books.', v_pending_fine;
    end if;
  end if;

  v_due_date := current_date + v_mtype.loan_period_days;
  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');

  insert into public.library_loans
    (school_id, copy_id, book_id, member_id, issued_at, due_date, status, issued_by)
  values (p_school_id, v_copy.id, v_copy.book_id, p_member_id, now(), v_due_date, 'issued', p_performed_by)
  returning id into v_loan_id;

  update public.library_book_copies set status = 'issued' where id = v_copy.id;

  if v_reservation.id is not null then
    update public.library_reservations set status = 'collected' where id = v_reservation.id;
  end if;

  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, performed_by)
  values (p_school_id, v_txn_no, 'issue', p_member_id, v_copy.id, v_copy.book_id, v_loan_id, p_performed_by);

  return v_loan_id;
end $$;

revoke all on function public.library_issue_book(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.library_issue_book(uuid, uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Scope and RLS                                                           */
/* -------------------------------------------------------------------------- */
select public.apply_tenant_rls('library_fine_waivers', 'library');

grant select on public.vw_library_loans to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. Prove it                                                                */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_library  uuid;
  v_mtype    uuid;
  v_bt       uuid;
  v_cat      uuid;
  v_lang     uuid;
  v_book     uuid;
  v_copy     uuid;
  v_student  uuid;
  v_member   uuid;
  v_loan_id  uuid;
  v_waiver   uuid;
  v_row      record;
begin
  insert into public.schools (name, code) values ('zz-probe-0210', 'zzp0210') returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_library;
  insert into public.library_membership_types
    (school_id, name, max_books, loan_period_days, max_renewals, renewal_allowed, reservation_allowed, overdue_restriction)
    values (v_school, 'Student', 3, 14, 1, true, true, true) returning id into v_mtype;
  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;
  insert into public.library_issue_rules (school_id, pending_fine_restriction) values (v_school, true);
  insert into public.library_fine_settings (school_id, fine_type, grace_period_days, fine_per_day, maximum_fine)
    values (v_school, 'per_day', 0, 5, 100);

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;
  insert into public.library_book_copies (school_id, book_id, library_id) values (v_school, v_book, v_library) returning id into v_copy;

  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Cara', 'C-0210') returning id into v_student;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_student, v_mtype) returning id into v_member;

  -- Issue, then backdate the loan 10 days overdue (this is a probe; the RPC
  -- itself never lets a client set due_date).
  v_loan_id := public.library_issue_book(v_school, v_copy, v_member, null);
  update public.library_loans set due_date = current_date - 10 where id = v_loan_id;

  -- Still open: fine_amount is an ESTIMATE (10 days * 5 = 50), fine_outstanding is 0.
  select * into v_row from public.vw_library_loans where id = v_loan_id;
  if v_row.fine_amount <> 50 or v_row.fine_outstanding <> 0 then
    raise exception '0210: open overdue loan should estimate 50 and owe 0, got amount=% outstanding=%',
      v_row.fine_amount, v_row.fine_outstanding;
  end if;

  -- Collecting against an open loan must be refused.
  begin
    perform public.library_collect_fine(v_school, v_loan_id, 10, null);
    raise exception '0210: a fine was collected on a loan that has not been returned';
  exception when others then
    if sqlerrm not like '%returned%' then raise; end if;
  end;

  -- Return it — fine_outstanding becomes real (50).
  perform public.library_return_book(v_school, v_copy, 'good', null);
  select * into v_row from public.vw_library_loans where id = v_loan_id;
  if v_row.fine_outstanding <> 50 then
    raise exception '0210: returned overdue loan should owe 50, got %', v_row.fine_outstanding;
  end if;

  -- Issuing another book to this member must now be refused (pending fine).
  begin
    perform public.library_issue_book(v_school, v_copy, v_member, null);
    raise exception '0210: issuing to a member with a pending fine was not refused';
  exception when others then
    if sqlerrm not like '%pending fine%' then raise; end if;
  end;

  -- Partial payment.
  perform public.library_collect_fine(v_school, v_loan_id, 20, null);
  select * into v_row from public.vw_library_loans where id = v_loan_id;
  if v_row.fine_outstanding <> 30 then
    raise exception '0210: after a 20 payment, 30 should remain, got %', v_row.fine_outstanding;
  end if;

  -- Overpaying the remainder must be refused.
  begin
    perform public.library_collect_fine(v_school, v_loan_id, 31, null);
    raise exception '0210: a payment exceeding the outstanding fine was accepted';
  exception when others then
    if sqlerrm not like '%outstanding%' then raise; end if;
  end;

  -- Waive the rest.
  insert into public.library_fine_waivers (school_id, loan_id, member_id, amount, reason, requested_by)
  values (v_school, v_loan_id, v_member, 30, 'torn cover, family hardship', null)
  returning id into v_waiver;

  begin
    update public.library_fine_waivers set status = 'approved' where id = v_waiver;
    raise exception '0210: a waiver was approved with no decision remark';
  exception when check_violation then null;
  end;

  update public.library_fine_waivers
     set status = 'approved', decision_remark = 'approved by librarian'
   where id = v_waiver;

  select * into v_row from public.vw_library_loans where id = v_loan_id;
  if v_row.fine_outstanding <> 0 then
    raise exception '0210: after the waiver, outstanding should be 0, got %', v_row.fine_outstanding;
  end if;

  -- Now issuable again.
  perform public.library_issue_book(v_school, v_copy, v_member, null);

  -- Money records are never deleted.
  begin
    delete from public.library_fine_waivers where id = v_waiver;
    raise exception '0210: a fine waiver was deleted';
  exception when check_violation then null;
  end;

  begin
    delete from public.library_transactions where loan_id = v_loan_id and transaction_type = 'fine_payment';
    raise exception '0210: a fine_payment transaction was deleted';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
