-- 0329_tenant_guard_sweep.sql
--
-- The tenant boundary, re-applied to every module built after 0287.
--
-- 0287 closed this hole for the fee module: a `security definer` function that
-- takes the school to act on as a PARAMETER runs past RLS, so naming somebody
-- else's school id is enough to read or write their data. That fix held --
-- `next_fee_receipt_no` and its two siblings are service_role only to this day.
-- Every module written since re-introduced the same shape. On 2026-09-07 there
-- were 96 such functions, 70 of them reachable from a browser with no caller
-- check of any kind, against 3 calling `assert_tenant`.
--
-- Two of them, proven in a rolled-back transaction before this migration:
--
--   as bare role anon:
--     select public.next_admission_number('<school uuid>','enquiry')  ->  ENQ0002
--
--   as authenticated, sub = a user belonging to no school:
--     exam_default_term('<other school uuid>', null)  reached
--     "insert into public.terms" for that school and failed on a NOT NULL
--     constraint -- not on authorisation.
--
-- ── The three moves, and why each function got the one it got ───────────────
--
-- A. REVOKE to service_role. Nothing in src/ reaches these over `.rpc()`; they
--    are called with the admin client or from inside another definer function,
--    and an internal call is unaffected by a revoke because the effective user
--    inside a definer body is the owner.
--
-- B. REVOKE anon, keep authenticated. The app calls these as the signed-in
--    user, so the grant has to stay -- but nothing anonymous has business on
--    any of them. `assert_tenant` alone would NOT have covered this: it returns
--    early when `auth.role()` is not 'authenticated', so it is a no-op for anon.
--
-- C. assert_tenant(). Still reachable cross-tenant by a signed-in user, and
--    they write. plpgsql only, so the guard goes in as a plain statement; the
--    bodies below are the live definitions with that one line added and nothing
--    else changed.
--
-- ── What this migration deliberately does NOT touch ─────────────────────────
--
--   * The 17 `portal_*` functions. Anonymous IS the caller -- that is the
--     public admission portal -- and they are keyed by school + phone or
--     reference. Guarding them by tenant would switch the portal off.
--   * `record_login`. It records FAILED logins, which happen before there is a
--     session, so it has to stay open to anon.
--   * `message_approval_allows_self` / `message_approval_route`. Both are
--     called by `guard_communication_send`, which is SECURITY INVOKER -- a
--     revoke here stops a teacher sending a message at all. They return
--     approval-routing config, so the exposure is a read of another school's
--     settings, not its data. Left as they are, on purpose, and noted.
--   * The `*_template_for` family, for the reason 0287 already recorded: they
--     return a bare uuid whose content RLS still protects.
--   * The sql-language overloads of `next_series_no` and `preview_series_no`.
--     A guard cannot go in as a statement in a sql function -- but neither
--     needs one. Both are four-argument wrappers whose whole body delegates to
--     the plpgsql sibling guarded below (4 args -> 8 -> the 9-arg default, and
--     4 -> the 8-arg), so the assert runs inside the callee. Checked against
--     pg_proc rather than assumed: those are the only two overloads of each.

begin;

-- ── A. Not callable from a browser at all ──────────────────────────────────

revoke all on function public.activate_membership(uuid, uuid) from public, anon, authenticated;
revoke all on function public.admission_form_for(uuid, text, text) from public, anon, authenticated;
revoke all on function public.enter_parent_door(uuid, uuid) from public, anon, authenticated;
revoke all on function public.exam_default_term(uuid, uuid) from public, anon, authenticated;
revoke all on function public.grade_for(uuid, numeric, uuid) from public, anon, authenticated;
revoke all on function public.grade_for(uuid, numeric) from public, anon, authenticated;
revoke all on function public.leave_day_class(uuid, date) from public, anon, authenticated;
revoke all on function public.next_admission_number(uuid, text) from public, anon, authenticated;
revoke all on function public.next_document_no(uuid, text, text, integer) from public, anon, authenticated;
revoke all on function public.next_tc_no(uuid) from public, anon, authenticated;
revoke all on function public.payroll_days(date, date, uuid) from public, anon, authenticated;
revoke all on function public.payroll_round(numeric, uuid) from public, anon, authenticated;
revoke all on function public.seed_certificate_no_token(uuid) from public, anon, authenticated;
revoke all on function public.seed_report_card_tokens(uuid) from public, anon, authenticated;
revoke all on function public.seed_school_defaults(uuid) from public, anon, authenticated;
revoke all on function public.seed_signatory_tokens(uuid) from public, anon, authenticated;
revoke all on function public.seed_tenant_settings(uuid) from public, anon, authenticated;
revoke all on function public.series_single_head(uuid, jsonb) from public, anon, authenticated;

