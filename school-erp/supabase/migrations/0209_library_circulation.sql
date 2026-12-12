-- =============================================================================
-- 0209 — LIBRARY MANAGEMENT: circulation core (increment L4 of the Library
-- delivery plan, docs/architecture/20-library-module.md).
--
-- Issue, Return, Renewal and Reservation are the one part of this module
-- where a raw insert is the wrong tool — each is several rule checks and two
-- or three row changes that must commit together or not at all. All four are
-- RPCs (`security definer`, row-locked with `for update`), matching
-- `inventory_transition_item_transfer`'s state-machine pattern and
-- deliberately not `asset_verifications`' anti-pattern (raw inserts trusting
-- client-computed state).
--
-- Overdue is computed, not stored: `library_loans.status` is only
-- 'issued'/'returned'/'lost' — a loan is overdue when it is still 'issued'
-- and `due_date < current_date`, read at query time. A stored 'overdue'
-- status would need a nightly job to keep true; a computed one cannot drift.
--
-- Fine calculation is explicitly NOT here. The brief's own Return workflow
-- (§11) asks to "Calculate Fine" as a return step, but the fine ledger and
-- collection screen are L5 — this migration surfaces overdue days for the
-- librarian to see at return, and stops there.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Numbering: one more document type — the transaction ledger             */
/* -------------------------------------------------------------------------- */

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission',
    'receipt', 'challan', 'refund',
    'transfer_certificate', 'letter',
    'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode', 'library_transaction'
  ));

