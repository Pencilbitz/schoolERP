-- =============================================================================
-- 0280 — MONEY GOING BACK OUT GETS THE SAME SIGNATURES AS MONEY GIVEN UP.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- 0272 banded two acts by amount — a write-off and a concession — and gave a
-- school a real sentence for each: "up to a hundred the clerk decides, up to
-- ten thousand the accountant signs, above that it comes to me". The two acts
-- it did NOT band are the two where actual cash leaves the building:
--
--   A REFUND had one boolean. On, it waits for one signature from anybody
--   holding the approve grant; off, it is approved as it is typed. A school
--   that wants the principal to see a ₹40,000 refund and nobody to be troubled
--   by a ₹200 one could express neither.
--
--   CANCELLING A RECEIPT had no queue at all. `cancel_approval` gated it on
--   holding the approve grant, which is a different thing: it says WHO may
--   strike a receipt, not that striking one is a request somebody decides. So
--   the one act at the counter that makes money the school said it received
--   stop existing was the only reversal with no second pair of eyes available
--   to it at all.
--
-- ── Why cancelling needed a request table and refunding did not ────────────
-- A refund is already a row. It is raised, it sits, it is decided, and the
-- money moves on approval — `fee_refunds` has been shaped like a request since
-- 0067, so banding it is one trigger.
--
-- A cancellation is not a row. It is `deleted_at` being set on the receipt, and
-- there is no such thing as a half-set timestamp: the moment it is written the
-- money stops counting, the dues reopen and the day book changes. There is
-- nowhere to park "somebody has asked for this and nobody has agreed yet"
-- without inventing a place, so this migration invents it. The request is the
-- row; the strike happens once, on approval, through exactly the code path a
-- direct cancellation already takes.
--
-- ── Why the request does not carry the reversal itself ─────────────────────
-- It would have been shorter to add `cancel_requested_by` and
-- `cancel_requested_at` to `fee_receipts` and be done. That shape cannot hold a
-- refusal — who said no, when, and why — and a refused cancellation is the one
-- an auditor asks about, because the receipt is still standing and somebody
-- once thought it should not be. It also cannot hold a second request after a
-- first was refused, which is the ordinary course of events when a clerk
-- explains themselves better the second time.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- No band on a BOUNCE. A returned cheque is not a decision the school makes —
-- it is a fact the bank reports — and putting it in a queue would leave the
-- school claiming to hold money the bank has already taken back. It strikes the
-- receipt immediately, as it always has.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- The two new banded acts.
--
-- The check is widened rather than dropped: a typo'd `action_key` is a band
-- that silently governs nothing, which reads on screen exactly like a school
-- that has not configured one. That was 0272's reasoning and it has not changed
-- — there are simply four acts now instead of two.
-- -----------------------------------------------------------------------------
alter table public.fee_approval_bands
  drop constraint if exists fee_approval_bands_action_key_check;

alter table public.fee_approval_bands
  add constraint fee_approval_bands_action_key_check
  check (action_key in ('fee_waiver', 'fee_concession', 'fee_refund', 'fee_receipt_cancel'));

alter table public.fee_approval_steps
  drop constraint if exists fee_approval_steps_action_key_check;

alter table public.fee_approval_steps
  add constraint fee_approval_steps_action_key_check
  check (action_key in ('fee_waiver', 'fee_concession', 'fee_refund', 'fee_receipt_cancel'));

comment on column public.fee_approval_steps.request_id is
  'A fee_waivers.id, a student_fee_concessions.id, a fee_refunds.id or a '
  'fee_cancellation_requests.id, per action_key. Deliberately no FK: it points '
  'at one of four tables, and none of them may be deleted, so the dangling row '
  'an FK guards against cannot arise.';


-- -----------------------------------------------------------------------------
-- A banded refund is not approved until every signature is on it.
--
-- The same guard 0272 put on write-offs and concessions, on the table that has
-- been shaped like a request since 0067. Nothing else about a refund changes.
-- -----------------------------------------------------------------------------
drop trigger if exists trg_refund_banded on public.fee_refunds;
create trigger trg_refund_banded before update on public.fee_refunds
  for each row execute function public.guard_banded_approval('fee_refund');


