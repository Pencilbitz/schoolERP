-- =============================================================================
-- 0314 — WHAT THE GATEWAY ACTUALLY PAID OUT.
--
-- ── The gap between "paid" and "in the bank" ───────────────────────────────
-- `fee_payment_orders` records that a family paid. It does not, and cannot,
-- record what the school RECEIVED, and those are never the same number:
--
--     a parent pays                        ₹12,000
--     the gateway keeps its fee              −₹236
--     and GST on that fee                     −₹42
--     a chargeback from last week            −₹500
--     ─────────────────────────────────────────────
--     the bank statement shows             ₹11,222   under one UTR
--
-- Nothing in this system has ever held the four middle lines, so nobody could
-- answer the only question a bursar asks at month end: does the money in the
-- bank account match the money the software says was collected? The answer was
-- arrived at on paper, from a settlement report downloaded out of the gateway's
-- own dashboard, and it is the single most common reason a school distrusts a
-- fee system.
--
-- ── Two tables, because they answer different questions ───────────────────
--   `gateway_settlements`  — one payout. What arrived, under which UTR, on what
--                            date, into which bank account.
--   `gateway_adjustments`  — everything that made the payout differ from the
--                            payments: fees, tax, chargebacks, reversals.
--
-- Folded into one table they would be indistinguishable in a total, and the
-- total is the point. A payout of ₹11,222 with no adjustments and a payout of
-- ₹12,000 with ₹778 of deductions are the same net number and completely
-- different conversations with the gateway.
--
-- ── Where the rows come from ───────────────────────────────────────────────
-- Imported from the settlement report the office already downloads, or keyed by
-- hand. Deliberately NOT from a live settlement API: every provider exposes one
-- differently, two of the six providers this system offers have no adapter at
-- all, and a school on PayU would get an empty screen while a school on Razorpay
-- got a full one. `source` records which way a row arrived so an imported figure
-- is never mistaken for one somebody typed, and an API sync can be added later
-- writing the same tables.
--
-- ── The arithmetic is NOT enforced, on purpose ────────────────────────────
-- There is no check that `net = gross - fee - tax + adjustments`. It is somebody
-- else's arithmetic: gateways round per-transaction, apply GST at different
-- points, and occasionally settle a figure that does not tie to their own
-- report. Refusing to RECORD what the gateway actually did, because it disagrees
-- with what it should have done, would leave the school with no record of the
-- discrepancy — which is the one thing they need in order to argue about it.
--
-- So the columns are stored as given and the screen shows the variance. A
-- constraint here would turn a visible discrepancy into a failed import.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. The payouts                                                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.gateway_settlements (
  id                    uuid primary key default gen_random_uuid(),
  school_id             uuid not null references public.schools(id) on delete cascade,

  /** Which merchant account paid this out. Null on a hand-keyed row. */
  gateway_id            uuid references public.payment_gateways(id) on delete set null,
  /**
   * Which destination it came from — see 0310.
   *
   * A school running Route gets a SEPARATE payout per linked account, which is
   * the entire point of running it: transport money arrives in the transport
   * bank under its own UTR. Recording it makes the two reconcilable apart.
   */
  linked_account_id     uuid references public.payment_linked_accounts(id) on delete set null,

  /** Where it landed. What the bursar matches against a statement line. */
  bank_account_id       uuid references public.bank_accounts(id) on delete set null,

  /** The gateway's own id for this payout — `setl_XXXX` on Razorpay. */
  provider_settlement_id text,
  /** The bank reference on the statement. The actual matching key for a human. */
  utr                   text,

  /** What the payments added up to before anything was taken off. */
  gross_amount          numeric(14, 2) not null default 0,
  /** The gateway's commission. */
  fee_amount            numeric(14, 2) not null default 0,
  /** GST on that commission. Held apart because it is reclaimable and the fee is not. */
  tax_amount            numeric(14, 2) not null default 0,
  /** Chargebacks and reversals netted off this payout. Negative reduces it. */
  adjustment_amount     numeric(14, 2) not null default 0,
  /** What actually arrived. Stored as given — see the header on arithmetic. */
  net_amount            numeric(14, 2) not null default 0,

  /** The date on the bank statement, not the date somebody keyed it. */
  settled_on            date,
  status                text not null default 'processed'
    check (status in ('pending', 'processed', 'failed', 'reversed')),

  /** How this row arrived, so an import is never mistaken for a typed figure. */
  source                text not null default 'manual'
    check (source in ('manual', 'import', 'api')),

  note                  text,
  created_by            uuid references public.profiles(id) on delete set null,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

comment on table public.gateway_settlements is
  'One payout from a gateway into a school bank account: gross, the fee and tax '
  'taken off, adjustments netted, and what actually arrived under which UTR. '
  'Imported from the provider''s settlement report or keyed by hand — see 0314. '
  'The arithmetic is deliberately not enforced; the screen shows the variance.';

-- A gateway's own payout id identifies it. Partial, because a hand-keyed row
-- legitimately has none and Postgres would otherwise treat every null as
-- distinct anyway — stated as an index so the intent is readable.
create unique index if not exists idx_gateway_settlement_provider_id
  on public.gateway_settlements (school_id, provider_settlement_id)
  where provider_settlement_id is not null;

create index if not exists idx_gateway_settlements_period
  on public.gateway_settlements (school_id, settled_on desc);

drop trigger if exists trg_gateway_settlements_touch on public.gateway_settlements;
create trigger trg_gateway_settlements_touch before update on public.gateway_settlements
  for each row execute function public.touch_updated_at();


/* -------------------------------------------------------------------------- */
/* 2. Everything that made the payout differ from the payments                */
/* -------------------------------------------------------------------------- */

create table if not exists public.gateway_adjustments (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  /** The payout it was netted off, when it was netted off one. */
  settlement_id  uuid references public.gateway_settlements(id) on delete set null,
  gateway_id     uuid references public.payment_gateways(id) on delete set null,
  /** The payment it relates to, where there is one. A monthly platform fee has none. */
  order_id       uuid references public.fee_payment_orders(id) on delete set null,

  kind           text not null
    check (kind in ('fee', 'tax', 'chargeback', 'refund', 'reversal', 'hold', 'release', 'other')),

  /**
   * Signed. Negative takes money off the payout, positive puts it back.
   *
   * A sign rather than a separate direction column, because these are summed far
   * more often than they are filtered, and `sum(amount)` reading as the net
   * effect on the payout is what makes the reports honest. `release` and
   * `refund` reversals are the positive cases.
   */
  amount         numeric(14, 2) not null check (amount <> 0),

  reason         text,
  /** The gateway's own reference for it, where it gave one. */
  reference      text,
  occurred_on    date,

  source         text not null default 'manual'
    check (source in ('manual', 'import', 'api')),

  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now()
);

comment on table public.gateway_adjustments is
  'Why a payout differs from the payments in it: commission, GST, chargebacks, '
  'reversals and holds. Amount is SIGNED — negative reduces the payout — so a '
  'sum reads as the net effect. See 0314.';

create index if not exists idx_gateway_adjustments_settlement
  on public.gateway_adjustments (settlement_id);
create index if not exists idx_gateway_adjustments_period
  on public.gateway_adjustments (school_id, occurred_on desc);


/* -------------------------------------------------------------------------- */
/* 3. Which payout carried a given payment                                    */
/*                                                                            */
/* The join that turns two lists into a reconciliation. Without it the         */
/* settlements screen can show what arrived and the transactions screen can    */
/* show what was collected, and nothing can show that they agree.              */
/* -------------------------------------------------------------------------- */
alter table public.fee_payment_orders
  add column if not exists settlement_id uuid
    references public.gateway_settlements(id) on delete set null;

comment on column public.fee_payment_orders.settlement_id is
  'The payout this payment arrived in. Null while a payment is still awaiting '
  'settlement — which is the ordinary state for anything taken in the last day '
  'or two, and is what the "awaiting settlement" figure counts.';

create index if not exists idx_fee_payment_orders_settlement
  on public.fee_payment_orders (settlement_id)
  where settlement_id is not null;

-- The reconciliation question this module exists to answer, asked often enough
-- to deserve an index: money taken that never became a receipt.
create index if not exists idx_fee_payment_orders_unreceipted
  on public.fee_payment_orders (school_id, created_at desc)
  where status = 'paid' and receipt_id is null;

comment on index public.idx_fee_payment_orders_unreceipted is
  'Paid, but no receipt — the family has been charged and the school has no '
  'record of it in the ledger. The most important row in this module.';


/* -------------------------------------------------------------------------- */
/* 4. RLS                                                                     */
/*                                                                            */
/* `fees`, not `integrations`. These hold no credentials — a settlement is a   */
/* bank figure — and the person who needs them is the bursar reconciling a     */
/* statement, who has never had the integrations grant and should not need it. */
/* -------------------------------------------------------------------------- */
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('gateway_settlements', 'fees',
   'Gateway payouts. Holds no credentials — reconciliation is a bursar''s job.', true),
  ('gateway_adjustments', 'fees',
   'Fees, tax, chargebacks and reversals netted off a payout.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('gateway_settlements', 'fees');
select public.apply_tenant_rls('gateway_adjustments', 'fees');


/* -------------------------------------------------------------------------- */
/* 5. Verification                                                            */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_student uuid;
  v_bank    uuid;
  v_gw      uuid;
  v_setl    uuid;
  v_paid    uuid;
  v_orphan  uuid;
  v_count   int;
  v_sum     numeric;
  v_refused boolean;
begin
  insert into public.schools (name, code)
  values ('0314 probe', '0314-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date, is_active)
  values (v_school, '0314', current_date, current_date + 300, true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
  values (v_school, v_session, 'X') returning id into v_class;
  insert into public.students (school_id, academic_session_id, class_id, first_name, status)
  values (v_school, v_session, v_class, 'Probe', 'active') returning id into v_student;

  insert into public.bank_accounts (school_id, name, is_default, is_active)
  values (v_school, 'Main', true, true) returning id into v_bank;

  insert into public.payment_gateways (school_id, name, provider, is_active, bank_account_id)
  values (v_school, 'Merchant', 'razorpay', true, v_bank) returning id into v_gw;

  insert into public.gateway_settlements
    (school_id, gateway_id, bank_account_id, provider_settlement_id, utr,
     gross_amount, fee_amount, tax_amount, adjustment_amount, net_amount,
     settled_on, source)
  values (v_school, v_gw, v_bank, 'setl_0314', 'UTR0314',
          12000, 236, 42, -500, 11222, current_date, 'import')
  returning id into v_setl;

  /* A settled payment, and one that was paid and never receipted. */
  insert into public.fee_payment_orders
    (school_id, student_id, provider, gateway_id, amount, status, settlement_id, receipt_id)
  values (v_school, v_student, 'razorpay', v_gw, 12000, 'paid', v_setl, null)
  returning id into v_orphan;

  insert into public.fee_payment_orders
    (school_id, student_id, provider, gateway_id, amount, status)
  values (v_school, v_student, 'razorpay', v_gw, 500, 'created')
  returning id into v_paid;

  /* The orphan query — the reason this module exists. */
  select count(*) into v_count
    from public.fee_payment_orders o
   where o.school_id = v_school and o.status = 'paid' and o.receipt_id is null;
  if v_count <> 1 then
    raise exception '0314: the paid-but-unreceipted query found % rows, expected 1', v_count;
  end if;

  /* Adjustments sum as a net effect on the payout. */
  insert into public.gateway_adjustments
    (school_id, settlement_id, gateway_id, kind, amount, reason, occurred_on, source)
  values
    (v_school, v_setl, v_gw, 'fee', -236, 'Platform commission', current_date, 'import'),
    (v_school, v_setl, v_gw, 'tax', -42, 'GST on commission', current_date, 'import'),
    (v_school, v_setl, v_gw, 'chargeback', -500, 'Disputed by the payer', current_date, 'import'),
    (v_school, v_setl, v_gw, 'release', 278, 'Hold released', current_date, 'import');

  select sum(a.amount) into v_sum
    from public.gateway_adjustments a where a.settlement_id = v_setl;
  if v_sum <> -500 then
    raise exception '0314: signed adjustments summed to %rather than -500', v_sum;
  end if;

  /* A zero adjustment decides nothing and is refused. */
  v_refused := false;
  begin
    insert into public.gateway_adjustments (school_id, gateway_id, kind, amount)
    values (v_school, v_gw, 'other', 0);
  exception when check_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0314: a zero-amount adjustment was accepted';
  end if;

  /* One gateway payout id cannot be recorded twice — the import runs again. */
  v_refused := false;
  begin
    insert into public.gateway_settlements (school_id, provider_settlement_id)
    values (v_school, 'setl_0314');
  exception when unique_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0314: the same payout was imported twice';
  end if;

  /* Two hand-keyed rows with no payout id are both allowed. */
  insert into public.gateway_settlements (school_id, net_amount) values (v_school, 10);
  insert into public.gateway_settlements (school_id, net_amount) values (v_school, 20);

  /* Retiring a payout must not take the payments with it. */
  delete from public.gateway_settlements where id = v_setl;
  if not exists (select 1 from public.fee_payment_orders where id = v_orphan) then
    raise exception '0314: deleting a payout deleted the payments in it';
  end if;
  select o.settlement_id into v_setl from public.fee_payment_orders o where o.id = v_orphan;
  if v_setl is not null then
    raise exception '0314: an order still points at a payout that is gone';
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
