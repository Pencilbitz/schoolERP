-- =============================================================================
-- 0681: The fee module's money rules hold in the database, not only in the app.
--
-- Every rule below already existed in a server action. None of them held for a
-- signed-in user who called PostgREST directly with their own JWT — which any
-- user can do, because the browser holds the anon key. Four holes, closed here:
--
--   1. `transfer_student_wallet` / `student_wallet_id` (0287) checked only the
--      tenant. Any signed-in user of a school — a parent included — could move
--      one child's wallet balance to another and name anyone as the actor.
--
--   2. Approval chains (0272, 0280) could be walked round:
--        - a refund / waiver / concession INSERTED as 'approved' was never
--          checked (the guard was BEFORE UPDATE only);
--        - deleting a request's pending steps made it "unbanded";
--        - `decided_by` was taken from the caller, so a clerk could sign as
--          the named approver;
--        - with no bands, anyone with fees edit could PATCH status='approved'.
--
--   3. A receipt could be struck (deleted_at) without the cancellation
--      approval, struck receipts could be reinstated, and the number, date,
--      student and "collected by" of a live receipt could be rewritten.
--
-- Callers that are not a signed-in user (service_role — the gateway webhook,
-- the settlement import — migrations, psql) are trusted here exactly as
-- `assert_tenant` (0287) trusts them.
--
-- KNOWN LIMIT: the on/off approval switches live in `fee_settings.options`
-- per academic year. The app reads the year the user has SELECTED; this reads
-- the year the REQUEST belongs to. They agree in practice; where they do not,
-- the database errs toward asking for the approve permission.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- Helpers
-- -----------------------------------------------------------------------------

-- A signed-in tenant user, as opposed to the server, a migration or psql.
create or replace function public.fee_caller_is_user()
returns boolean language sql stable set search_path = '' as $$
  select coalesce((select auth.role()), '') in ('authenticated', 'anon')
$$;

revoke all on function public.fee_caller_is_user() from public, anon;
grant execute on function public.fee_caller_is_user() to authenticated;


-- `can_access` (0343) for the APPROVE right. Same two arms — the legacy single
-- role and the school_members roles — so a person's approve grant means the
-- same thing here as it does to `canApprove` in the app.
create or replace function public.can_approve_page(p_page_key text)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when public.is_school_admin() then true
    else
      exists (
        select 1
        from public.role_permissions rp
        join public.roles r on r.id = rp.role_id
        where rp.role_id  = (select public.active_role_id())
          and r.school_id = (select public.active_school_id())
          and rp.page_key = p_page_key
          and rp.can_view
          and rp.can_approve
      )
      or exists (
        select 1
        from public.school_members m
        join public.school_member_roles mr on mr.member_id = m.id
        join public.roles r on r.id = mr.role_id and r.school_id = m.school_id
        join public.role_permissions rp on rp.role_id = mr.role_id
        where m.user_id   = (select auth.uid())
          and m.school_id = (select public.active_school_id())
          and m.is_active
          and rp.page_key = p_page_key
          and rp.can_view
          and rp.can_approve
      )
  end
$$;

revoke all on function public.can_approve_page(text) from public, anon;
grant execute on function public.can_approve_page(text) to authenticated;


