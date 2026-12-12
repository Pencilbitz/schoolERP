-- =============================================================================
-- 0706 — A request is banded by the bands of its own year.
--
-- Bands are cut per academic year (0539), but two readers disagreed on which:
--
--   · the app read the bands of the year picked in the header, and
--   · `fee_approval_chain` read every year's bands at once, with no year.
--
-- A request raised for a student of last year while the header showed this
-- year was banded by the app against this year (none: "not banded", no
-- signatures written) and by the database against last year (one signature
-- needed). Nobody could ever approve it: the guard kept asking for a signature
-- that had never been written.
--
-- Now both read the bands of the REQUEST's year: the waiver's and refund's own
-- year, the concession scheme's year, the receipt's year for a cancellation.
-- That is the same year 0704 already reads the switches and the two-person
-- rule from. The app change ships with this migration.
--
-- The three-argument version is dropped so nothing can go on reading every
-- year's bands at once. Only these two guards called it.
-- =============================================================================

create or replace function public.fee_approval_chain(
  p_school uuid, p_action text, p_amount numeric, p_session uuid)
returns uuid[] language sql stable set search_path = '' as $$
  select b.approver_ids
    from public.fee_approval_bands b
   where b.school_id = p_school
     and b.action_key = p_action
     -- A request with no year meets the bands with no year, as the app's
     -- `inFeeYear(query, null)` does.
     and b.academic_session_id is not distinct from p_session
     -- `nulls last` makes the open-ended band the fallback rather than the
     -- first match: every finite ceiling that still covers the amount wins.
     and (b.upper_amount is null or p_amount <= b.upper_amount)
   order by b.upper_amount asc nulls last
   limit 1
$$;

revoke all on function public.fee_approval_chain(uuid, text, numeric, uuid) from public, anon;
grant execute on function public.fee_approval_chain(uuid, text, numeric, uuid) to authenticated;

create or replace function public.guard_banded_approval()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_action  text := tg_argv[0];   -- the key the steps are recorded under
  v_band    text := tg_argv[0];   -- the key the bands are drawn on
  v_row     jsonb := to_jsonb(new);
  v_steps   int;
  v_open    int;
  v_amount  numeric;
  v_session uuid;
  v_chain   uuid[];
  v_switch  boolean;
  v_scheme  record;
