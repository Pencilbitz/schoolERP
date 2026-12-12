-- =============================================================================
-- 0682: The fee module's remaining direct-write holes, and two figures that
--       were wrong. Follows 0681.
--
--   1. `fee_payment_orders`: users could UPDATE an order directly — re-point it
--      at another child, change its amount, or swap the checkout for another
--      merchant's. Orders are now written only by the server
--      (`raisePaymentOrder` uses the service role for both its writes).
--   2. `student_fee_wallets`: `credited_amount` / `debited_amount` could be
--      PATCHed, and refunds trust the balance they make. Only the entry ledger
--      (`sync_student_wallet`) may move them now.
--   3. Two refunds raised at the same moment on one receipt could both pass
--      `check_refund_total`. The receipt row is now locked first.
--   4. `next_series_no` could be called by any signed-in user, a parent
--      included, burning numbers in the school's statutory series. A parent or
--      student login is now refused.
--   5. Who raised a receipt or a request is the signed-in user, never a value
--      from the client (the "collected by" filter read a forgeable column).
--   6. `fee_collection_rollup` could be written by any fees editor, forging
--      the dashboard. It is filled by `refresh_fee_rollup` alone.
--   7. The fee dashboards counted a wallet-settled receipt as money received,
--      though the money arrived — and was counted — the day it was deposited
--      (0281's own column comment says to leave it out).
--   8. A collection lock, so two receipts for one student are not written at
--      once (`recordStudentFee`).
--   9. `paid_on` defaulted to the database's UTC date; between midnight and
--      05:30 IST a receipt was dated the day before.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Payment orders: read by staff, written by the server.
-- -----------------------------------------------------------------------------
revoke insert, update, delete on public.fee_payment_orders from authenticated, anon;


-- -----------------------------------------------------------------------------
-- 2. Wallet totals move only through the entry ledger.
--
-- `sync_student_wallet` (0281) runs AFTER INSERT on `student_wallet_entries`,
-- so its update reaches this trigger at depth 2. A user's direct PATCH arrives
-- at depth 1. Closing a wallet (closed_at, close_reason) is untouched.
-- -----------------------------------------------------------------------------
create or replace function public.guard_wallet_totals()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if not public.fee_caller_is_user() or pg_trigger_depth() > 1 then
    return new;
  end if;

  if tg_op = 'INSERT' then
    if coalesce(new.credited_amount, 0) <> 0 or coalesce(new.debited_amount, 0) <> 0 then
      raise exception 'A wallet opens empty. Money reaches it through a receipt.'
        using errcode = 'check_violation';
    end if;
  elsif new.credited_amount is distinct from old.credited_amount
     or new.debited_amount is distinct from old.debited_amount then
    raise exception 'A wallet balance is the sum of its passbook. Change it with a deposit, a refund or a transfer.'
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

revoke all on function public.guard_wallet_totals() from public, anon, authenticated;

drop trigger if exists trg_wallet_totals_guard on public.student_fee_wallets;
create trigger trg_wallet_totals_guard before insert or update on public.student_fee_wallets
  for each row execute function public.guard_wallet_totals();


-- -----------------------------------------------------------------------------
-- 3. One refund at a time against a receipt.
--
-- Named to sort before `trg_refund_banded` and `trg_refund_total`: triggers of
-- one timing fire in name order, so the lock is held before either reads what
-- is already claimed. `check_refund_total` is volatile plpgsql, so under READ
-- COMMITTED its sum is read after the lock is granted and sees the refund that
-- held it. Striking a receipt updates the same row, so it queues behind a
-- refund too (and 0681 then refuses it).
-- -----------------------------------------------------------------------------
create or replace function public.lock_refund_receipt()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.receipt_id is not null then
    perform 1 from public.fee_receipts r where r.id = new.receipt_id for update;
  end if;
  return new;
end $$;

revoke all on function public.lock_refund_receipt() from public, anon, authenticated;

drop trigger if exists trg_refund_aa_lock_receipt on public.fee_refunds;
create trigger trg_refund_aa_lock_receipt before insert or update on public.fee_refunds
  for each row execute function public.lock_refund_receipt();


-- -----------------------------------------------------------------------------
-- 4. Series numbers are not a family's to take.
--
-- Not revoked outright: three library functions (0213) are SECURITY INVOKER
-- and call it as the staff member using them. So the 0505 body is kept, renamed
-- and closed to users, and what users call refuses a parent or student login —
-- the same `role in ('parent', 'student')` test the portal uses (0133). Staff
-- keep the access they have; nothing a family does takes a number directly.
-- -----------------------------------------------------------------------------
alter function public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
  rename to next_series_no_unchecked;

revoke all on function public.next_series_no_unchecked(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.next_series_no(
  p_school_id uuid, p_doc_type text,
  p_template text, p_class text,
  p_fee_type uuid, p_fee_category uuid,
  p_template_id uuid, p_class_id uuid,
  p_session_id uuid default null)
returns text language plpgsql security definer set search_path = '' as $$
begin
  -- A direct call only. A trigger numbering a row a family is allowed to
  -- write (an enquiry, a form) runs at depth > 0 and is not refused here; nor
  -- is the public admission form, which is `anon` and has no grant at all.
  if coalesce((select auth.role()), '') = 'authenticated'
     and pg_trigger_depth() = 0
     and coalesce(public.active_role(), 'parent') in ('parent', 'student') then
    raise exception 'Numbers in the school''s registers are issued by the office.'
      using errcode = '42501';
  end if;

  return public.next_series_no_unchecked(
    p_school_id, p_doc_type, p_template, p_class,
    p_fee_type, p_fee_category, p_template_id, p_class_id, p_session_id);
end $$;

revoke all on function public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
  from public, anon;
grant execute on function public.next_series_no(uuid, text, text, text, uuid, uuid, uuid, uuid, uuid)
  to authenticated;


-- -----------------------------------------------------------------------------
-- 5. Who did it is whoever is signed in.
-- -----------------------------------------------------------------------------
create or replace function public.stamp_fee_actor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_column text := tg_argv[0];
begin
  if not public.fee_caller_is_user() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new := jsonb_populate_record(new, jsonb_build_object(v_column, auth.uid()));
  elsif (to_jsonb(new) ->> v_column) is distinct from (to_jsonb(old) ->> v_column) then
    -- Re-opening a refused concession hands it to whoever re-opened it.
    new := jsonb_populate_record(new, jsonb_build_object(v_column, auth.uid()));
  end if;

  return new;
end $$;

revoke all on function public.stamp_fee_actor() from public, anon, authenticated;

drop trigger if exists trg_fee_receipt_actor on public.fee_receipts;
create trigger trg_fee_receipt_actor before insert on public.fee_receipts
  for each row execute function public.stamp_fee_actor('created_by');

drop trigger if exists trg_fee_refund_actor on public.fee_refunds;
create trigger trg_fee_refund_actor before insert or update on public.fee_refunds
  for each row execute function public.stamp_fee_actor('requested_by');

drop trigger if exists trg_fee_waiver_actor on public.fee_waivers;
create trigger trg_fee_waiver_actor before insert or update on public.fee_waivers
  for each row execute function public.stamp_fee_actor('requested_by');

drop trigger if exists trg_fee_concession_actor on public.student_fee_concessions;
create trigger trg_fee_concession_actor before insert or update on public.student_fee_concessions
  for each row execute function public.stamp_fee_actor('requested_by');

drop trigger if exists trg_fee_cancel_request_actor on public.fee_cancellation_requests;
create trigger trg_fee_cancel_request_actor before insert or update on public.fee_cancellation_requests
  for each row execute function public.stamp_fee_actor('requested_by');


-- -----------------------------------------------------------------------------
-- 6. The dashboard's rollup is read by users and written by the refresh job.
-- -----------------------------------------------------------------------------
revoke insert, update, delete on public.fee_collection_rollup from authenticated, anon;


-- -----------------------------------------------------------------------------
-- 7. A wallet receipt is not money that came in.
--
-- Patched in place rather than restated: both functions are long, and copying
-- them here would make this the third copy of each. Every replacement is
-- checked, so a body that has drifted from what this expects fails the
-- migration instead of being half-edited.
-- -----------------------------------------------------------------------------
do $$
declare
  v_def  text;
  v_was  text;
begin
  -- fees_dashboard (0642)
  v_def := pg_get_functiondef('public.fees_dashboard(uuid)'::regprocedure);
  v_was := v_def;

  v_def := replace(v_def,
    'paid as (select * from live where not is_cancelled)',
    'paid as (select * from live where not is_cancelled and payment_mode::text is distinct from ''wallet'')');
  if v_def = v_was then
    raise exception '0682: fees_dashboard did not have the expected `paid` CTE';
  end if;

  v_was := v_def;
  v_def := replace(v_def,
    'from today_live where not is_cancelled)',
    'from today_live where not is_cancelled and payment_mode::text is distinct from ''wallet'')');
  if v_def = v_was then
    raise exception '0682: fees_dashboard did not have the expected `today` figures';
  end if;

  execute v_def;

  -- fees_dashboard_filtered (0655). A school that filters on the wallet mode
  -- asked to see exactly those receipts, so they are kept for that filter.
  v_def := pg_get_functiondef(
    'public.fees_dashboard_filtered(uuid, date, date, uuid, text, uuid)'::regprocedure);
  v_was := v_def;

  v_def := replace(v_def,
    'paid as (select * from rx where not is_cancelled)',
    'paid as (select * from rx where not is_cancelled and (payment_mode is distinct from ''wallet'' or p_mode = ''wallet''))');
  if v_def = v_was then
    raise exception '0682: fees_dashboard_filtered did not have the expected `paid` CTE';
  end if;

  v_was := v_def;
  -- Anchored on the comment after `today_rx`: the collector line alone also
  -- closes the `rx` CTE above it.
  v_def := replace(v_def,
    '      and (p_collector is null or r.created_by = p_collector)
  ),
  -- The chart''s months:',
    '      and (p_collector is null or r.created_by = p_collector)
      and (r.payment_mode::text is distinct from ''wallet'' or p_mode = ''wallet'')
  ),
  -- The chart''s months:');
  if v_def = v_was then
    raise exception '0682: fees_dashboard_filtered did not have the expected `today_rx` CTE';
  end if;

  execute v_def;
end $$;


-- -----------------------------------------------------------------------------
-- 8. A short lock per student while a receipt is written.
--
-- Not an advisory lock: every PostgREST call is its own transaction, and a
-- server action spans several. A row that lapses after 60 seconds is the lock,
-- so an action that dies midway cannot wedge a family's fee card.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_collection_locks (
  student_id uuid primary key references public.students(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  locked_by  uuid,
  locked_at  timestamptz not null default now()
);

alter table public.fee_collection_locks enable row level security;
revoke all on public.fee_collection_locks from authenticated, anon;

create or replace function public.claim_fee_collection_lock(p_student uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
  v_taken  uuid;
begin
  if not (public.can_access('fees', true) or public.can_access('admission_fees', true)) then
    raise exception 'Taking a fee needs the fees edit permission.' using errcode = '42501';
  end if;

  select s.school_id into v_school from public.students s where s.id = p_student;
  if v_school is null then
    return false;
  end if;
  perform public.assert_tenant(v_school);

  delete from public.fee_collection_locks
   where student_id = p_student
     and locked_at < now() - interval '60 seconds';

  insert into public.fee_collection_locks (student_id, school_id, locked_by)
  values (p_student, v_school, auth.uid())
  on conflict (student_id) do nothing
  returning student_id into v_taken;

  return v_taken is not null;
end $$;

create or replace function public.release_fee_collection_lock(p_student uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.fee_collection_locks
   where student_id = p_student
     and locked_by is not distinct from auth.uid();
end $$;

revoke all on function public.claim_fee_collection_lock(uuid) from public, anon;
revoke all on function public.release_fee_collection_lock(uuid) from public, anon;
grant execute on function public.claim_fee_collection_lock(uuid) to authenticated;
grant execute on function public.release_fee_collection_lock(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 9. Today is today in India.
-- -----------------------------------------------------------------------------
alter table public.fee_receipts
  alter column paid_on set default ((now() at time zone 'Asia/Kolkata')::date);
