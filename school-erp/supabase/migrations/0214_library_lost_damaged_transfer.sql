-- =============================================================================
-- 0214 — LIBRARY MANAGEMENT: Lost/Damaged + Copy Transfer (increment L9 of the
-- Library delivery plan, docs/architecture/20-library-module.md).
--
-- Everything this migration writes into was already reserved for it:
-- `library_transactions.transaction_type` has allowed 'lost', 'damaged',
-- 'transfer' and 'stock_adjustment' since 0209, unused until now, and
-- `library_loans.status` has allowed 'lost' since 0209 with the comment
-- "reserved for L9's Report Lost workflow, which resolves the open loan
-- instead of leaving it 'issued' forever" — this migration is that workflow.
--
-- Three decisions:
--
--   1. A lost/damaged charge is collected through the SAME ledger as an
--      overdue fine, not a separate one. `vw_library_loans.fine_outstanding`
--      now adds up any 'lost'/'damaged' transaction amount on the loan
--      alongside the live overdue formula, so library_collect_fine and the
--      waiver flow (0210) work on a lost/damaged charge completely unchanged
--      — one screen, one mental model for "what this member owes".
--
--   2. Report Lost only ever closes an OPEN loan (matches 0209's own
--      comment). Report Damaged is scoped to a copy that is NOT currently
--      issued: it auto-attributes the charge to the most recent RETURNED
--      loan on that copy if one exists (the retroactive charge L5 explicitly
--      deferred — library_return_book records condition='damaged' but never
--      charges anything), or records the damage with no charge at all if
--      there is no loan to pin it on (a shelf copy, nobody's fault).
--
--   3. Copy Transfer is one RPC, immediate effect, one 'transfer' row per
--      copy moved — not a draft/approve/dispatch document like
--      inventory_transfers. No transfer-document table was ever reserved
--      here (unlike inventory's own), and this module's only approval flow
--      (fine waivers) is reserved for money, not stock moves.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. A copy that was replaced keeps a pointer to its replacement — the only  */
/*    schema addition this migration makes.                                  */
/* -------------------------------------------------------------------------- */
alter table public.library_book_copies
  add column if not exists replaced_by_copy_id uuid references public.library_book_copies(id) on delete set null;

comment on column public.library_book_copies.replaced_by_copy_id is
  'Set by library_resolve_lost_damaged_copy when this (lost/damaged, now withdrawn) '
  'copy was replaced rather than simply written off — points at the fresh copy row.';

create index if not exists idx_library_book_copies_replaced_by
  on public.library_book_copies (replaced_by_copy_id) where replaced_by_copy_id is not null;

/* -------------------------------------------------------------------------- */
/* 2. Catalogue view — total_copies stops counting a withdrawn copy forever. */
/*    Write-off/replace (below) is what finally makes 'withdrawn' mean       */
/*    "no longer part of the collection" rather than just an at-rest status. */
/*    Every other column is untouched, copied verbatim from 0207.            */
/* -------------------------------------------------------------------------- */
create or replace view public.vw_library_book_catalogue as
select
  b.id, b.school_id, b.book_code, b.title, b.subtitle, b.status,
  b.cover_image_url, b.publication_year, b.reference_only,
  b.category_id, c.name as category_name,
  b.book_type_id, bt.name as book_type_name,
  b.publisher_id, p.name as publisher_name,
  b.primary_language_id, l.name as language_name,
  b.class_id, cl.name as class_name,
  b.archived_at,
  coalesce((
    select string_agg(a.name, ', ' order by ba.sort_order)
      from public.library_book_authors ba
      join public.library_authors a on a.id = ba.author_id
     where ba.book_id = b.id
  ), '') as authors,
  coalesce((
    select count(*) from public.library_book_copies cp
     where cp.book_id = b.id and cp.status <> 'withdrawn'
  ), 0) as total_copies,
  coalesce((
    select count(*) from public.library_book_copies cp
     where cp.book_id = b.id and cp.status = 'available'
  ), 0) as available_copies
from public.library_books b
left join public.library_categories c on c.id = b.category_id
left join public.library_book_types bt on bt.id = b.book_type_id
left join public.library_publishers p on p.id = b.publisher_id
left join public.library_languages l on l.id = b.primary_language_id
left join public.classes cl on cl.id = b.class_id;

grant select on public.vw_library_book_catalogue to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. Loans view — fine_amount/fine_outstanding now also cover a lost/damaged */
/*    charge, additive with the overdue formula on a returned loan, or alone */
/*    on a lost one (a lost loan is never 'returned', so there's no overdue- */
/*    calc basis for it — the replacement charge is the whole story).        */
/*    Every other column is untouched from 0210. The three repeated          */
/*    correlated subqueries (paid/waived/lost-damaged) are pulled into one   */
/*    LATERAL each, computed once per row instead of twice.                  */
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
        then (current_date - l.due_date) else 0 end) as overdue_days,
  (case
     when l.status = 'returned' then
       public.library_fine_for_loan(l.due_date, l.returned_at::date, fs.fine_type,
         fs.grace_period_days, fs.fine_per_day, fs.maximum_fine) + coalesce(ld.charge, 0)
     when l.status = 'lost' then coalesce(ld.charge, 0)
     when l.status = 'issued' and l.due_date < current_date then
       public.library_fine_for_loan(l.due_date, current_date, fs.fine_type,
         fs.grace_period_days, fs.fine_per_day, fs.maximum_fine)
     else 0
   end) as fine_amount,
  coalesce(fp.paid, 0) as fine_paid,
  coalesce(fw.waived, 0) as fine_waived,
  (case when l.status in ('returned', 'lost') then greatest(
     (case
        when l.status = 'returned' then
          public.library_fine_for_loan(l.due_date, l.returned_at::date, fs.fine_type,
            fs.grace_period_days, fs.fine_per_day, fs.maximum_fine) + coalesce(ld.charge, 0)
        when l.status = 'lost' then coalesce(ld.charge, 0)
        else 0
      end) - coalesce(fp.paid, 0) - coalesce(fw.waived, 0),
     0)
   else 0
   end) as fine_outstanding
from public.library_loans l
join public.library_books b on b.id = l.book_id
join public.library_book_copies c on c.id = l.copy_id
join public.library_members m on m.id = l.member_id
left join public.students s on m.member_type = 'student' and m.member_id = s.id
left join public.staff st on m.member_type = 'staff' and m.member_id = st.id
left join public.library_fine_settings fs on fs.school_id = l.school_id
left join lateral (
  select sum(t.amount) as charge from public.library_transactions t
   where t.loan_id = l.id and t.transaction_type in ('lost', 'damaged')
) ld on true
left join lateral (
  select sum(t.amount) as paid from public.library_transactions t
   where t.loan_id = l.id and t.transaction_type = 'fine_payment'
) fp on true
left join lateral (
  select sum(w.amount) as waived from public.library_fine_waivers w
   where w.loan_id = l.id and w.status = 'approved'
) fw on true;

grant select on public.vw_library_loans to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Collect a fine — widened to also settle a lost/damaged charge, not     */
/*    just an overdue one. Full redefinition of 0210's version: the guard    */
/*    now accepts 'lost' alongside 'returned', and the outstanding figure is */
/*    read from vw_library_loans (above) instead of re-deriving the overdue  */
/*    formula inline — one fewer place that has to agree with the view on    */
/*    what "outstanding" means, now that it covers two kinds of charge.      */
/* -------------------------------------------------------------------------- */
create or replace function public.library_collect_fine(
  p_school_id uuid, p_loan_id uuid, p_amount numeric, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_loan        public.library_loans;
  v_outstanding numeric;
  v_txn_no      text;
  v_txn_id      uuid;
begin
  select * into v_loan from public.library_loans
   where id = p_loan_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Loan not found.';
  end if;
  if v_loan.status not in ('returned', 'lost') then
    raise exception 'A fine can only be collected once the book has been returned or reported lost.';
  end if;

  select fine_outstanding into v_outstanding from public.vw_library_loans where id = p_loan_id;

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
/* 5. Report Lost — only from an open loan. Row-locked like every other      */
/*    circulation RPC (0209/0210): the charge and the loan/copy close have   */
/*    to happen together under a lock, not as two separate client writes.    */
/* -------------------------------------------------------------------------- */
create or replace function public.library_report_lost(
  p_school_id uuid, p_loan_id uuid, p_amount numeric, p_notes text, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_loan   public.library_loans;
  v_copy   public.library_book_copies;
  v_fs     public.library_fine_settings;
  v_charge numeric;
  v_txn_no text;
begin
  select * into v_loan from public.library_loans
   where id = p_loan_id and school_id = p_school_id and status = 'issued' for update;
  if not found then
    raise exception 'This loan is not currently open — only a book still checked out can be reported lost.';
  end if;

  select * into v_copy from public.library_book_copies where id = v_loan.copy_id for update;
  select * into v_fs from public.library_fine_settings where school_id = p_school_id;

  if p_amount is not null then
    if p_amount < 0 then
      raise exception 'The charge cannot be negative.';
    end if;
    v_charge := p_amount;
  elsif v_fs.lost_book_fine_type = 'fixed_amount' then
    v_charge := coalesce(v_fs.lost_book_fixed_amount, 0);
  else
    v_charge := coalesce(v_copy.purchase_price, 0);
  end if;

  update public.library_loans set status = 'lost' where id = p_loan_id;
  update public.library_book_copies set status = 'lost' where id = v_copy.id;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, amount, notes, performed_by)
  values
    (p_school_id, v_txn_no, 'lost', v_loan.member_id, v_copy.id, v_loan.book_id, p_loan_id, v_charge, p_notes, p_performed_by);

  return p_loan_id;
end $$;

revoke all on function public.library_report_lost(uuid, uuid, numeric, text, uuid) from public, anon;
grant execute on function public.library_report_lost(uuid, uuid, numeric, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 6. Report Damaged — for a copy that is NOT currently issued. Auto-        */
/*    attributes to the most recent returned loan on the copy if one exists  */
/*    (the caller may also pin an explicit one), else records the damage     */
/*    with member_id/amount left null — there is nobody to charge.           */
/* -------------------------------------------------------------------------- */
create or replace function public.library_report_damaged(
  p_school_id uuid, p_copy_id uuid, p_loan_id uuid, p_amount numeric, p_notes text, p_performed_by uuid
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_copy   public.library_book_copies;
  v_loan   public.library_loans;
  v_fs     public.library_fine_settings;
  v_charge numeric := 0;
  v_txn_no text;
  v_txn_id uuid;
begin
  select * into v_copy from public.library_book_copies
   where id = p_copy_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Copy not found.';
  end if;
  if v_copy.status = 'issued' then
    raise exception 'This copy is currently issued — return it first; damage is reported at or after return.';
  end if;

  if p_loan_id is not null then
    select * into v_loan from public.library_loans
     where id = p_loan_id and school_id = p_school_id and copy_id = p_copy_id and status = 'returned' for update;
    if not found then
      raise exception 'That loan is not a returned loan for this copy.';
    end if;
  else
    select * into v_loan from public.library_loans
     where copy_id = p_copy_id and status = 'returned'
     order by returned_at desc limit 1 for update;
    -- v_loan legitimately stays empty here: a shelf copy with no return to pin the damage on.
  end if;

  if v_loan.id is not null then
    select * into v_fs from public.library_fine_settings where school_id = p_school_id;
    if p_amount is not null then
      if p_amount < 0 then
        raise exception 'The charge cannot be negative.';
      end if;
      v_charge := p_amount;
    elsif v_fs.damaged_book_fine_type = 'fixed_amount' then
      v_charge := coalesce(v_fs.damaged_book_fixed_amount, 0);
    else
      v_charge := coalesce(v_copy.purchase_price, 0);
    end if;
  end if;

  update public.library_book_copies set status = 'damaged', condition = 'damaged' where id = p_copy_id;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, member_id, copy_id, book_id, loan_id, amount, notes, performed_by)
  values
    (p_school_id, v_txn_no, 'damaged', v_loan.member_id, p_copy_id, v_copy.book_id, v_loan.id, v_charge, p_notes, p_performed_by)
  returning id into v_txn_id;

  return jsonb_build_object(
    'transaction_id', v_txn_id, 'loan_id', v_loan.id, 'member_id', v_loan.member_id, 'amount', v_charge
  );
end $$;

revoke all on function public.library_report_damaged(uuid, uuid, uuid, numeric, text, uuid) from public, anon;
grant execute on function public.library_report_damaged(uuid, uuid, uuid, numeric, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 7. Replace / Write-off — the only two things that can happen to a copy    */
/*    already sitting at status = 'lost' or 'damaged'. Both retire the copy  */
/*    (status = 'withdrawn', the same terminal status a plain retirement     */
/*    already uses per L2); replace additionally inserts a fresh copy row,   */
/*    which runs through assign_library_book_copy_defaults() (L2/L7) exactly */
/*    like any other copy insert — new accession number, barcode, QR.        */
/* -------------------------------------------------------------------------- */
create or replace function public.library_resolve_lost_damaged_copy(
  p_school_id uuid, p_copy_id uuid, p_action text, p_notes text, p_performed_by uuid
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_copy   public.library_book_copies;
  v_new_id uuid;
  v_txn_no text;
begin
  if p_action not in ('write_off', 'replace') then
    raise exception 'Unknown action: %', p_action;
  end if;

  select * into v_copy from public.library_book_copies
   where id = p_copy_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Copy not found.';
  end if;
  if v_copy.status not in ('lost', 'damaged') then
    raise exception 'Only a copy already reported lost or damaged can be resolved.';
  end if;

  update public.library_book_copies set status = 'withdrawn' where id = p_copy_id;

  if p_action = 'replace' then
    insert into public.library_book_copies (school_id, book_id, library_id, location_id, condition, status)
    values (p_school_id, v_copy.book_id, v_copy.library_id, v_copy.location_id, 'new', 'available')
    returning id into v_new_id;

    update public.library_book_copies set replaced_by_copy_id = v_new_id where id = p_copy_id;
  end if;

  v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
  insert into public.library_transactions
    (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
  values (
    p_school_id, v_txn_no, 'stock_adjustment', p_copy_id, v_copy.book_id,
    coalesce(p_notes, '') || (case when p_action = 'replace' then ' (replaced)' else ' (written off)' end),
    p_performed_by
  );

  return coalesce(v_new_id, p_copy_id);
end $$;

revoke all on function public.library_resolve_lost_damaged_copy(uuid, uuid, text, text, uuid) from public, anon;
grant execute on function public.library_resolve_lost_damaged_copy(uuid, uuid, text, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. Copy Transfer — one RPC, immediate effect, one 'transfer' row per copy.*/
/*    A currently-issued copy cannot be relocated (it isn't on the shelf to  */
/*    move). Per-copy library resolution (not one upfront destination) so a  */
/*    batch can legitimately span copies that started in different           */
/*    libraries, all landing at the same destination.                       */
/* -------------------------------------------------------------------------- */
create or replace function public.library_transfer_copies(
  p_school_id uuid, p_copy_ids uuid[], p_library_id uuid, p_location_id uuid, p_notes text, p_performed_by uuid
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_copy        public.library_book_copies;
  v_copy_id     uuid;
  v_dest_library uuid;
  v_count       integer := 0;
  v_txn_no      text;
begin
  if p_copy_ids is null or array_length(p_copy_ids, 1) is null then
    raise exception 'Select at least one copy to transfer.';
  end if;
  if p_library_id is null and p_location_id is null then
    raise exception 'Pick a destination library or location.';
  end if;

  foreach v_copy_id in array p_copy_ids loop
    select * into v_copy from public.library_book_copies
     where id = v_copy_id and school_id = p_school_id for update;
    if not found then
      raise exception 'One of the selected copies was not found.';
    end if;
    if v_copy.status = 'issued' then
      raise exception 'One of the selected copies is currently issued and cannot be relocated.';
    end if;

    v_dest_library := coalesce(p_library_id, v_copy.library_id);

    if p_location_id is not null and not exists (
      select 1 from public.library_locations
       where id = p_location_id and school_id = p_school_id and library_id = v_dest_library
    ) then
      raise exception 'The destination location does not belong to the destination library.';
    end if;

    update public.library_book_copies
       set library_id  = v_dest_library,
           location_id = case
                           when p_location_id is not null then p_location_id
                           when p_library_id is not null then null
                           else location_id
                         end
     where id = v_copy_id;

    v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
    insert into public.library_transactions
      (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
    values (p_school_id, v_txn_no, 'transfer', v_copy_id, v_copy.book_id, p_notes, p_performed_by);

    v_count := v_count + 1;
  end loop;

  return v_count;
end $$;

revoke all on function public.library_transfer_copies(uuid, uuid[], uuid, uuid, text, uuid) from public, anon;
grant execute on function public.library_transfer_copies(uuid, uuid[], uuid, uuid, text, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 9. Prove it                                                                */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school    uuid;
  v_session   uuid;
  v_libraryA  uuid;
  v_libraryB  uuid;
  v_locA      uuid;
  v_locB      uuid;
  v_mtype     uuid;
  v_bt        uuid;
  v_cat       uuid;
  v_lang      uuid;
  v_book      uuid;
  v_copyLost  uuid;
  v_copyDmg   uuid;
  v_copyXfer  uuid;
  v_student   uuid;
  v_member    uuid;
  v_studentB  uuid;
  v_memberB   uuid;
  v_studentC  uuid;
  v_memberC   uuid;
  v_loan_id   uuid;
  v_damage    jsonb;
  v_replaced  uuid;
  v_moved     integer;
  v_row       record;
begin
  insert into public.schools (name, code) values ('zz-probe-0214', 'zzp0214') returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Main', 'MAIN') returning id into v_libraryA;
  insert into public.libraries (school_id, library_name, library_code)
    values (v_school, 'Junior', 'JUNIOR') returning id into v_libraryB;
  insert into public.library_locations (school_id, library_id, location_type, name, code)
    values (v_school, v_libraryA, 'shelf', 'Shelf 1', 'A-S1') returning id into v_locA;
  insert into public.library_locations (school_id, library_id, location_type, name, code)
    values (v_school, v_libraryB, 'shelf', 'Shelf 1', 'B-S1') returning id into v_locB;

  insert into public.library_membership_types
    (school_id, name, max_books, loan_period_days, max_renewals, renewal_allowed, reservation_allowed, overdue_restriction)
    values (v_school, 'Student', 3, 14, 1, true, true, true) returning id into v_mtype;
  insert into public.library_book_types (school_id, name) values (v_school, 'Story') returning id into v_bt;
  insert into public.library_categories (school_id, name) values (v_school, 'Fiction') returning id into v_cat;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_lang;
  insert into public.library_issue_rules (school_id) values (v_school);
  insert into public.library_fine_settings
    (school_id, fine_type, grace_period_days, fine_per_day, maximum_fine,
     lost_book_fine_type, lost_book_fixed_amount, damaged_book_fine_type, damaged_book_fixed_amount)
    values (v_school, 'per_day', 0, 5, 100, 'replacement_cost', null, 'fixed_amount', 40);

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
    values (v_school, 'Probe Novel', v_bt, v_cat, v_lang) returning id into v_book;
  insert into public.library_book_copies (school_id, book_id, library_id, location_id, purchase_price)
    values (v_school, v_book, v_libraryA, v_locA, 250) returning id into v_copyLost;
  insert into public.library_book_copies (school_id, book_id, library_id, location_id)
    values (v_school, v_book, v_libraryA, v_locA) returning id into v_copyDmg;
  insert into public.library_book_copies (school_id, book_id, library_id, location_id)
    values (v_school, v_book, v_libraryA, v_locA) returning id into v_copyXfer;

  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Dara', 'D-0214') returning id into v_student;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_student, v_mtype) returning id into v_member;
  -- A second, charge-free member — kept separate from v_member so the final
  -- "issued copy cannot be relocated" check below doesn't trip over v_member's
  -- own pending lost/damaged charges via library_issue_rules'
  -- pending_fine_restriction (true by default; correctly wired by this very
  -- migration to also see a lost/damaged charge, not just an overdue one).
  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Emma', 'E-0214') returning id into v_studentB;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_studentB, v_mtype) returning id into v_memberB;

  -- A third, likewise charge-free member. The damaged-book leg below issues a
  -- copy too, and v_member is carrying its 150 lost charge by then — the same
  -- pending_fine_restriction that v_memberB exists to dodge would refuse it.
  insert into public.students (school_id, academic_session_id, first_name, admission_no)
    values (v_school, v_session, 'Farah', 'F-0214') returning id into v_studentC;
  insert into public.library_members (school_id, member_type, member_id, membership_type_id)
    values (v_school, 'student', v_studentC, v_mtype) returning id into v_memberC;

  -- Report Lost: only an open loan qualifies.
  v_loan_id := public.library_issue_book(v_school, v_copyLost, v_member, null);
  begin
    perform public.library_report_lost(v_school, gen_random_uuid(), null, null, null);
    raise exception '0214: reporting a nonexistent loan lost was not refused';
  exception when others then
    if sqlerrm not like '%not currently open%' then raise; end if;
  end;

  perform public.library_report_lost(v_school, v_loan_id, null, 'left on the bus', null);
  if (select status from public.library_loans where id = v_loan_id) <> 'lost' then
    raise exception '0214: loan should be lost after library_report_lost';
  end if;
  if (select status from public.library_book_copies where id = v_copyLost) <> 'lost' then
    raise exception '0214: copy should be lost after library_report_lost';
  end if;
  -- replacement_cost, no override -> charged the copy's own purchase_price (250).
  select * into v_row from public.vw_library_loans where id = v_loan_id;
  if v_row.fine_outstanding <> 250 then
    raise exception '0214: lost loan should owe 250 (replacement cost), got %', v_row.fine_outstanding;
  end if;

  -- Collectible through the ordinary fine RPC, unmodified.
  perform public.library_collect_fine(v_school, v_loan_id, 100, null);
  select * into v_row from public.vw_library_loans where id = v_loan_id;
  if v_row.fine_outstanding <> 150 then
    raise exception '0214: after collecting 100 of a lost charge, 150 should remain, got %', v_row.fine_outstanding;
  end if;

  -- A withdrawn/lost copy is excluded from total_copies (3 copies made, 1 now lost).
  if (select total_copies from public.vw_library_book_catalogue where id = v_book) <> 3 then
    raise exception '0214: lost is not withdrawn yet, total_copies should still count it';
  end if;

  -- Write it off: copy becomes withdrawn, drops out of total_copies.
  perform public.library_resolve_lost_damaged_copy(v_school, v_copyLost, 'write_off', 'unrecoverable', null);
  if (select status from public.library_book_copies where id = v_copyLost) <> 'withdrawn' then
    raise exception '0214: written-off copy should be withdrawn';
  end if;
  if (select total_copies from public.vw_library_book_catalogue where id = v_book) <> 2 then
    raise exception '0214: withdrawn copy should no longer count toward total_copies, got %',
      (select total_copies from public.vw_library_book_catalogue where id = v_book);
  end if;
  -- Already resolved — cannot be resolved twice.
  begin
    perform public.library_resolve_lost_damaged_copy(v_school, v_copyLost, 'write_off', null, null);
    raise exception '0214: resolving an already-withdrawn copy was not refused';
  exception when others then
    if sqlerrm not like '%already reported lost or damaged%' then raise; end if;
  end;

  -- Report Damaged: issue+return v_copyDmg, then charge the (returned) loan.
  v_loan_id := public.library_issue_book(v_school, v_copyDmg, v_memberC, null);
  begin
    perform public.library_report_damaged(v_school, v_copyDmg, null, null, null, null);
    raise exception '0214: reporting an issued copy damaged was not refused';
  exception when others then
    if sqlerrm not like '%currently issued%' then raise; end if;
  end;

  perform public.library_return_book(v_school, v_copyDmg, 'damaged', null);
  v_damage := public.library_report_damaged(v_school, v_copyDmg, null, null, 'torn spine', null);
  if (v_damage ->> 'amount')::numeric <> 40 then
    raise exception '0214: damaged-book fixed charge should be 40, got %', v_damage ->> 'amount';
  end if;
  if (select status from public.library_book_copies where id = v_copyDmg) <> 'damaged' then
    raise exception '0214: copy should be damaged after library_report_damaged';
  end if;

  -- Replace it: old copy withdrawn, new copy available with a fresh accession number.
  v_replaced := public.library_resolve_lost_damaged_copy(v_school, v_copyDmg, 'replace', 'binding beyond repair', null);
  if v_replaced = v_copyDmg then
    raise exception '0214: replace should return a NEW copy id, not the old one';
  end if;
  if (select status from public.library_book_copies where id = v_replaced) <> 'available' then
    raise exception '0214: the replacement copy should be available';
  end if;
  if (select replaced_by_copy_id from public.library_book_copies where id = v_copyDmg) <> v_replaced then
    raise exception '0214: the old copy should point at its replacement';
  end if;

  -- A shelf copy with no loan history: damage recorded, nobody charged.
  v_damage := public.library_report_damaged(v_school, v_copyXfer, null, null, 'found torn on the shelf', null);
  if v_damage ->> 'loan_id' is not null or (v_damage ->> 'amount')::numeric <> 0 then
    raise exception '0214: a shelf copy with no loan history should carry no charge';
  end if;
  -- Undo that for the transfer test below — a plain status reset, no RPC needed for a probe fixture.
  update public.library_book_copies set status = 'available', condition = 'new' where id = v_copyXfer;

  -- Copy Transfer: move it across libraries and into a specific shelf.
  v_moved := public.library_transfer_copies(
    v_school, array[v_copyXfer], v_libraryB, v_locB, 'reallocated to junior section', null
  );
  if v_moved <> 1 then
    raise exception '0214: expected exactly 1 copy moved, got %', v_moved;
  end if;
  select * into v_row from public.library_book_copies where id = v_copyXfer;
  if v_row.library_id <> v_libraryB or v_row.location_id <> v_locB then
    raise exception '0214: transferred copy should sit at the destination library/location';
  end if;
  if (select count(*) from public.library_transactions
       where copy_id = v_copyXfer and transaction_type = 'transfer') <> 1 then
    raise exception '0214: transfer should log exactly one transfer transaction';
  end if;

  -- A location belonging to the wrong library is refused.
  begin
    perform public.library_transfer_copies(v_school, array[v_copyXfer], v_libraryA, v_locB, null, null);
    raise exception '0214: transferring into a mismatched library/location pair was not refused';
  exception when others then
    if sqlerrm not like '%does not belong to the destination library%' then raise; end if;
  end;

  -- An issued copy cannot be relocated.
  v_loan_id := public.library_issue_book(v_school, v_copyXfer, v_memberB, null);
  begin
    perform public.library_transfer_copies(v_school, array[v_copyXfer], v_libraryA, null, null, null);
    raise exception '0214: transferring a currently-issued copy was not refused';
  exception when others then
    if sqlerrm not like '%cannot be relocated%' then raise; end if;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