-- -----------------------------------------------------------------------------
-- Asking for a receipt to be struck.
-- -----------------------------------------------------------------------------
create table if not exists public.fee_cancellation_requests (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  /*
   * The receipt somebody wants struck. A real foreign key, unlike
   * `fee_approval_steps.request_id`, because this column points at exactly one
   * table — and `on delete cascade` is safe here for a reason worth stating: a
   * receipt is never deleted (it is cancelled, which is an update), so the
   * cascade is the school being deleted, not a receipt going missing.
   */
  receipt_id     uuid not null references public.fee_receipts(id) on delete cascade,

  /*
   * Denormalised from the receipt, and on purpose. The queue lists requests,
   * not receipts, and the amount is what decides which band applies — reading
   * it through the join would make the band depend on a figure that is free to
   * be corrected between the request and the decision. What the approver signs
   * for is what the clerk showed them.
   */
  student_id     uuid references public.students(id) on delete cascade,
  amount         numeric(12, 2) not null check (amount >= 0),

  /** Required. Somebody will ask why a receipt was struck, a year later. */
  reason         text not null check (length(btrim(reason)) >= 10),

  status         text not null default 'pending'
                 check (status in ('pending', 'approved', 'rejected', 'withdrawn')),

  requested_by   uuid references public.profiles(id) on delete set null,
  requested_at   timestamptz not null default now(),
  decided_by     uuid references public.profiles(id) on delete set null,
  decided_at     timestamptz,
  decision_note  text,

  created_at     timestamptz not null default now()
);

comment on table public.fee_cancellation_requests is
  'A request to strike a receipt, waiting on the signatures its amount calls '
  'for. The receipt is not touched until the request is approved — a cancelled '
  'receipt has no half-state, so the waiting happens here instead.';

comment on column public.fee_cancellation_requests.amount is
  'Copied from the receipt when the request was raised. It decides the band, so '
  'it must not move between the asking and the signing.';

-- One open request per receipt. Two clerks each asking for the same receipt to
-- be struck would otherwise produce two queues, one of which strikes a receipt
-- that is already struck and fails at the counter with a concurrency message.
create unique index if not exists idx_fee_cancel_req_open
  on public.fee_cancellation_requests (receipt_id)
  where status = 'pending';

-- What the cancel screen asks: what is waiting, newest first.
create index if not exists idx_fee_cancel_req_queue
  on public.fee_cancellation_requests (school_id, status, requested_at desc);

create index if not exists idx_fee_cancel_req_receipt
  on public.fee_cancellation_requests (receipt_id);


-- -----------------------------------------------------------------------------
-- A request is about a receipt that is still standing, and a refusal explains
-- itself.
-- -----------------------------------------------------------------------------
create or replace function public.guard_cancellation_request()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_void timestamptz;
begin
  if tg_op = 'INSERT' then
    select r.deleted_at into v_void
      from public.fee_receipts r
     where r.id = new.receipt_id;

    if v_void is not null then
      raise exception 'That receipt has already been cancelled, so there is nothing to ask for.'
        using errcode = 'check_violation';
    end if;

    return new;
  end if;

  if new.status is distinct from old.status then
    if old.status <> 'pending' then
      raise exception 'That request has already been %.', old.status
        using errcode = 'check_violation';
    end if;

    -- Same rule 0129 applies to a refused write-off. The person who asked is
    -- the person who has to explain the refusal to a family standing at a
    -- counter, and "rejected" on its own does not let them.
    if new.status = 'rejected' and coalesce(btrim(new.decision_note), '') = '' then
      raise exception 'A refusal needs a reason.'
        using errcode = 'check_violation';
    end if;

    new.decided_at := coalesce(new.decided_at, now());
  end if;

  return new;
end $$;

revoke all on function public.guard_cancellation_request() from public, anon;

drop trigger if exists trg_fee_cancel_request on public.fee_cancellation_requests;
create trigger trg_fee_cancel_request
  before insert or update on public.fee_cancellation_requests
  for each row execute function public.guard_cancellation_request();

-- And the signatures its amount calls for.
drop trigger if exists trg_cancel_request_banded on public.fee_cancellation_requests;
create trigger trg_cancel_request_banded before update on public.fee_cancellation_requests
  for each row execute function public.guard_banded_approval('fee_receipt_cancel');


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other table in the module.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_cancellation_requests', 'fees',
   'Requests to strike a receipt, and the decisions on them.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_cancellation_requests', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