create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',              'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',          'APP',            '', 4, 1, 'school',         'never'),
      ('admission',            'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',              'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',              'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',               'RF',             '', 4, 1, 'school',         'never'),
      ('transfer_certificate', 'TC',             '', 4, 1, 'school',         'never'),
      ('letter',               '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',             'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',         '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      ('library_book_code',    'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',    'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',      'BC-',            '', 6, 1, 'school',         'never'),
      ('library_transaction',  'LIB-TXN-',       '', 6, 1, 'school',         'never')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

/* -------------------------------------------------------------------------- */
/* 2. Loans                                                                   */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_loans (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  copy_id         uuid not null references public.library_book_copies(id) on delete restrict,
  book_id         uuid not null references public.library_books(id) on delete restrict,
  member_id       uuid not null references public.library_members(id) on delete restrict,

  issued_at       timestamptz not null default now(),
  due_date        date not null,
  returned_at     timestamptz,
  return_condition text check (return_condition is null or return_condition in
                    ('new', 'good', 'fair', 'poor', 'damaged', 'under_repair')),
  renewal_count   integer not null default 0,
  -- 'lost' is not written by anything in this migration — reserved for L9's
  -- Report Lost workflow, which resolves the open loan instead of leaving it
  -- 'issued' forever. Adding it now avoids altering this constraint later.
  status          text not null default 'issued' check (status in ('issued', 'returned', 'lost')),

  issued_by       uuid references public.profiles(id) on delete set null,
  returned_by     uuid references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

-- The real double-issue guard: a copy can have at most one open loan. The RPC
-- below checks this too, but the index is what makes it true under
-- concurrency, the same discipline `transport_assignments` uses for "one live
-- assignment per child per direction".
create unique index if not exists idx_library_loans_one_open_per_copy
  on public.library_loans (copy_id) where status = 'issued';

create index if not exists idx_library_loans_member on public.library_loans (member_id, status);
create index if not exists idx_library_loans_book on public.library_loans (book_id);
create index if not exists idx_library_loans_overdue on public.library_loans (school_id, due_date) where status = 'issued';

drop trigger if exists trg_library_loans_touch on public.library_loans;
create trigger trg_library_loans_touch before update on public.library_loans
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 3. Reservations                                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_reservations (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  book_id          uuid not null references public.library_books(id) on delete cascade,
  member_id        uuid not null references public.library_members(id) on delete restrict,

  reservation_date timestamptz not null default now(),
  queue_number     integer not null,
  -- Set once a returned copy is held for this reservation specifically —
  -- not just "a copy of this book", but the one physical copy waiting at the
  -- desk, so Issue can tell a walk-in apart from the person it is held for.
  held_copy_id     uuid references public.library_book_copies(id) on delete set null,
  available_date   timestamptz,
  expiry_date      timestamptz,
  status           text not null default 'active'
                     check (status in ('active', 'available', 'collected', 'expired', 'cancelled')),

  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);

-- One live reservation per member per book — the RPC checks this too; the
-- index is the concurrency-proof backstop.
create unique index if not exists idx_library_reservations_one_live
  on public.library_reservations (book_id, member_id) where status in ('active', 'available');
create index if not exists idx_library_reservations_queue
  on public.library_reservations (book_id, queue_number) where status = 'active';

drop trigger if exists trg_library_reservations_touch on public.library_reservations;
create trigger trg_library_reservations_touch before update on public.library_reservations
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. Transactions — append-only, one row per operational action (brief §14) */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_transactions (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,
  transaction_no   text not null,
  transaction_type text not null check (transaction_type in (
                     'issue', 'return', 'renewal', 'reservation', 'fine', 'fine_payment',
                     'lost', 'damaged', 'transfer', 'stock_adjustment'
                   )),
  member_id        uuid references public.library_members(id) on delete set null,
  copy_id          uuid references public.library_book_copies(id) on delete set null,
  book_id          uuid references public.library_books(id) on delete set null,
  loan_id          uuid references public.library_loans(id) on delete set null,
  reservation_id   uuid references public.library_reservations(id) on delete set null,
  amount           numeric(10, 2),
  notes            text,
  performed_by     uuid references public.profiles(id) on delete set null,
  occurred_at      timestamptz not null default now(),
  unique (school_id, transaction_no)
);

create index if not exists idx_library_transactions_member on public.library_transactions (member_id, occurred_at desc);
create index if not exists idx_library_transactions_book on public.library_transactions (book_id, occurred_at desc);
create index if not exists idx_library_transactions_type on public.library_transactions (school_id, transaction_type, occurred_at desc);

/* -------------------------------------------------------------------------- */
/* 5. Issue                                                                   */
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
/* 6. Return                                                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.library_return_book(
  p_school_id uuid, p_copy_id uuid, p_condition text, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_copy      public.library_book_copies;
  v_loan      public.library_loans;
  v_next_res  public.library_reservations;
  v_new_status text;
  v_txn_no    text;
begin
  select * into v_copy from public.library_book_copies
   where id = p_copy_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Copy not found.';
  end if;

  select * into v_loan from public.library_loans
   where copy_id = p_copy_id and status = 'issued' for update;
  if not found then
    raise exception 'This copy is not currently issued.';
  end if;

  if p_condition not in ('new', 'good', 'fair', 'poor', 'damaged', 'under_repair') then
    raise exception 'Unknown condition: %.', p_condition;
  end if;

  update public.library_loans
     set status = 'returned', returned_at = now(), return_condition = p_condition, returned_by = p_performed_by
   where id = v_loan.id;

  select * into v_next_res from public.library_reservations
   where book_id = v_copy.book_id and status = 'active'
   order by queue_number asc limit 1 for update;

  if p_condition = 'damaged' then
    v_new_status := 'damaged';
  elsif v_next_res.id is not null then
    v_new_status := 'reserved';
    update public.library_reservations
       set status = 'available', held_copy_id = p_copy_id, available_date = now(),
           expiry_date = now() + interval '2 days'
     where id = v_next_res.id;
  else
    v_new_status := 'available';
  end if;

  update public.library_book_copies set condition = p_condition, status = v_new_status where id = p_copy_id;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, performed_by)
  values (p_school_id, v_txn_no, 'return', v_loan.member_id, v_copy.id, v_copy.book_id, v_loan.id, p_performed_by);

  return v_loan.id;
end $$;

revoke all on function public.library_return_book(uuid, uuid, text, uuid) from public, anon;
grant execute on function public.library_return_book(uuid, uuid, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Renewal                                                                 */
/* -------------------------------------------------------------------------- */

create or replace function public.library_renew_loan(
  p_school_id uuid, p_loan_id uuid, p_performed_by uuid
) returns date language plpgsql security definer set search_path = '' as $$
declare
  v_loan   public.library_loans;
  v_member public.library_members;
  v_mtype  public.library_membership_types;
  v_new_due date;
  v_txn_no text;
begin
  select * into v_loan from public.library_loans
   where id = p_loan_id and school_id = p_school_id and status = 'issued' for update;
  if not found then
    raise exception 'This loan is not open.';
  end if;

  select * into v_member from public.library_members where id = v_loan.member_id;
  if v_member.status <> 'active' then
    raise exception 'This member is not active.';
  end if;

  select * into v_mtype from public.library_membership_types where id = v_member.membership_type_id;
  if not v_mtype.renewal_allowed then
    raise exception 'Renewal is not allowed for this membership type.';
  end if;
  if v_loan.renewal_count >= v_mtype.max_renewals then
    raise exception 'This loan has already been renewed the maximum of % time(s) allowed.', v_mtype.max_renewals;
  end if;

  if exists (
    select 1 from public.library_reservations
     where book_id = v_loan.book_id and status in ('active', 'available')
  ) then
    raise exception 'Another member has reserved this book — it cannot be renewed.';
  end if;

  v_new_due := current_date + v_mtype.loan_period_days;

  update public.library_loans set due_date = v_new_due, renewal_count = renewal_count + 1
   where id = p_loan_id;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, performed_by)
  values (p_school_id, v_txn_no, 'renewal', v_loan.member_id, v_loan.copy_id, v_loan.book_id, p_loan_id, p_performed_by);

  return v_new_due;
end $$;

revoke all on function public.library_renew_loan(uuid, uuid, uuid) from public, anon;
grant execute on function public.library_renew_loan(uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. Reservation                                                             */
/* -------------------------------------------------------------------------- */

create or replace function public.library_create_reservation(
  p_school_id uuid, p_book_id uuid, p_member_id uuid, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_member public.library_members;
  v_mtype  public.library_membership_types;
  v_book   public.library_books;
  v_queue  integer;
  v_reservation_id uuid;
  v_txn_no text;
begin
  select * into v_member from public.library_members
   where id = p_member_id and school_id = p_school_id;
  if not found then
    raise exception 'Member not found.';
  end if;
  if v_member.status <> 'active' then
    raise exception 'This member is not active.';
  end if;

  select * into v_mtype from public.library_membership_types where id = v_member.membership_type_id;
  if not v_mtype.reservation_allowed then
    raise exception 'Reservation is not allowed for this membership type.';
  end if;

  select * into v_book from public.library_books where id = p_book_id and school_id = p_school_id;
  if not found then
    raise exception 'Book not found.';
  end if;
  if v_book.reference_only then
    raise exception 'Reference-only books cannot be reserved.';
  end if;

  if exists (
    select 1 from public.library_reservations
     where book_id = p_book_id and member_id = p_member_id and status in ('active', 'available')
  ) then
    raise exception 'This member already has an active reservation for this book.';
  end if;

  if exists (
    select 1 from public.library_loans
     where book_id = p_book_id and member_id = p_member_id and status = 'issued'
  ) then
    raise exception 'This member already holds a copy of this book.';
  end if;

  select coalesce(max(queue_number), 0) + 1 into v_queue
    from public.library_reservations where book_id = p_book_id and status = 'active';

  insert into public.library_reservations (school_id, book_id, member_id, queue_number, status)
  values (p_school_id, p_book_id, p_member_id, v_queue, 'active')
  returning id into v_reservation_id;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, book_id, reservation_id, performed_by)
  values (p_school_id, v_txn_no, 'reservation', p_member_id, p_book_id, v_reservation_id, p_performed_by);

  return v_reservation_id;
end $$;

revoke all on function public.library_create_reservation(uuid, uuid, uuid, uuid) from public, anon;
grant execute on function public.library_create_reservation(uuid, uuid, uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 9. Display views                                                           */
/* -------------------------------------------------------------------------- */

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
        then (current_date - l.due_date) else 0 end) as overdue_days
from public.library_loans l
join public.library_books b on b.id = l.book_id
join public.library_book_copies c on c.id = l.copy_id
join public.library_members m on m.id = l.member_id
left join public.students s on m.member_type = 'student' and m.member_id = s.id
left join public.staff st on m.member_type = 'staff' and m.member_id = st.id;

create or replace view public.vw_library_reservations as
select
  r.id, r.school_id, r.book_id, r.member_id, r.reservation_date, r.queue_number,
  r.held_copy_id, r.available_date, r.expiry_date, r.status,
  b.title as book_title, b.book_code,
  m.member_type,
  coalesce(
    s.first_name || coalesce(' ' || nullif(s.last_name, ''), ''),
    st.first_name || coalesce(' ' || nullif(st.last_name, ''), '')
  ) as member_name,
  coalesce(s.admission_no, st.employee_no) as member_identifier
from public.library_reservations r
join public.library_books b on b.id = r.book_id
join public.library_members m on m.id = r.member_id
left join public.students s on m.member_type = 'student' and m.member_id = s.id
left join public.staff st on m.member_type = 'staff' and m.member_id = st.id;

/* -------------------------------------------------------------------------- */
/* 10. Scope and RLS                                                          */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('library_loans', 'library');
select public.apply_tenant_rls('library_reservations', 'library');
select public.apply_tenant_rls('library_transactions', 'library');

grant select on public.vw_library_loans to authenticated;
grant select on public.vw_library_reservations to authenticated;

/* -------------------------------------------------------------------------- */
/* 11. Prove it                                                               */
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
  v_copy1    uuid;
  v_copy2    uuid;
  v_studentA uuid;
  v_studentB uuid;
  v_memberA  uuid;
  v_memberB  uuid;
  v_loan_id  uuid;
  v_res_id   uuid;
  v_row      record;
begin
  insert into public.schools (name, code) values ('zz-probe-0209', 'zzp0209') returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_library;
  insert into public.library_membership_types (school_id, name, max_books, loan_period_days, max_renewals, renewal_allowed, reservation_allowed, overdue_restriction)
    values (v_school, 'Student', 1, 14, 1, true, true, true) returning id into v_mtype;
  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;
  insert into public.library_issue_rules (school_id) values (v_school);

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;
  insert into public.library_book_copies (school_id, book_id, library_id) values (v_school, v_book, v_library) returning id into v_copy1;
  insert into public.library_book_copies (school_id, book_id, library_id) values (v_school, v_book, v_library) returning id into v_copy2;

  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Alice', 'A-0209') returning id into v_studentA;
  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Bianca', 'B-0209') returning id into v_studentB;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_studentA, v_mtype) returning id into v_memberA;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_studentB, v_mtype) returning id into v_memberB;

  -- Issue copy1 to A.
  v_loan_id := public.library_issue_book(v_school, v_copy1, v_memberA, null);
  if (select status from public.library_book_copies where id = v_copy1) <> 'issued' then
    raise exception '0209: copy1 should be issued after library_issue_book';
  end if;

  -- A is at max_books=1 — a second issue must be refused.
  begin
    perform public.library_issue_book(v_school, v_copy2, v_memberA, null);
    raise exception '0209: issuing a second book past max_books was not refused';
  exception when others then
    if sqlerrm not like '%maximum%' then raise; end if;
  end;

  -- Double-issuing copy1 itself must be refused (it is not available).
  begin
    perform public.library_issue_book(v_school, v_copy1, v_memberB, null);
    raise exception '0209: issuing an already-issued copy was not refused';
  exception when others then
    if sqlerrm not like '%not available%' then raise; end if;
  end;

  -- B reserves the book (both copies are out/available; copy2 is free, but
  -- this proves the reservation path works regardless of live availability).
  v_res_id := public.library_create_reservation(v_school, v_book, v_memberB, null);
  select * into v_row from public.library_reservations where id = v_res_id;
  if v_row.queue_number <> 1 or v_row.status <> 'active' then
    raise exception '0209: reservation was not queued correctly';
  end if;

  -- Renewal of A's loan must be refused while B's reservation is active.
  begin
    perform public.library_renew_loan(v_school, v_loan_id, null);
    raise exception '0209: renewal was not refused with an active reservation on the book';
  exception when others then
    if sqlerrm not like '%reserved%' then raise; end if;
  end;

  -- A returns copy1 — it must be held for B, not made generally available.
  perform public.library_return_book(v_school, v_copy1, 'good', null);
  select * into v_row from public.library_book_copies where id = v_copy1;
  if v_row.status <> 'reserved' then
    raise exception '0209: returned copy should be held (reserved) for the queued reservation, got %', v_row.status;
  end if;
  select * into v_row from public.library_reservations where id = v_res_id;
  if v_row.status <> 'available' or v_row.held_copy_id <> v_copy1 then
    raise exception '0209: reservation should be marked available and holding copy1';
  end if;

  -- Issuing the held copy to someone other than B must be refused.
  begin
    perform public.library_issue_book(v_school, v_copy1, v_memberA, null);
    raise exception '0209: issuing a held copy to the wrong member was not refused';
  exception when others then
    if sqlerrm not like '%held for another member%' then raise; end if;
  end;

  -- Issuing it to B succeeds and collects the reservation.
  perform public.library_issue_book(v_school, v_copy1, v_memberB, null);
  select * into v_row from public.library_reservations where id = v_res_id;
  if v_row.status <> 'collected' then
    raise exception '0209: reservation should be collected once B is issued the held copy';
  end if;

  -- Transactions were logged for issue x2, reservation, renewal-refusal(none), return.
  if (select count(*) from public.library_transactions where school_id = v_school) < 3 then
    raise exception '0209: expected at least 3 transaction rows (issue, reservation, return, issue)';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