begin
  if new.status is distinct from 'approved' then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.status is not distinct from 'approved' then
    return new;
  end if;

  select count(*), count(*) filter (where s.status <> 'approved')
    into v_steps, v_open
    from public.fee_approval_steps s
   where s.action_key = v_action
     and s.request_id = new.id;

  if v_open > 0 then
    raise exception 'This still needs % more signature(s) before it can be approved.', v_open
      using errcode = 'check_violation',
            hint = 'The amount decides who signs. Settings -> Fee Collection -> Approvals.';
  end if;

  if not public.fee_caller_is_user() or v_steps > 0 then
    return new;
  end if;

  -- What the bands judge, per table — mirroring the server actions.
  if tg_table_name = 'student_fee_concessions' then
    select c.concession_type, c.value, c.is_adhoc, c.academic_session_id
      into v_scheme
      from public.fee_concessions c
     where c.id = (v_row ->> 'concession_id')::uuid;

    -- A percentage has no rupee value until it meets a bill; the app bands it
    -- at the top (OPEN_ENDED_VALUE). A huge figure lands in the same band.
    v_amount  := case when v_scheme.concession_type = 'amount'
                      then v_scheme.value else 1e15 end;
    v_session := v_scheme.academic_session_id;
    if coalesce(v_scheme.is_adhoc, false) then
      v_band := 'fee_adhoc_concession';
    end if;
  elsif tg_table_name = 'fee_cancellation_requests' then
    v_amount := (v_row ->> 'amount')::numeric;
    select r.academic_session_id into v_session
      from public.fee_receipts r where r.id = (v_row ->> 'receipt_id')::uuid;
  elsif tg_table_name = 'fee_refunds' then
    -- Banded on everything going back out against the same receipt, as
    -- `requestFeeRefund` bands it: ten ₹5,000 vouchers are one ₹50,000 refund.
    v_amount  := (v_row ->> 'amount')::numeric + coalesce((
      select sum(f.amount)
        from public.fee_refunds f
       where f.receipt_id = (v_row ->> 'receipt_id')::uuid
         and f.id <> new.id
         and f.status in ('pending', 'approved')), 0);
    v_session := (v_row ->> 'academic_session_id')::uuid;
  else
    -- fee_waivers
    v_amount  := (v_row ->> 'amount')::numeric;
    v_session := (v_row ->> 'academic_session_id')::uuid;
  end if;

  -- 0706: the bands of the request's own year, as the app now reads them.
  v_chain := public.fee_approval_chain(new.school_id, v_band, v_amount, v_session);

  if v_chain is not null then
    if cardinality(v_chain) = 0 then
      return new;   -- the band for this much money needs nobody
    end if;
    raise exception 'This amount needs % signature(s) before it can be approved.', cardinality(v_chain)
      using errcode = 'check_violation',
            hint = 'The amount decides who signs. Settings -> Fee Collection -> Approvals.';
  end if;

  -- Not banded: the school's on/off switch, with `parseApprovalSettings`'s
  -- fallbacks and defaults.
  v_switch := case tg_table_name
    when 'fee_refunds' then coalesce(
      public.fee_approval_flag(new.school_id, v_session, array['approvals', 'refund_approval']),
      public.fee_approval_flag(new.school_id, v_session, array['global', 'refund_approval']),
      true)
    when 'fee_waivers' then coalesce(
      public.fee_approval_flag(new.school_id, v_session, array['approvals', 'waiver_approval']),
      true)
    when 'fee_cancellation_requests' then coalesce(
      public.fee_approval_flag(new.school_id, v_session, array['approvals', 'cancel_queue']),
      false)
    else case when v_band = 'fee_adhoc_concession' then coalesce(
      public.fee_approval_flag(new.school_id, v_session, array['approvals', 'adhoc_concession_approval']),
      public.fee_approval_flag(new.school_id, v_session, array['approvals', 'concession_approval']),
      true)
    else coalesce(
      public.fee_approval_flag(new.school_id, v_session, array['approvals', 'concession_approval']),
      true) end
  end;

  if not v_switch then
    return new;
  end if;

  if tg_op = 'INSERT' then
    raise exception 'This school approves these separately: raise it as pending and have it approved.'
      using errcode = 'check_violation';
  end if;

  if not public.can_approve_page('fees') then
    raise exception 'Approving this needs the fees approve permission.'
      using errcode = '42501';
  end if;

  -- 0704: the two-person rule, where the app has always applied it: a decision
  -- on a request that needed one, by somebody other than who raised it.
  if (v_row ->> 'requested_by')::uuid = auth.uid()
     and coalesce(public.fee_approval_flag(new.school_id, v_session, array['approvals', 'four_eyes']), true) then
    raise exception 'You raised this request, so somebody else has to approve it.'
      using errcode = 'check_violation',
            hint = 'The two-person rule is on. Settings -> Fee Collection -> Approvals.';
  end if;

  return new;
end $$;

create or replace function public.guard_fee_receipt_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_chain uuid[];
  v_queue boolean;
  v_needs_approve boolean;
  v_own         boolean;