-- One approval switch from `fee_settings.options`, as `parseApprovalSettings`
-- reads it: `options.approvals.<key>` when it is a boolean, else NULL so the
-- caller can apply the same fallback chain the app does.
create or replace function public.fee_approval_flag(
  p_school uuid, p_session uuid, p_path text[]
) returns boolean
language sql stable security definer set search_path = '' as $$
  select case when jsonb_typeof(fs.options #> p_path) = 'boolean'
              then (fs.options #>> p_path)::boolean end
    from public.fee_settings fs
   where fs.school_id = p_school
     and fs.academic_session_id is not distinct from p_session
   limit 1
$$;

revoke all on function public.fee_approval_flag(uuid, uuid, text[]) from public, anon, authenticated;


-- =============================================================================
-- 1. Wallet money moves only for someone allowed to move it.
--
-- The bodies are kept as they are (renamed, and no longer callable by users);
-- what users call is a gate in front of them. That keeps the 0287 logic in one
-- place instead of copying 150 lines of it here.
-- =============================================================================

alter function public.transfer_student_wallet(uuid, uuid, uuid, numeric, text, uuid, uuid)
  rename to transfer_student_wallet_unchecked;

revoke all on function public.transfer_student_wallet_unchecked(uuid, uuid, uuid, numeric, text, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.transfer_student_wallet(
  p_school   uuid,
  p_from     uuid,
  p_to       uuid,
  p_amount   numeric,
  p_note     text,
  p_actor    uuid,
  p_session  uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  if public.fee_caller_is_user() then
    -- The same bar `transferWallet` sets: fees edit AND approve. It takes one
    -- family's money and gives it to another with no receipt behind it.
    if not (public.can_access('fees', true) and public.can_approve_page('fees')) then
      raise exception 'Moving a wallet balance to another student needs the fees approve permission.'
        using errcode = '42501';
    end if;

    -- The passbook names who did it. That is the caller, never a parameter.
    p_actor := auth.uid();
  end if;

  return public.transfer_student_wallet_unchecked(
    p_school, p_from, p_to, p_amount, p_note, p_actor, p_session
  );
end $$;

revoke all on function public.transfer_student_wallet(uuid, uuid, uuid, numeric, text, uuid, uuid)
  from public, anon;
grant execute on function public.transfer_student_wallet(uuid, uuid, uuid, numeric, text, uuid, uuid)
  to authenticated;


alter function public.student_wallet_id(uuid, uuid, uuid)
  rename to student_wallet_id_unchecked;

revoke all on function public.student_wallet_id_unchecked(uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.student_wallet_id(
  p_school uuid, p_student uuid, p_actor uuid default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
begin
  -- Called from the receipt triggers (0281) whenever a wallet-moving receipt is
  -- written; whoever wrote that receipt has already passed its RLS. Only a
  -- direct call is gated.
  if public.fee_caller_is_user() and pg_trigger_depth() = 0 then
    if not (public.can_access('fees', true) or public.can_access('admission_fees', true)) then
      raise exception 'Opening a fee wallet needs the fees edit permission.'
        using errcode = '42501';
    end if;
    p_actor := auth.uid();
  end if;

  return public.student_wallet_id_unchecked(p_school, p_student, p_actor);
end $$;

revoke all on function public.student_wallet_id(uuid, uuid, uuid) from public, anon;
grant execute on function public.student_wallet_id(uuid, uuid, uuid) to authenticated;


-- =============================================================================
-- 2. Approval chains hold.
-- =============================================================================

-- 2a. A signature is the signer's own, and the chain it belongs to is fixed.
create or replace function public.guard_fee_approval_step()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_unsigned int;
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


-- 2b. A step is born unsigned.
create or replace function public.guard_fee_approval_step_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if public.fee_caller_is_user() then
    if new.status <> 'pending' or new.decided_by is not null or new.decided_at is not null then
      raise exception 'A signature step is written unsigned; it is signed by the person it names.'
        using errcode = 'check_violation';
    end if;
  end if;
  return new;
end $$;

revoke all on function public.guard_fee_approval_step_insert() from public, anon, authenticated;

drop trigger if exists trg_fee_approval_step_insert on public.fee_approval_steps;
create trigger trg_fee_approval_step_insert before insert on public.fee_approval_steps
  for each row execute function public.guard_fee_approval_step_insert();


-- 2c. A chain is only cleared once it has been refused.
--
-- The app clears a chain in one place: `writeApprovalChain`, when a REFUSED
-- concession is re-opened and needs a fresh one. A refused chain always holds a
-- rejected step, because a refusal anywhere ends it. Statement-level with a
-- transition table, so it sees every row the DELETE removed at once rather than
-- racing row by row.
create or replace function public.guard_fee_approval_step_delete()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_bad record;
begin
  if not public.fee_caller_is_user() then
    return null;
  end if;

  select g.action_key, g.request_id into v_bad
    from gone g
   group by g.action_key, g.request_id
  having not bool_or(g.status = 'rejected')
  limit 1;

  if found then
    raise exception 'The signatures on a request cannot be removed while it is still waiting on them.'
      using errcode = 'check_violation';
  end if;

  return null;
end $$;

revoke all on function public.guard_fee_approval_step_delete() from public, anon, authenticated;

drop trigger if exists trg_fee_approval_step_delete on public.fee_approval_steps;
create trigger trg_fee_approval_step_delete after delete on public.fee_approval_steps
  referencing old table as gone
  for each statement execute function public.guard_fee_approval_step_delete();


-- 2d. A request is approved only the way the school said it must be.
--
-- Now on INSERT as well as UPDATE. For a signed-in user, a request becoming
-- 'approved' passes only if one of these is true:
--   - it has a chain, and every step of it is signed (unchanged from 0272);
--   - the band its amount falls in names nobody (the app writes these
--     approved as they are raised);
--   - the school has no bands for the act and its on/off switch is OFF;
--   - the switch is ON, it is an UPDATE (a decision on a pending request),
--     and the person deciding holds the fees approve permission.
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

  return new;
end $$;

drop trigger if exists trg_waiver_banded on public.fee_waivers;
create trigger trg_waiver_banded before insert or update on public.fee_waivers
  for each row execute function public.guard_banded_approval('fee_waiver');

drop trigger if exists trg_concession_banded on public.student_fee_concessions;
create trigger trg_concession_banded before insert or update on public.student_fee_concessions
  for each row execute function public.guard_banded_approval('fee_concession');

drop trigger if exists trg_refund_banded on public.fee_refunds;
create trigger trg_refund_banded before insert or update on public.fee_refunds
  for each row execute function public.guard_banded_approval('fee_refund');

drop trigger if exists trg_cancel_request_banded on public.fee_cancellation_requests;
create trigger trg_cancel_request_banded before insert or update on public.fee_cancellation_requests
  for each row execute function public.guard_banded_approval('fee_receipt_cancel');


-- =============================================================================
-- 3. A receipt is struck only the way the school said, and never un-struck.
-- =============================================================================
create or replace function public.guard_fee_receipt_update()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_chain uuid[];
  v_queue boolean;
  v_needs_approve boolean;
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
       and not exists (
         select 1 from public.fee_approval_steps s
          where s.action_key = 'fee_receipt_cancel'
            and s.request_id = q.id
            and s.status <> 'approved'
       )
  ) and public.can_approve_page('fees') then
    return new;
  end if;

  -- The direct path (`strikeFeeReceipt`): only when the school does not queue
  -- a cancellation of this size, and with the approve right if it asks for it.
  v_chain := public.fee_approval_chain(old.school_id, 'fee_receipt_cancel', old.amount);

  if v_chain is not null and cardinality(v_chain) > 0 then
    raise exception 'Cancelling a receipt of this amount needs % signature(s). Raise a cancellation request.', cardinality(v_chain)
      using errcode = 'check_violation';
  end if;

  if v_chain is null then
    v_queue := coalesce(
      public.fee_approval_flag(old.school_id, old.academic_session_id, array['approvals', 'cancel_queue']),
      false);
    if v_queue then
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

revoke all on function public.guard_fee_receipt_update() from public, anon, authenticated;

drop trigger if exists trg_fee_receipt_update_guard on public.fee_receipts;
create trigger trg_fee_receipt_update_guard before update on public.fee_receipts
  for each row execute function public.guard_fee_receipt_update();
