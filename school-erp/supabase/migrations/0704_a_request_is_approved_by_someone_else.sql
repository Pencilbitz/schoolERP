-- =============================================================================
-- 0704 — The two-person rule holds in the database.
--
-- `options.approvals.four_eyes` (on unless a school turns it off) says the
-- person who raised a waiver, concession, refund or cancellation request may
-- not be the one who approves it. Until now only the server actions checked
-- it, so anybody with the approve right could approve their own request by
-- writing to the table directly with their own session.
--
-- Two places, both only for a signed-in user and only for an approval:
--   · guard_banded_approval — at the point where a pending request that needed
--     a decision is approved by a holder of the approve right (the switch-on,
--     no-band path). Requests that need nobody's approval are untouched, which
--     is why a refused concession re-opened by the same clerk with approval
--     off still goes straight through, as `assignConcession` does it.
--   · guard_fee_approval_step — the requester cannot sign a step of their own
--     request, including an admin, who may otherwise sign any step.
--
-- Read from the request's own year, the way the other approval switches are.
-- The app reads the year the user has selected; they agree unless a school sets
-- four_eyes differently in different years.
--
-- Refusals and withdrawals are not touched.
-- =============================================================================

create or replace function public.fee_request_origin(p_action text, p_request uuid)
returns table (requested_by uuid, session_id uuid)
language sql stable security definer set search_path = '' as $$
  select w.requested_by, w.academic_session_id
    from public.fee_waivers w
   where p_action = 'fee_waiver' and w.id = p_request
  union all
  select f.requested_by, f.academic_session_id
    from public.fee_refunds f
   where p_action = 'fee_refund' and f.id = p_request
  union all
  select q.requested_by, r.academic_session_id
    from public.fee_cancellation_requests q
    left join public.fee_receipts r on r.id = q.receipt_id
   where p_action = 'fee_receipt_cancel' and q.id = p_request
  union all
  select s.requested_by, c.academic_session_id
    from public.student_fee_concessions s
    left join public.fee_concessions c on c.id = s.concession_id
   where p_action in ('fee_concession', 'fee_adhoc_concession') and s.id = p_request
$$;

revoke all on function public.fee_request_origin(text, uuid) from public, anon, authenticated;


create or replace function public.guard_fee_approval_step()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_unsigned int;
  v_requester uuid;
  v_session uuid;
begin
  if public.fee_caller_is_user() then
    -- Who was asked, for what, at which step, is set when the chain is
    -- written. Re-addressing a step is signing someone else's.
    if new.school_id   is distinct from old.school_id
       or new.action_key  is distinct from old.action_key
       or new.request_id  is distinct from old.request_id
       or new.step        is distinct from old.step
       or new.approver_id is distinct from old.approver_id then
      raise exception 'A signature step cannot be re-addressed once it is written.'
        using errcode = 'check_violation';
    end if;
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if old.status <> 'pending' then
    raise exception 'That signature has already been given.'
      using errcode = 'check_violation';
  end if;

  select count(*) into v_unsigned
    from public.fee_approval_steps s
   where s.action_key = new.action_key
     and s.request_id = new.request_id
     and s.step < new.step
     and s.status <> 'approved';

  if v_unsigned > 0 then
    raise exception 'This is not the next signature — % earlier one(s) on this request are still open.', v_unsigned
      using errcode = 'check_violation',
            hint = 'The chain is signed in order. See Settings -> Fee Collection -> Approvals.';
  end if;

  -- 0272 took `coalesce(new.decided_by, auth.uid())`, which let a caller sign
  -- as the approver by naming them. A user signs as themselves.
  if public.fee_caller_is_user() then
    new.decided_by := auth.uid();
  else
    new.decided_by := coalesce(new.decided_by, auth.uid());
  end if;

  -- 0704: the two-person rule. Whoever raised the request does not sign it.
  if public.fee_caller_is_user() and new.status = 'approved' then
    select q.requested_by, q.session_id into v_requester, v_session
      from public.fee_request_origin(new.action_key, new.request_id) q;
    if v_requester is not null and v_requester = new.decided_by
       and coalesce(public.fee_approval_flag(new.school_id, v_session, array['approvals', 'four_eyes']), true) then
      raise exception 'You raised this request, so somebody else has to sign it.'
        using errcode = 'check_violation',
              hint = 'The two-person rule is on. Settings -> Fee Collection -> Approvals.';
    end if;
  end if;

  if new.decided_by is distinct from new.approver_id
     and not public.is_school_admin() then
    raise exception 'This step is not yours to sign.'
      using errcode = 'check_violation',
            hint = 'The band names who signs each step. Settings -> Fee Collection -> Approvals.';
  end if;

  if new.status = 'rejected' and coalesce(btrim(new.remark), '') = '' then
    raise exception 'A refusal needs a reason.'
      using errcode = 'check_violation';
  end if;

  new.decided_at := now();
  return new;
end $$;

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

  v_chain := public.fee_approval_chain(new.school_id, v_band, v_amount);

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
