-- =============================================================================
-- 0056 — Online payment: the order, before the money
--
-- `school_integrations` has held payment credentials since 0010 — provider, key
-- id, secret, webhook secret, test/live — one row per school, which is what
-- makes "each school uses its own gateway" a configuration question rather than
-- a code one. Nothing has ever used them.
--
-- This is the record that has to exist before a parent is sent to a gateway.
--
-- ── Why an order table at all ───────────────────────────────────────────────
-- A browser cannot be believed about money. The parent's device is told the
-- payment succeeded, and a device is a thing anybody can lie with; the only
-- trustworthy account of what happened is the gateway talking to the server,
-- which arrives later, on a different connection, possibly twice, possibly
-- after the parent has closed the tab.
--
-- So the flow is: WRITE THE ORDER FIRST, send the parent away, and let the
-- webhook find the order again. Without a row written before the redirect
-- there is nothing for the webhook to match, and a payment that arrives for an
-- unknown order is money the school has and cannot attribute.
--
-- ── Why the amount is here and not just on the gateway ──────────────────────
-- The amount is fixed at the moment the order is created and compared against
-- what the gateway reports. A gateway saying 100 for an order this school
-- raised at 10,000 is either a misconfiguration or an attack, and either way
-- the receipt must not be written.
--
-- ── One receipt, once ───────────────────────────────────────────────────────
-- Webhooks retry. A gateway that does not get a 200 quickly enough will send
-- the same event again, and a school with two receipts for one payment has a
-- reconciliation problem that takes a morning to unpick. `receipt_id` is
-- unique, and the settle path takes the order row's status as its lock.
-- =============================================================================

create table if not exists public.fee_payment_orders (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  student_id     uuid not null references public.students(id) on delete cascade,

  -- Which gateway raised it, recorded per order rather than read from the
  -- school's current setting: a school that switches from Razorpay to Cashfree
  -- on Tuesday still has Monday's orders to settle, and asking today's
  -- configuration who raised them would answer wrongly.
  provider       text not null,
  /** The gateway's own id. Unique per school so a webhook can find one row. */
  provider_order_id text,
  provider_payment_id text,

  amount         numeric(12, 2) not null check (amount > 0),
  /** What this payment is meant to settle. Copied onto the receipt verbatim. */
  intent         jsonb not null default '[]'::jsonb,
  description    text,

  -- created  → raised, parent not yet returned
  -- paid     → the gateway confirmed it, server to server
  -- failed   → the gateway said no
  -- expired  → abandoned; kept, because "the parent says they paid" needs an
  --            answer and silence is not one
  status         text not null default 'created'
                 check (status in ('created', 'paid', 'failed', 'expired')),

  /** Set once, when the payment is turned into money the school has. */
  receipt_id     uuid unique references public.fee_receipts(id) on delete set null,

  /** The gateway's last word, verbatim, for the argument that comes later. */
  last_event     jsonb,
  failure_reason text,

  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  settled_at     timestamptz,

  unique (school_id, provider_order_id)
);

comment on table public.fee_payment_orders is
  'An intent to pay, written BEFORE the parent is sent to the gateway. The '
  'webhook matches against it; without it, a payment that arrives is money the '
  'school has and cannot attribute.';

comment on column public.fee_payment_orders.amount is
  'Fixed when the order is raised and compared against what the gateway '
  'reports. A mismatch is a misconfiguration or an attack, and either way no '
  'receipt is written.';

comment on column public.fee_payment_orders.provider is
  'Recorded per order, not read from the school''s current setting: a school '
  'that changes gateway still has yesterday''s orders to settle.';

create index if not exists idx_payment_orders_school
  on public.fee_payment_orders (school_id, created_at desc);

create index if not exists idx_payment_orders_student
  on public.fee_payment_orders (student_id, status);

-- The webhook's lookup, and the only one on the hot path.
create index if not exists idx_payment_orders_provider_ref
  on public.fee_payment_orders (provider_order_id)
  where provider_order_id is not null;


-- -----------------------------------------------------------------------------
-- RLS. Read under fees; written server-side.
--
-- Orders are created and settled by the server — the settle path runs with the
-- service role because a webhook has no session at all, and the parent portal
-- has no authenticated tenant user behind it either. This policy is what lets
-- the office SEE them.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_payment_orders', 'admission.fees',
   'Online payment intents. Written server-side; read by the office.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_payment_orders', 'fees');