-- ── B. Signed-in callers only; anon loses the grant ────────────────────────
revoke all on function public.count_leave_days(uuid, date, date, boolean) from public, anon;
grant execute on function public.count_leave_days(uuid, date, date, boolean) to authenticated, service_role;
revoke all on function public.effective_leave_policy(uuid, uuid, date) from public, anon;
grant execute on function public.effective_leave_policy(uuid, uuid, date) to authenticated, service_role;
revoke all on function public.ensure_parent_role(uuid) from public, anon;
grant execute on function public.ensure_parent_role(uuid) to authenticated, service_role;
revoke all on function public.leave_year_bounds(uuid, integer) from public, anon;
grant execute on function public.leave_year_bounds(uuid, integer) to authenticated, service_role;
revoke all on function public.leave_year_for(uuid, date) from public, anon;
grant execute on function public.leave_year_for(uuid, date) to authenticated, service_role;
revoke all on function public.next_biometric_pin(uuid) from public, anon;
grant execute on function public.next_biometric_pin(uuid) to authenticated, service_role;
revoke all on function public.next_letter_no(uuid, text, text) from public, anon;
grant execute on function public.next_letter_no(uuid, text, text) to authenticated, service_role;
revoke all on function public.school_takes_payments_online(uuid) from public, anon;
grant execute on function public.school_takes_payments_online(uuid) to authenticated, service_role;

-- ── C. The caller must own the school it names ─────────────────────────────

-- public.count_leave_days(uuid, date, date, boolean)
CREATE OR REPLACE FUNCTION public.count_leave_days(p_school uuid, p_start date, p_end date, p_half_day boolean DEFAULT false)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_sandwich boolean;
  v_first    date;
  v_last     date;
  v_count    numeric := 0;
  v_date     date;
begin
  perform public.assert_tenant(p_school);
  if p_half_day then
    -- Only ever a single, otherwise-working date; the caller validates the
    -- single-date part before this is trusted for a decision.
    return case
      when public.leave_day_class(p_school, p_start) = 'working' then 0.5
      else 0
    end;
  end if;

  select coalesce(sandwich_rule, false) into v_sandwich
    from public.leave_settings where school_id = p_school;

  if not coalesce(v_sandwich, false) then
    v_date := p_start;
    while v_date <= p_end loop
      if public.leave_day_class(p_school, v_date) = 'working' then
        v_count := v_count + 1;
      end if;
      v_date := v_date + 1;
    end loop;
    return v_count;
  end if;

  -- Sandwich: find the first and last WORKING day in the range, then charge
  -- every calendar day between them inclusive.
  v_first := null;
  v_date := p_start;
  while v_date <= p_end loop
    if public.leave_day_class(p_school, v_date) = 'working' then
      if v_first is null then v_first := v_date; end if;
      v_last := v_date;
    end if;
    v_date := v_date + 1;
  end loop;

  if v_first is null then
    return 0;
  end if;

  return (v_last - v_first) + 1;
end;
$function$
;