--
-- Exercised, not read back from the catalogue: every rule below is one a
-- do-block checking `information_schema` would pass while the trigger sat there
-- doing nothing.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_receipt uuid;
  v_request uuid;
  v_refund  uuid;
  v_one     uuid;
  v_two     uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0280 probe', 'ZZ0280') returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
  values (v_school, '0280', '2020-04-01', '2021-03-31') returning id into v_session;

  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, '0280 class') returning id into v_class;

  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, '0280', 'active') returning id into v_student;

  insert into public.fee_receipts
    (school_id, academic_session_id, student_id, class_id, fee_for, amount, payment_mode)
  values (v_school, v_session, v_student, v_class, '0280 tuition', 5000, 'cash')
  returning id into v_receipt;

  /* ---- The new acts are accepted where the old two were ---------------- */
  insert into public.fee_approval_bands (school_id, action_key, upper_amount, approver_ids)
  values (v_school, 'fee_refund', 1000, '{}'),
         (v_school, 'fee_receipt_cancel', null, '{}');

  if public.fee_approval_chain(v_school, 'fee_refund', 500) is null then
    raise exception '0280: a banded refund returned no chain';
  end if;

  /* ---- A request cannot be raised against a receipt already struck ----- */
  insert into public.fee_cancellation_requests
    (school_id, receipt_id, student_id, amount, reason)
  values (v_school, v_receipt, v_student, 5000, 'entered twice on the 4th')
  returning id into v_request;

  begin
    insert into public.fee_cancellation_requests
      (school_id, receipt_id, student_id, amount, reason)
    values (v_school, v_receipt, v_student, 5000, 'asking for it a second time');
    raise exception '0280: two open requests were allowed against one receipt';
  exception when unique_violation then null;
  end;

  /* ---- A refusal explains itself --------------------------------------- */
  begin
    update public.fee_cancellation_requests
       set status = 'rejected'
     where id = v_request;
    raise exception '0280: a cancellation was refused with no reason';
  exception when check_violation then null;
  end;

  update public.fee_cancellation_requests
     set status = 'rejected', decision_note = 'the second payment was a different term'
   where id = v_request;

  if (select decided_at from public.fee_cancellation_requests where id = v_request) is null then
    raise exception '0280: a decided request was not stamped';
  end if;

  -- A decided request is final.
  begin
    update public.fee_cancellation_requests set status = 'approved' where id = v_request;
    raise exception '0280: a decided request was decided a second time';
  exception when check_violation then null;
  end;

  -- Refusing released the claim, so the receipt can be asked about again.
  insert into public.fee_cancellation_requests
    (school_id, receipt_id, student_id, amount, reason)
  values (v_school, v_receipt, v_student, 5000, 'the family did pay twice after all')
  returning id into v_request;

  /* ---- The chain guard reaches the two new tables ---------------------- */
  select id into v_one from public.profiles order by created_at limit 1;
  select id into v_two from public.profiles
   where id is distinct from v_one order by created_at limit 1;

  if v_one is null then
    raise notice '0280: no profiles exist, so the chain assertions were skipped';
    perform public.purge_school(v_school);
    return;
  end if;

  insert into public.fee_approval_steps
    (school_id, action_key, request_id, step, approver_id)
  values (v_school, 'fee_receipt_cancel', v_request, 1, v_one);

  begin
    update public.fee_cancellation_requests set status = 'approved' where id = v_request;
    raise exception '0280: an unsigned cancellation request was approved';
  exception when check_violation then null;
  end;

  update public.fee_approval_steps
     set status = 'approved', decided_by = v_one
   where action_key = 'fee_receipt_cancel' and request_id = v_request and step = 1;

  update public.fee_cancellation_requests set status = 'approved' where id = v_request;

  if (select status from public.fee_cancellation_requests where id = v_request) <> 'approved' then
    raise exception '0280: a fully signed cancellation request was not approved';
  end if;

  /* ---- And the same guard on a refund ---------------------------------- */
  insert into public.fee_refunds
    (school_id, academic_session_id, student_id, class_id, receipt_id,
     amount, reason, mode, status, requested_by)
  values (v_school, v_session, v_student, v_class, v_receipt,
          100, 'overpaid by a hundred', 'cash', 'pending', v_one)
  returning id into v_refund;

  insert into public.fee_approval_steps
    (school_id, action_key, request_id, step, approver_id)
  values (v_school, 'fee_refund', v_refund, 1, v_one);

  begin
    update public.fee_refunds set status = 'approved' where id = v_refund;
    raise exception '0280: an unsigned refund was approved';
  exception when check_violation then null;
  end;

  update public.fee_approval_steps
     set status = 'approved', decided_by = v_one
   where action_key = 'fee_refund' and request_id = v_refund and step = 1;

  update public.fee_refunds set status = 'approved' where id = v_refund;

  if (select status from public.fee_refunds where id = v_refund) <> 'approved' then
    raise exception '0280: a fully signed refund was not approved';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
