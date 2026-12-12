-- =============================================================================
-- 0705 — A cancellation request is decided by someone other than who raised it.
--
-- On the queued path (`decideCancellationRequest`) the approver strikes the
-- receipt first and then marks the request approved. 0681 let that strike
-- through for anybody holding the approve right while a fully signed request
-- was pending — including the person who raised the request. 0704 refuses
-- them the "approved" status, but by then the receipt was already struck, so a
-- requester with the approve right could cancel a receipt on their own
-- request by writing to the table directly.
--
-- Now the pending request must have been raised by somebody else, while the
-- receipt's year has four_eyes on (the default, as in 0704). The app's own
-- path already refuses a requester before it strikes, so nothing it does
-- changes. Admins keep their direct path (0681), as before.
-- =============================================================================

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
  v_chain := public.fee_approval_chain(old.school_id, 'fee_receipt_cancel', old.amount);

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