begin
  -- For every caller, the server included: a receipt with money already
  -- going back out against it cannot be struck. Striking it re-opens the dues
  -- in full while the refund still stands, so the family would owe again money
  -- that has already been handed back. Refuse (or let the refund finish) first.
  if old.deleted_at is null and new.deleted_at is not null
     and exists (
       select 1 from public.fee_refunds f
        where f.receipt_id = old.id
          and f.status in ('pending', 'approved')
     ) then
    raise exception 'This receipt has a refund against it. Refuse the pending refund first; a receipt that has already been refunded cannot be cancelled.'
      using errcode = 'check_violation';
  end if;

  if not public.fee_caller_is_user() then
    return new;
  end if;

  -- What a receipt says about itself is what the family was handed.
  if new.school_id           is distinct from old.school_id
     or new.student_id          is distinct from old.student_id
     or new.enquiry_id          is distinct from old.enquiry_id
     or new.academic_session_id is distinct from old.academic_session_id
     or new.receipt_no          is distinct from old.receipt_no
     or new.paid_on             is distinct from old.paid_on
     or new.created_at          is distinct from old.created_at
     or new.created_by          is distinct from old.created_by then
    raise exception 'A receipt''s number, date, student and who took it cannot be changed once it is written.'
      using errcode = 'check_violation';
  end if;

  if old.deleted_at is not null and new.deleted_at is null then
    raise exception 'A cancelled receipt stays cancelled. Write a new receipt instead.'
      using errcode = 'check_violation';
  end if;

  if old.deleted_at is not null or new.deleted_at is null then
    return new;   -- not a strike
  end if;

  -- ---- A strike. --------------------------------------------------------
  new.deleted_by := auth.uid();

  -- An admission (enquiry) receipt: gated by its own module's RLS.
  if old.student_id is null then
    return new;
  end if;

  if public.is_school_admin() then
    return new;
  end if;

  -- A returned cheque (`recordChequeBounce`).
  if new.bounced_at is not null and old.bounced_at is null and old.payment_mode = 'cheque' then
    return new;
  end if;

  -- The queued path (`decideCancellationRequest`): a pending request for this
  -- receipt with every signature it needs, decided by an approver.
  if exists (
    select 1 from public.fee_cancellation_requests q
     where q.receipt_id = old.id
       and q.status = 'pending'
       -- 0705: the two-person rule. A request does not let the person who
       -- raised it strike the receipt themselves.
       and (q.requested_by is distinct from auth.uid()
            or not coalesce(public.fee_approval_flag(old.school_id, old.academic_session_id,
                                                     array['approvals', 'four_eyes']), true))
       and not exists (
         select 1 from public.fee_approval_steps s
          where s.action_key = 'fee_receipt_cancel'
            and s.request_id = q.id
            and s.status <> 'approved'
       )
  ) and public.can_approve_page('fees') then
    return new;
  end if;

  -- 0705: the requester's own pending request did not count above. Say so,
  -- rather than telling them to raise the request they already raised.
  v_own := exists (
    select 1 from public.fee_cancellation_requests q
     where q.receipt_id = old.id and q.status = 'pending' and q.requested_by = auth.uid());

  -- The direct path (`strikeFeeReceipt`): only when the school does not queue
  -- a cancellation of this size, and with the approve right if it asks for it.
  -- 0706: the bands of the receipt's own year.
  v_chain := public.fee_approval_chain(old.school_id, 'fee_receipt_cancel', old.amount,
                                       old.academic_session_id);

  if v_chain is not null and cardinality(v_chain) > 0 then
    if v_own then
      raise exception 'You asked for this receipt to be cancelled, so somebody else has to decide that request.'
        using errcode = 'check_violation';
    end if;
    raise exception 'Cancelling a receipt of this amount needs % signature(s). Raise a cancellation request.', cardinality(v_chain)
      using errcode = 'check_violation';
  end if;

  if v_chain is null then
    v_queue := coalesce(
      public.fee_approval_flag(old.school_id, old.academic_session_id, array['approvals', 'cancel_queue']),
      false);
    if v_queue then
      if v_own then
        raise exception 'You asked for this receipt to be cancelled, so somebody else has to decide that request.'
          using errcode = 'check_violation';
      end if;
      raise exception 'This school approves cancellations separately. Raise a cancellation request.'
        using errcode = 'check_violation';
    end if;
  end if;

  v_needs_approve := coalesce(
    public.fee_approval_flag(old.school_id, old.academic_session_id, array['approvals', 'cancel_approval']),
    false);

  if v_needs_approve and not public.can_approve_page('fees') then
    raise exception 'Cancelling a receipt needs the fees approve permission at this school.'
      using errcode = '42501';
  end if;

  return new;
end $$;

drop function public.fee_approval_chain(uuid, text, numeric);