-- public.ensure_parent_role(uuid)
CREATE OR REPLACE FUNCTION public.ensure_parent_role(p_school_id uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_role_id uuid;
  v_page    text;
  -- page_key, can_view, can_edit, can_print
  v_pages constant text[][] := array[
    array['parent_children',   't', 'f', 'f'],
    array['parent_attendance', 't', 'f', 'f'],
    array['parent_results',    't', 'f', 't'],
    array['parent_fees',       't', 'f', 't'],
    array['parent_leave',      't', 't', 'f'],
    array['parent_notices',    't', 'f', 'f'],
    array['parent_calendar',   't', 'f', 'f'],
    array['parent_chat',       't', 't', 'f'],
    array['parent_transport',  't', 'f', 'f'],
    array['parent_documents',  't', 'f', 'f'],
    array['parent_library',    't', 'f', 'f'],
    array['parent_forms',      't', 't', 'f'],
    array['parent_profile',    't', 'f', 'f']
  ];
  i int;
begin
  perform public.assert_tenant(p_school_id);
  select id into v_role_id
    from public.roles
   where school_id = p_school_id and name = 'Parent';

  if v_role_id is null then
    insert into public.roles (school_id, name, description, is_system, scope)
    values (p_school_id, 'Parent',
            'What a parent sees in the family portal', true, 'parent')
    on conflict (school_id, name) do nothing
    returning id into v_role_id;

    if v_role_id is null then
      select id into v_role_id from public.roles
       where school_id = p_school_id and name = 'Parent';
    end if;
  end if;

  update public.roles set scope = 'parent', is_system = true
   where id = v_role_id and scope <> 'parent';

  for i in 1 .. array_length(v_pages, 1) loop
    v_page := v_pages[i][1];
    insert into public.role_permissions
      (school_id, role_id, page_key, can_view, can_edit, can_print)
    values
      (p_school_id, v_role_id, v_page,
       v_pages[i][2] = 't', v_pages[i][3] = 't', v_pages[i][4] = 't')
    on conflict (role_id, page_key) do nothing;
  end loop;

  return v_role_id;
end $function$
;

-- public.library_cancel_stock_verification_session(uuid, uuid, uuid, text)
CREATE OR REPLACE FUNCTION public.library_cancel_stock_verification_session(p_session_id uuid, p_school_id uuid, p_performed_by uuid, p_reason text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
begin
  perform public.assert_tenant(p_school_id);
  select status into v_status from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if v_status is null then
    raise exception 'Verification session not found.';
  end if;
  if v_status <> 'open' then
    raise exception 'Only an open session can be cancelled.';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reason is required to cancel.';
  end if;

  update public.library_stock_verification_sessions
     set status = 'cancelled', decided_at = now(), decided_by = p_performed_by, decision_remark = p_reason
   where id = p_session_id;
end $function$
;

-- public.library_complete_stock_verification_scan(uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.library_complete_stock_verification_scan(p_session_id uuid, p_school_id uuid, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session   public.library_stock_verification_sessions;
  v_scope_ids uuid[];
  v_copy      record;
begin
  perform public.assert_tenant(p_school_id);
  select * into v_session from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Verification session not found.';
  end if;
  if v_session.status <> 'open' then
    raise exception 'Only an open session can be completed.';
  end if;

  if v_session.location_id is not null then
    with recursive scope as (
      select id from public.library_locations where id = v_session.location_id
      union all
      select l.id from public.library_locations l join scope s on l.parent_id = s.id
    )
    select array_agg(id) into v_scope_ids from scope;
  end if;

  -- Missing: at-rest, in scope, never scanned in this session.
  insert into public.library_stock_verification_discrepancies
    (school_id, session_id, discrepancy_type, copy_id, book_id, expected_location_id)
  select p_school_id, p_session_id, 'missing', c.id, c.book_id, c.location_id
    from public.library_book_copies c
   where c.school_id = p_school_id
     and c.library_id = v_session.library_id
     and c.status in ('available', 'reserved', 'repair', 'missing')
     and (v_scope_ids is null or c.location_id = any(v_scope_ids))
     and not exists (
       select 1 from public.library_stock_verification_scans s
        where s.session_id = p_session_id and s.copy_id = c.id
     );

  -- Found copies, classified. distinct: a copy scanned twice is one finding.
  for v_copy in
    select distinct c.id, c.book_id, c.library_id, c.status, c.location_id
      from public.library_stock_verification_scans s
      join public.library_book_copies c on c.id = s.copy_id
     where s.session_id = p_session_id and s.copy_id is not null
  loop
    if v_copy.library_id <> v_session.library_id then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'wrong_library', v_copy.id, v_copy.book_id);
      continue;
    end if;

    if v_session.location_id is not null
       and (v_copy.location_id is null or not (v_copy.location_id = any(v_scope_ids))) then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id, expected_location_id, observed_location_id)
      values
        (p_school_id, p_session_id, 'unexpected_location', v_copy.id, v_copy.book_id,
         v_copy.location_id, v_session.location_id);
    end if;

    if v_copy.status = 'missing' then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'recovered', v_copy.id, v_copy.book_id);
    elsif v_copy.status = 'issued' then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'unexpected_issued', v_copy.id, v_copy.book_id);
    elsif v_copy.status in ('lost', 'damaged') then
      insert into public.library_stock_verification_discrepancies
        (school_id, session_id, discrepancy_type, copy_id, book_id)
      values (p_school_id, p_session_id, 'unexpected_lost_damaged', v_copy.id, v_copy.book_id);
    end if;
  end loop;

  -- Unrecognized scans: informational only, deduped by code.
  insert into public.library_stock_verification_discrepancies
    (school_id, session_id, discrepancy_type, notes)
  select distinct p_school_id, p_session_id, 'unrecognized_code', s.scanned_code
    from public.library_stock_verification_scans s
   where s.session_id = p_session_id and s.copy_id is null;

  update public.library_stock_verification_sessions
     set status = 'pending_approval', completed_at = now(), completed_by = p_performed_by
   where id = p_session_id;

  return p_session_id;
end $function$
;

-- public.library_create_reservation(uuid, uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.library_create_reservation(p_school_id uuid, p_book_id uuid, p_member_id uuid, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_member public.library_members;
  v_mtype  public.library_membership_types;
  v_book   public.library_books;
  v_queue  integer;
  v_reservation_id uuid;
  v_txn_no text;
begin
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.library_decide_stock_verification(uuid, uuid, text, uuid, text)
CREATE OR REPLACE FUNCTION public.library_decide_stock_verification(p_session_id uuid, p_school_id uuid, p_decision text, p_performed_by uuid, p_remark text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_session public.library_stock_verification_sessions;
  v_d       record;
  v_txn_no  text;
begin
  perform public.assert_tenant(p_school_id);
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Unknown decision: %', p_decision;
  end if;

  select * into v_session from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Verification session not found.';
  end if;
  if v_session.status <> 'pending_approval' then
    raise exception 'Only a session awaiting approval can be decided.';
  end if;
  if p_decision = 'rejected' and (p_remark is null or btrim(p_remark) = '') then
    raise exception 'A reason is required to reject.';
  end if;

  if p_decision = 'approved' then
    for v_d in
      select * from public.library_stock_verification_discrepancies where session_id = p_session_id
    loop
      if v_d.discrepancy_type = 'missing' then
        update public.library_book_copies set status = 'missing'
         where id = v_d.copy_id and status in ('available', 'reserved', 'repair');
        if found then
          v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
          insert into public.library_transactions
            (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
          values (p_school_id, v_txn_no, 'stock_adjustment', v_d.copy_id, v_d.book_id,
                  'Not found — ' || v_session.session_number, p_performed_by);
        end if;

      elsif v_d.discrepancy_type = 'unexpected_location' then
        update public.library_book_copies set location_id = v_d.observed_location_id
         where id = v_d.copy_id;
        v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
        insert into public.library_transactions
          (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
        values (p_school_id, v_txn_no, 'transfer', v_d.copy_id, v_d.book_id,
                'Relocated per stock verification ' || v_session.session_number, p_performed_by);

      elsif v_d.discrepancy_type = 'recovered' then
        update public.library_book_copies set status = 'available'
         where id = v_d.copy_id and status = 'missing';
        if found then
          v_txn_no := public.next_series_no(p_school_id, 'library_transaction');
          insert into public.library_transactions
            (school_id, transaction_no, transaction_type, copy_id, book_id, notes, performed_by)
          values (p_school_id, v_txn_no, 'stock_adjustment', v_d.copy_id, v_d.book_id,
                  'Found — ' || v_session.session_number, p_performed_by);
        end if;
      end if;
      -- wrong_library / unexpected_issued / unexpected_lost_damaged / unrecognized_code: no automatic action.
    end loop;
  end if;

  update public.library_stock_verification_sessions
     set status = p_decision, decided_at = now(), decided_by = p_performed_by, decision_remark = p_remark
   where id = p_session_id;
end $function$
;

-- public.library_issue_book(uuid, uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.library_issue_book(p_school_id uuid, p_copy_id uuid, p_member_id uuid, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.library_renew_loan(uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.library_renew_loan(p_school_id uuid, p_loan_id uuid, p_performed_by uuid)
 RETURNS date
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_loan   public.library_loans;
  v_member public.library_members;
  v_mtype  public.library_membership_types;
  v_new_due date;
  v_txn_no text;
begin
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.library_report_damaged(uuid, uuid, uuid, numeric, text, uuid)
CREATE OR REPLACE FUNCTION public.library_report_damaged(p_school_id uuid, p_copy_id uuid, p_loan_id uuid, p_amount numeric, p_notes text, p_performed_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_copy   public.library_book_copies;
  v_loan   public.library_loans;
  v_fs     public.library_fine_settings;
  v_charge numeric := 0;
  v_txn_no text;
  v_txn_id uuid;
begin
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.library_report_lost(uuid, uuid, numeric, text, uuid)
CREATE OR REPLACE FUNCTION public.library_report_lost(p_school_id uuid, p_loan_id uuid, p_amount numeric, p_notes text, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_loan   public.library_loans;
  v_copy   public.library_book_copies;
  v_fs     public.library_fine_settings;
  v_charge numeric;
  v_txn_no text;
begin
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.library_resolve_lost_damaged_copy(uuid, uuid, text, text, uuid)
CREATE OR REPLACE FUNCTION public.library_resolve_lost_damaged_copy(p_school_id uuid, p_copy_id uuid, p_action text, p_notes text, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_copy   public.library_book_copies;
  v_new_id uuid;
  v_txn_no text;
begin
  perform public.assert_tenant(p_school_id);
  if p_action not in ('write_off', 'replace') then
    raise exception 'Unknown action: %', p_action;
  end if;

  select * into v_copy from public.library_book_copies
   where id = p_copy_id and school_id = p_school_id for update;
  if not found then
    raise exception 'Copy not found.';
  end if;
  if v_copy.status not in ('lost', 'damaged', 'missing') then
    raise exception 'Only a copy already reported lost, damaged, or missing can be resolved.';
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
end $function$
;

-- public.library_return_book(uuid, uuid, text, uuid)
CREATE OR REPLACE FUNCTION public.library_return_book(p_school_id uuid, p_copy_id uuid, p_condition text, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_copy      public.library_book_copies;
  v_loan      public.library_loans;
  v_next_res  public.library_reservations;
  v_new_status text;
  v_txn_no    text;
begin
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.library_scan_stock_verification(uuid, uuid, text, uuid)
CREATE OR REPLACE FUNCTION public.library_scan_stock_verification(p_session_id uuid, p_school_id uuid, p_code text, p_performed_by uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_status text;
  v_copy   public.library_book_copies;
  v_book   public.library_books;
begin
  perform public.assert_tenant(p_school_id);
  select status into v_status from public.library_stock_verification_sessions
   where id = p_session_id and school_id = p_school_id for update;
  if v_status is null then
    raise exception 'Verification session not found.';
  end if;
  if v_status <> 'open' then
    raise exception 'This session is no longer open to scanning.';
  end if;

  select * into v_copy from public.library_book_copies
   where school_id = p_school_id and (barcode = p_code or accession_number = p_code)
   limit 1;

  if v_copy.id is not null then
    select * into v_book from public.library_books where id = v_copy.book_id;
  end if;

  insert into public.library_stock_verification_scans
    (school_id, session_id, scanned_code, copy_id, scanned_by)
  values (p_school_id, p_session_id, p_code, v_copy.id, p_performed_by);

  return jsonb_build_object(
    'matched', v_copy.id is not null,
    'copy_id', v_copy.id,
    'book_title', v_book.title,
    'status', v_copy.status,
    'same_library', v_copy.id is not null and v_copy.library_id = (
      select library_id from public.library_stock_verification_sessions where id = p_session_id
    )
  );
end $function$
;

-- public.library_start_stock_verification_session(uuid, uuid, uuid, text, uuid)
CREATE OR REPLACE FUNCTION public.library_start_stock_verification_session(p_school_id uuid, p_library_id uuid, p_location_id uuid, p_notes text, p_performed_by uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_number text;
  v_id     uuid;
begin
  perform public.assert_tenant(p_school_id);
  if not exists (select 1 from public.libraries where id = p_library_id and school_id = p_school_id) then
    raise exception 'Library not found.';
  end if;
  if p_location_id is not null and not exists (
    select 1 from public.library_locations
     where id = p_location_id and school_id = p_school_id and library_id = p_library_id
  ) then
    raise exception 'That location does not belong to the chosen library.';
  end if;

  v_number := public.next_series_no(p_school_id, 'library_stock_verification');

  insert into public.library_stock_verification_sessions
    (school_id, session_number, library_id, location_id, notes, started_by)
  values (p_school_id, v_number, p_library_id, p_location_id, p_notes, p_performed_by)
  returning id into v_id;

  return v_id;
end $function$
;

-- public.library_transfer_copies(uuid, uuid[], uuid, uuid, text, uuid)
CREATE OR REPLACE FUNCTION public.library_transfer_copies(p_school_id uuid, p_copy_ids uuid[], p_library_id uuid, p_location_id uuid, p_notes text, p_performed_by uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_copy        public.library_book_copies;
  v_copy_id     uuid;
  v_dest_library uuid;
  v_count       integer := 0;
  v_txn_no      text;
begin
  perform public.assert_tenant(p_school_id);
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
end $function$
;

-- public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.next_series_no(p_school_id uuid, p_doc_type text, p_template text, p_class text, p_fee_type uuid, p_fee_category uuid, p_template_id uuid, p_class_id uuid, p_session_id uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_key       text;
  v_token     text;
  v_next      int;
begin
  perform public.assert_tenant(p_school_id);
  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id, p_session_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    -- A school that has configured nothing. 0089's built-in shape, and its
    -- three-way scope translated into the four switches.
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  -- The counter key is unchanged, and deliberately: a series claimed BY a year
  -- is one series with one counter. The year decides which series answers, not
  -- how many counters it keeps — that is what `reset_period` is for, and two
  -- mechanisms doing the same thing is how a register ends up with two.
  v_key := public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                     v_by_ftype, v_by_fcat,
                                     p_template, p_class, v_fee_name, v_cat_name);

  insert into public.document_counters (school_id, series, next, session_token)
  values (p_school_id, v_key, v_start,
          case when v_reset = 'yearly' then v_token else null end)
  on conflict (school_id, series) do nothing;

  -- Unchanged from 0089, down to the reading of an unstamped counter as
  -- current: turning the yearly restart on is a decision about next session,
  -- never an instruction to restart this afternoon.
  update public.document_counters c
     set next = case
                  when v_reset = 'yearly'
                       and c.session_token is not null
                       and c.session_token <> v_token
                  then v_start + 1
                  else c.next + 1
                end,
         session_token = case when v_reset = 'yearly' then v_token else null end
   where c.school_id = p_school_id and c.series = v_key
  returning c.next - 1 into v_next;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $function$
;

-- public.preview_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.preview_series_no(p_school_id uuid, p_doc_type text, p_template text, p_class text, p_fee_type uuid, p_fee_category uuid, p_template_id uuid, p_class_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row       public.number_series;
  v_name      text;
  v_prefix    text;
  v_suffix    text;
  v_pad       int;
  v_start     int;
  v_reset     text;
  v_scope     text;
  v_by_temp   boolean;
  v_by_class  boolean;
  v_by_ftype  boolean;
  v_by_fcat   boolean;
  v_fee_name  text;
  v_cat_name  text;
  v_token     text;
  v_next      int;
  v_seen      text;
begin
  perform public.assert_tenant(p_school_id);
  v_row := public.resolve_number_series(p_school_id, p_doc_type, p_template, p_class,
                                        p_fee_type, p_fee_category,
                                        p_template_id, p_class_id);

  if v_row.id is not null then
    v_name := v_row.name;
    v_prefix := v_row.prefix; v_suffix := v_row.suffix; v_pad := v_row.padding;
    v_start := v_row.start_number; v_reset := v_row.reset_period;
    v_by_temp := v_row.by_template; v_by_class := v_row.by_class;
    v_by_ftype := v_row.by_fee_type; v_by_fcat := v_row.by_fee_category;
  else
    select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
      into v_prefix, v_suffix, v_pad, v_start, v_scope, v_reset
      from public.number_series_defaults(p_doc_type) d;

    if v_prefix is null then
      raise exception 'Unknown numbering series: %', p_doc_type;
    end if;

    v_name := null;
    v_by_temp := v_scope in ('template', 'template_class');
    v_by_class := v_scope = 'template_class';
    v_by_ftype := false;
    v_by_fcat := false;
  end if;

  v_token := public.school_session_token(p_school_id);
  v_fee_name := public.series_dimension_name('fee_type', p_fee_type);
  v_cat_name := public.series_dimension_name('fee_category', p_fee_category);

  select c.next, c.session_token into v_next, v_seen
    from public.document_counters c
   where c.school_id = p_school_id
     and c.series = public.series_counter_key(p_doc_type, v_name, v_by_temp, v_by_class,
                                              v_by_ftype, v_by_fcat,
                                              p_template, p_class, v_fee_name, v_cat_name);

  if v_next is null
     or (v_reset = 'yearly' and v_seen is not null and v_seen <> v_token) then
    v_next := v_start;
  end if;

  return public.format_series_no(v_prefix, v_suffix, v_pad, v_next,
                                 v_token, p_template, p_class, v_fee_name, v_cat_name);
end $function$
;

-- public.resolve_number_series(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
CREATE OR REPLACE FUNCTION public.resolve_number_series(p_school_id uuid, p_doc_type text, p_template text DEFAULT NULL::text, p_class text DEFAULT NULL::text, p_fee_type uuid DEFAULT NULL::uuid, p_fee_category uuid DEFAULT NULL::uuid, p_template_id uuid DEFAULT NULL::uuid, p_class_id uuid DEFAULT NULL::uuid, p_session_id uuid DEFAULT NULL::uuid)
 RETURNS number_series
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_row public.number_series;
begin
  perform public.assert_tenant(p_school_id);
  -- Unchanged from 0094 apart from the academic year: the best-matching named
  -- run is the one every kind of target it carries is matched by. A series that
  -- names a year the document is not in fails that test and is passed over.
  select s.* into v_row
    from public.number_series s
   where s.school_id = p_school_id
     and s.doc_type = p_doc_type
     and s.name is not null
     and exists (select 1 from public.number_series_targets t where t.series_id = s.id)
     and not exists (
       select 1
         from (select distinct t.kind from public.number_series_targets t
                where t.series_id = s.id) k
        where not exists (
          select 1 from public.number_series_targets t
           where t.series_id = s.id
             and t.kind = k.kind
             and t.ref_id = case k.kind
                              when 'template'         then p_template_id
                              when 'class'            then p_class_id
                              when 'fee_type'         then p_fee_type
                              when 'fee_category'     then p_fee_category
                              when 'academic_session' then p_session_id
                            end))
   -- More kinds of target is more specific, and a more specific claim wins.
   order by (select count(distinct t.kind) from public.number_series_targets t
              where t.series_id = s.id) desc,
            s.sort_order,
            s.name
   limit 1;

  if found then
    return v_row;
  end if;

  select s.* into v_row
    from public.number_series s
   where s.school_id = p_school_id and s.doc_type = p_doc_type and s.name is null;

  if found then
    return v_row;
  end if;

  return null;
end $function$
;

-- public.series_highest_issued(uuid, text, text, text, integer)
CREATE OR REPLACE FUNCTION public.series_highest_issued(p_school_id uuid, p_doc_type text, p_prefix text, p_suffix text, p_pad integer)
 RETURNS integer
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r        record;
  v_found  text;
  v_max    int := 0;
  v_this   int;
begin
  perform public.assert_tenant(p_school_id);
  -- A prefix carrying a token spans several namespaces at once — ADM/2025-26/
  -- and ADM/2026-27/ are different runs — so "the highest issued" has no single
  -- answer and the caller is told nothing rather than something wrong.
  if p_prefix is null
     or p_prefix like '%{%'
     or coalesce(p_suffix, '') like '%{%' then
    return 0;
  end if;

  for r in
    select src.tbl, src.col
      from (values
        ('enquiry',              'admission_enquiries', 'enquiry_no'),
        ('application',          'admission_enquiries', 'application_no'),
        ('admission',            'admission_enquiries', 'admission_no'),
        ('admission',            'students',            'admission_no'),
        ('receipt',              'fee_receipts',        'receipt_no'),
        ('challan',              'fee_challans',        'challan_no'),
        ('refund',               'fee_refunds',         'refund_no'),
        ('transfer_certificate', 'student_exits',       'tc_no'),
        ('employee',             'staff',               'employee_no'),
        -- Both fee certificates are registered in `issued_documents`, so the
        -- guard has a real source for them — unlike `letter`, which shares that
        -- table but is numbered per design and per class and therefore has no
        -- single position to compare against. No `kind` predicate is needed:
        -- the prefix, the width and the suffix must all match exactly, and a
        -- guard that looks at one row too many errs towards refusing to wind a
        -- counter back, which is the safe direction.
        ('fee_paid_certificate', 'issued_documents',    'document_no'),
        ('fee_due_certificate',  'issued_documents',    'document_no')
      ) as src(doc, tbl, col)
     where src.doc = p_doc_type
  loop
    -- Only numbers of exactly the shape being configured are comparable — same
    -- prefix, same width, same suffix — and among those, for a fixed width, the
    -- lexicographically greatest is also the numerically greatest. That is what
    -- makes this one indexed row rather than a scan of the receipt book.
    --
    -- Reset first: `execute … into` assigns null when a source has no rows, but
    -- relying on that for a variable read after the loop is the kind of thing
    -- that is true until somebody adds an early `continue`.
    v_found := null;

    -- `left()` and `right()` rather than LIKE: a prefix is a literal, and the
    -- moment it goes into a pattern a school with an underscore in its receipt
    -- prefix is silently asking a different question. The ORDER BY still walks
    -- the column's index from the top and stops at the first row that matches,
    -- so this stays one row read rather than a scan of the receipt book.
    execute format(
      'select t.%I from public.%I t
        where t.school_id = $1
          and left(t.%I, $2) = $3
          and right(t.%I, $4) = $5
          and length(t.%I) = $6
          and substring(t.%I from $7 for $8) ~ ''^[0-9]+$''
        order by t.%I desc
        limit 1',
      r.col, r.tbl, r.col, r.col, r.col, r.col, r.col)
      into v_found
      using p_school_id,
            length(p_prefix),
            p_prefix,
            length(coalesce(p_suffix, '')),
            coalesce(p_suffix, ''),
            length(p_prefix) + greatest(coalesce(p_pad, 4), 1) + length(coalesce(p_suffix, '')),
            length(p_prefix) + 1,
            greatest(coalesce(p_pad, 4), 1);

    if v_found is not null then
      v_this := substring(v_found
                          from length(p_prefix) + 1
                          for greatest(coalesce(p_pad, 4), 1))::int;
      if v_this > v_max then
        v_max := v_this;
      end if;
    end if;
  end loop;

  return v_max;
end $function$
;

commit;
