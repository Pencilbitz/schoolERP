# M4 — Billing, Invoicing & Revenue

The module where mistakes are legally and financially expensive. Everything here is
double-entry-minded, immutable once issued, and reconcilable.

## M4.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every rupee billed is traceable: subscription event → invoice line → payment → settlement → ledger. |
| BR-2 | An issued invoice is **immutable**. Corrections happen through credit and debit notes, never by editing. |
| BR-3 | Invoice numbering is gapless, sequential, per financial year, per series — a statutory requirement in India. |
| BR-4 | GST is computed correctly: CGST+SGST for intra-state, IGST for inter-state, based on place of supply; exports are zero-rated. |
| BR-5 | Failed payments are retried on a defined dunning schedule with escalating tenant communication and an automatic suspension endpoint. |
| BR-6 | Refunds are traceable to the original payment and generate a credit note. |
| BR-7 | Revenue reports reconcile to the ledger to the paisa, at any point in time. |
| BR-8 | Payment gateway webhooks are verified, idempotent, and never the only source of truth — a reconciliation job compares our ledger to the gateway's daily. |
| BR-9 | Invoice PDFs are legally compliant, branded, and identical every time they are generated. |

## M4.2 Functional requirements

**Invoices** — generate (renewal, upgrade proration, add-on, setup fee, overage, manual), draft →
issue → send → pay → close; void (before payment); PDF; email; download; bulk issue; recurring
schedule; multi-currency; consolidated group invoicing.
**Payments** — record gateway payments, manual/offline payments (NEFT, cheque, cash) with proof
upload, partial payments, over-payments to credit balance, retry a failed payment, refund (full
or partial).
**Credit / debit notes** — issue against an invoice with a reason code; apply to a future invoice
or refund to source.
**Tax** — jurisdiction rules, GSTIN capture and validation, place of supply, HSN/SAC codes,
reverse charge, TDS deduction handling, tax report per period.
**Dunning** — configurable schedule, per-attempt communication, grace period, auto-suspend,
write-off.
**Revenue** — collected, outstanding, overdue ageing buckets, deferred revenue, MRR reconciliation.

## M4.3 User stories

| As a | I want | So that |
|---|---|---|
| Billing operator | invoices generated automatically on renewal | nobody has to remember to bill 1,284 schools |
| Billing operator | a gapless invoice series per financial year | our filings pass audit |
| Accountant | GST split correctly by place of supply | GSTR-1 filing is a download, not a reconstruction |
| Billing operator | to record a cheque payment with a scan attached | offline payments (common for Indian schools) are first-class |
| Billing operator | failed payments retried automatically with escalating emails | recovery does not depend on manual chasing |
| Owner | outstanding ageing (0–30/31–60/61–90/90+) | I know our real collection risk |
| Support | to see a tenant's full payment history in their detail tab | I answer billing questions without switching tools |
| Auditor | every financial mutation immutable and attributed | the ledger is defensible |

## M4.4 UI wireframe description

**Invoices list**

```
Stat strip: Issued ₹41.2L · Collected ₹36.4L · Outstanding ₹4.8L · Overdue ₹1.9L (21)
Saved views: All · Draft · Open · Overdue · Paid · Void · This FY
Columns: ☐ | Invoice # | Tenant | Issued | Due | Subtotal | Tax | Total | Paid | Balance | Status
Row status pills: Draft · Open · Partially paid · Paid · Overdue · Void · Written off
Bulk: Issue · Send · Download PDFs (zip) · Mark paid (offline) · Export
```

**Invoice detail**

```
┌ INV/2026-27/000482        [Open]  Due 12 Sep 2026  (in 8 days)            ┐
│ DPS Vasant Kunj · GSTIN 07AABCU9603R1ZM · Place of supply: Delhi (07)     │
│                    [Send] [Download PDF] [Record payment] [Credit note] [⋯]│
├──────────────────────────────────────────────────────────────────────────┤
│ Line                          HSN/SAC   Qty   Rate      Amount            │
│ Pro plan — yearly             998314      1   24,800.00  24,800.00        │
│   12 Sep 2026 – 11 Sep 2027                                               │
│ Add-on: 10 GB storage         998314      2      500.00   1,000.00        │
│ Coupon LAUNCH20 (20%)                                    −5,160.00        │
│                                          Subtotal        20,640.00        │
│                                          CGST 9%          1,857.60        │
│                                          SGST 9%          1,857.60        │
│                                          Total           24,355.20        │
│                                          Paid                 0.00        │
│                                          Balance         24,355.20        │
├──────────────────────────────────────────────────────────────────────────┤
│ Timeline: Generated 12 Aug · Issued 12 Aug · Emailed 12 Aug · Reminder 5 Sep│
│ Payments: none                Credit notes: none        [Audit drawer ▸]   │
└──────────────────────────────────────────────────────────────────────────┘
```

**Revenue dashboard** — collected vs invoiced by month, ageing bar, top debtors, payment-method
mix, gateway success rate, refund rate, deferred revenue schedule.

**Dunning board** — kanban by attempt stage (Reminder → Retry 1 → Retry 2 → Final notice →
Suspended → Written off) with tenant cards showing amount, days overdue, and last contact.

## M4.5 Navigation flow

```
/billing
  ├ /invoices ──── row → /billing/invoices/[id]
  │     ├ [+ New invoice] → manual invoice builder
  │     ├ Record payment → dialog → payment row → status recalculated
  │     ├ Credit note → reason + lines → /billing/credit-notes/[id]
  │     ├ Void → confirmation (only while unpaid) → status void
  │     └ Send → email with PDF → delivery tracked (§M13)
  ├ /payments ─── row → payment detail → linked invoice, gateway ref, refund action
  ├ /credit-notes
  ├ /dunning ──── kanban → card → tenant + invoice + next action
  ├ /tax ──────── rules, GSTIN registry, period returns (GSTR-1 export)
  └ /revenue ──── the revenue dashboard

/tenants/[id]/billing → the same data filtered to one tenant
```

## M4.6 Database tables

```sql
-- Gapless numbering per series per financial year.
create table if not exists platform.number_series (
  id            uuid primary key default gen_random_uuid(),
  kind          text not null check (kind in ('invoice','credit_note','debit_note','payment','receipt')),
  series_code   text not null,                 -- 'INV'
  fiscal_year   text not null,                 -- '2026-27'
  prefix        text not null,                 -- 'INV/2026-27/'
  next_number   bigint not null default 1,
  padding       smallint not null default 6,
  created_at    timestamptz not null default now(),
  unique (kind, series_code, fiscal_year)
);

-- Gapless allocation: row lock, not a sequence (sequences leak numbers on rollback).
create or replace function platform.next_document_number(p_kind text, p_series text, p_fy text)
returns text language plpgsql security definer set search_path = platform as $$
declare v_row platform.number_series;
begin
  select * into v_row from platform.number_series
   where kind = p_kind and series_code = p_series and fiscal_year = p_fy
   for update;                                  -- serialises concurrent issuers
  if not found then
    raise exception 'EO_SERIES_MISSING:%/%/%', p_kind, p_series, p_fy;
  end if;
  update platform.number_series set next_number = next_number + 1 where id = v_row.id;
  return v_row.prefix || lpad(v_row.next_number::text, v_row.padding, '0');
end $$;

-- Tax jurisdictions and versioned rates.
create table if not exists platform.tax_rules (
  id             uuid primary key default gen_random_uuid(),
  country        char(2) not null default 'IN',
  state_code     text,                          -- '07' Delhi; null = any
  tax_kind       text not null check (tax_kind in ('gst_intra','gst_inter','vat','none','zero_rated')),
  components     jsonb not null default '[]'::jsonb,  -- [{"name":"CGST","rate":9},{"name":"SGST","rate":9}]
  hsn_sac        text,                          -- '998314' — SaaS in India
  effective_from date not null,
  effective_to   date,
  created_at     timestamptz not null default now()
);
create index if not exists idx_tax_rules_lookup
  on platform.tax_rules(country, state_code, effective_from desc);

-- Tenant billing identity (separate from the school profile — the payer may differ).
create table if not exists platform.billing_accounts (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid references public.schools(id) on delete cascade,
  group_id      uuid references platform.tenant_groups(id) on delete cascade,
  legal_name    text not null,
  gstin         text,
  pan           text,
  tax_country   char(2) not null default 'IN',
  state_code    text,                           -- place of supply
  billing_email text not null,
  cc_emails     text[] not null default '{}',
  address_line1 text, address_line2 text, city text, postal_code text,
  currency      char(3) not null default 'INR',
  payment_terms_days smallint not null default 15,
  credit_balance numeric(14,2) not null default 0,
  gateway_customer_id text,
  is_tds_applicable boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (school_id is not null or group_id is not null)
);
create unique index if not exists idx_billing_accounts_school
  on platform.billing_accounts(school_id) where school_id is not null;

-- Invoices. Immutable once status leaves 'draft'.
create table if not exists platform.invoices (
  id              uuid primary key default gen_random_uuid(),
  number          text unique,                  -- null while draft
  billing_account_id uuid not null references platform.billing_accounts(id) on delete restrict,
  school_id       uuid references public.schools(id) on delete set null,  -- history outlives the tenant
  group_id        uuid references platform.tenant_groups(id) on delete set null,
  kind            text not null default 'subscription'
                    check (kind in ('subscription','proration','addon','setup','overage','manual','adjustment')),
  status          text not null default 'draft'
                    check (status in ('draft','open','partially_paid','paid','overdue','void','written_off')),
  currency        char(3) not null default 'INR',
  fx_rate         numeric(14,6) not null default 1,   -- to platform base currency, booked at issue
  subtotal        numeric(14,2) not null default 0,
  discount_total  numeric(14,2) not null default 0,
  tax_total       numeric(14,2) not null default 0,
  total           numeric(14,2) not null default 0,
  amount_paid     numeric(14,2) not null default 0,
  balance         numeric(14,2) generated always as (total - amount_paid) stored,
  tds_amount      numeric(14,2) not null default 0,
  place_of_supply text,
  tax_kind        text,
  period_start    date, period_end date,        -- the service period this covers
  issued_at       timestamptz,
  due_date        date,
  paid_at         timestamptz,
  voided_at       timestamptz, void_reason text,
  written_off_at  timestamptz, write_off_reason text,
  pdf_path        text,
  notes           text,
  created_by      uuid references platform.operators(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists idx_invoices_account on platform.invoices(billing_account_id, created_at desc);
create index if not exists idx_invoices_school on platform.invoices(school_id, created_at desc);
create index if not exists idx_invoices_open
  on platform.invoices(due_date) where status in ('open','partially_paid','overdue');
create index if not exists idx_invoices_status on platform.invoices(status, issued_at desc);

-- Immutability: once issued, only a whitelist of columns may change.
create or replace function platform.invoice_immutable()
returns trigger language plpgsql as $$
begin
  if old.status <> 'draft' then
    if new.subtotal is distinct from old.subtotal
       or new.tax_total is distinct from old.tax_total
       or new.total    is distinct from old.total
       or new.number   is distinct from old.number
       or new.currency is distinct from old.currency then
      raise exception 'EO_INVOICE_IMMUTABLE: issue a credit note instead';
    end if;
  end if;
  return new;
end $$;
create trigger trg_invoice_immutable before update on platform.invoices
  for each row execute function platform.invoice_immutable();

create table if not exists platform.invoice_lines (
  id           uuid primary key default gen_random_uuid(),
  invoice_id   uuid not null references platform.invoices(id) on delete cascade,
  line_no      smallint not null,
  description  text not null,
  detail       text,                            -- service period, quantity basis
  hsn_sac      text,
  quantity     numeric(12,3) not null default 1,
  unit_price   numeric(14,2) not null,
  discount     numeric(14,2) not null default 0,
  amount       numeric(14,2) not null,
  tax_components jsonb not null default '[]'::jsonb,   -- [{"name":"CGST","rate":9,"amount":1857.60}]
  tax_amount   numeric(14,2) not null default 0,
  ref_kind     text, ref_id uuid,                -- subscription_event, addon, coupon
  unique (invoice_id, line_no)
);

create table if not exists platform.payments (
  id             uuid primary key default gen_random_uuid(),
  number         text unique,
  invoice_id     uuid references platform.invoices(id) on delete set null,
  billing_account_id uuid not null references platform.billing_accounts(id) on delete restrict,
  school_id      uuid references public.schools(id) on delete set null,
  amount         numeric(14,2) not null check (amount > 0),
  currency       char(3) not null default 'INR',
  method         text not null check (method in
                   ('card','netbanking','upi','wallet','neft','rtgs','imps','cheque','cash','credit_balance','other')),
  status         text not null default 'pending'
                   check (status in ('pending','succeeded','failed','refunded','partially_refunded','disputed')),
  gateway        text,                           -- 'razorpay' | 'stripe' | null for offline
  gateway_payment_id text,
  gateway_order_id   text,
  gateway_fee    numeric(14,2) not null default 0,
  failure_code   text, failure_reason text,
  proof_file_id  uuid,                           -- cheque scan / bank advice
  received_at    timestamptz not null default now(),
  reconciled_at  timestamptz,
  recorded_by    uuid references platform.operators(id) on delete set null,
  meta           jsonb not null default '{}'::jsonb,
  created_at     timestamptz not null default now()
);
create unique index if not exists idx_payments_gateway_ref
  on platform.payments(gateway, gateway_payment_id) where gateway_payment_id is not null;
create index if not exists idx_payments_invoice on platform.payments(invoice_id);
create index if not exists idx_payments_account on platform.payments(billing_account_id, received_at desc);
create index if not exists idx_payments_unreconciled
  on platform.payments(received_at) where reconciled_at is null and status = 'succeeded';

create table if not exists platform.credit_notes (
  id           uuid primary key default gen_random_uuid(),
  number       text unique,
  kind         text not null default 'credit' check (kind in ('credit','debit')),
  invoice_id   uuid references platform.invoices(id) on delete set null,
  billing_account_id uuid not null references platform.billing_accounts(id) on delete restrict,
  school_id    uuid references public.schools(id) on delete set null,
  reason_code  text not null check (reason_code in
                 ('service_credit','downgrade','duplicate_charge','billing_error','goodwill',
                  'cancellation','tax_correction','price_correction','other')),
  reason       text,
  currency     char(3) not null default 'INR',
  subtotal     numeric(14,2) not null default 0,
  tax_total    numeric(14,2) not null default 0,
  total        numeric(14,2) not null default 0,
  applied_to_invoice_id uuid references platform.invoices(id) on delete set null,
  refund_payment_id uuid references platform.payments(id) on delete set null,
  status       text not null default 'draft'
                 check (status in ('draft','issued','applied','refunded','void')),
  issued_at    timestamptz, pdf_path text,
  created_by   uuid references platform.operators(id) on delete set null,
  created_at   timestamptz not null default now()
);
create table if not exists platform.credit_note_lines (
  id             uuid primary key default gen_random_uuid(),
  credit_note_id uuid not null references platform.credit_notes(id) on delete cascade,
  line_no        smallint not null,
  description    text not null,
  hsn_sac        text,
  quantity       numeric(12,3) not null default 1,
  unit_price     numeric(14,2) not null,
  amount         numeric(14,2) not null,
  tax_components jsonb not null default '[]'::jsonb,
  tax_amount     numeric(14,2) not null default 0,
  unique (credit_note_id, line_no)
);

create table if not exists platform.refunds (
  id          uuid primary key default gen_random_uuid(),
  payment_id  uuid not null references platform.payments(id) on delete restrict,
  credit_note_id uuid references platform.credit_notes(id) on delete set null,
  amount      numeric(14,2) not null check (amount > 0),
  currency    char(3) not null default 'INR',
  status      text not null default 'pending'
                check (status in ('pending','processing','succeeded','failed')),
  gateway_refund_id text,
  reason      text not null,
  requested_by uuid references platform.operators(id) on delete set null,
  approved_by  uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now(),
  completed_at timestamptz
);

-- Dunning: the schedule and each tenant's progress through it.
create table if not exists platform.dunning_policies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  is_default  boolean not null default false,
  -- [{"day":0,"action":"email","template":"invoice_due"},
  --  {"day":3,"action":"retry_payment"},
  --  {"day":7,"action":"email","template":"overdue_1"},
  --  {"day":14,"action":"restrict"},
  --  {"day":21,"action":"suspend"},
  --  {"day":45,"action":"write_off"}]
  steps       jsonb not null default '[]'::jsonb,
  grace_days  smallint not null default 3,
  created_at  timestamptz not null default now()
);
create table if not exists platform.dunning_runs (
  id          uuid primary key default gen_random_uuid(),
  invoice_id  uuid not null references platform.invoices(id) on delete cascade,
  policy_id   uuid references platform.dunning_policies(id) on delete set null,
  step_index  smallint not null default 0,
  status      text not null default 'active'
                check (status in ('active','recovered','suspended','written_off','cancelled')),
  attempts    smallint not null default 0,
  last_action_at timestamptz,
  next_action_at timestamptz,
  created_at  timestamptz not null default now()
);
create index if not exists idx_dunning_next
  on platform.dunning_runs(next_action_at) where status = 'active';

-- Daily reconciliation against the gateway's settlement report.
create table if not exists platform.settlement_batches (
  id           uuid primary key default gen_random_uuid(),
  gateway      text not null,
  settled_on   date not null,
  gross        numeric(14,2) not null default 0,
  fees         numeric(14,2) not null default 0,
  tax_on_fees  numeric(14,2) not null default 0,
  net          numeric(14,2) not null default 0,
  payment_count integer not null default 0,
  matched_count integer not null default 0,
  variance     numeric(14,2) not null default 0,
  status       text not null default 'pending'
                 check (status in ('pending','matched','variance','resolved')),
  raw          jsonb not null default '{}'::jsonb,
  created_at   timestamptz not null default now(),
  unique (gateway, settled_on)
);
```

## M4.7 Relationships

```
billing_accounts 1──N invoices           restrict (never orphan a financial document)
invoices        1──N invoice_lines       cascade
invoices        1──N payments            set null (a payment may be unapplied/advance)
invoices        1──N credit_notes        set null
credit_notes    1──N credit_note_lines   cascade
payments        1──N refunds             restrict
invoices        1──1 dunning_runs        cascade
schools         1──N invoices            SET NULL — financial history survives tenant purge
tenant_groups   1──N invoices            consolidated billing
subscription_events (§M3) ──→ invoice_lines.ref_id
```

The `school_id … on delete set null` on invoices is deliberate and important: purging a tenant
must never delete its financial history. `billing_accounts.legal_name` and the invoice's stored
snapshot fields keep the document readable after the tenant is gone.

## M4.8 Indexes

Inline above. Hot paths: the overdue sweep (`idx_invoices_open` on `due_date`, partial), the
dunning tick (`idx_dunning_next`, partial), webhook lookup (`idx_payments_gateway_ref`, unique
partial — this is also the idempotency guarantee), tenant billing tab (`idx_invoices_school`),
and unreconciled payments. Ageing buckets are computed from `due_date` with a
`generated always as` age band on a materialised view refreshed hourly rather than a per-query
`case`.

## M4.9 API design

```ts
// Invoices
listInvoices(filter, page): Promise<Paged<InvoiceRow>>
getInvoice(id): Promise<InvoiceDetail>
createManualInvoice(input): ActionResult<{ id }>            // draft
addInvoiceLine / updateInvoiceLine / removeInvoiceLine       // draft only
issueInvoice(id): ActionResult<{ number: string }>           // allocates number, freezes totals
sendInvoice(id, { to?, cc? }): ActionResult<void>
voidInvoice(id, reason): ActionResult<void>                  // unpaid only
writeOffInvoice(id, reason): ActionResult<void>              // owner/billing
regenerateInvoicePdf(id): ActionResult<{ path }>
bulkIssue(ids) / bulkSend(ids) / bulkDownloadPdf(ids): ActionResult<{ jobId }>

// Payments
recordPayment(input: { invoiceId?, amount, method, receivedAt, reference, proofFileId? })
retryPayment(invoiceId): ActionResult<{ paymentId }>
refundPayment(paymentId, { amount, reason, creditNote: boolean }): ActionResult<{ refundId }>
applyCreditBalance(invoiceId, amount): ActionResult<void>
reconcileSettlement(gateway, date): ActionResult<{ matched; variance }>

// Credit / debit notes
createCreditNote(input) / issueCreditNote(id) / applyCreditNote(id, invoiceId)
createDebitNote(input)

// Tax
listTaxRules / upsertTaxRule / validateGstin(gstin)
taxReport(period, kind: 'gstr1'|'summary'): ActionResult<{ runId }>

// Dunning
listDunning(filter) / advanceDunning(id) / pauseDunning(id, reason) / cancelDunning(id)

// Revenue
revenueSummary(period): Promise<RevenueSummary>
agingReport(asOf): Promise<AgingBucket[]>
```

Postgres:

```sql
platform.compute_invoice_totals(p_invoice_id uuid) returns void   -- lines → subtotal/tax/total
platform.apply_tax(p_account_id uuid, p_amount numeric, p_at date)
  returns table (component text, rate numeric, amount numeric)
platform.generate_renewal_invoices(p_for_date date) returns integer
platform.post_payment(p_payment_id uuid) returns void   -- updates invoice status, dunning, subscription
platform.invoice_aging(p_as_of date) returns table (bucket text, count int, amount numeric)
```

**Tax computation** lives in the database, not the app: it must produce the same numbers for the
UI, the PDF renderer, the API, and the GSTR-1 export.

## M4.10 Validation rules

| Rule |
|---|
| A draft invoice needs ≥ 1 line, a billing account, a currency and a due date before issue |
| Issue allocates the number inside the same transaction that freezes totals — never before |
| GSTIN: 15 chars, checksum-validated, state code must match `billing_accounts.state_code` |
| Place of supply required when `tax_country = 'IN'` |
| Payment amount > 0 and ≤ invoice balance + a configurable over-payment tolerance (excess goes to `credit_balance`) |
| Offline payment requires `received_at`, a reference, and (over ₹50,000) a proof file |
| Refund ≤ payment amount − already refunded |
| Credit note total ≤ the referenced invoice's total, and its tax must recompute from the same rule version |
| Void allowed only while `amount_paid = 0` |
| Write-off requires `billing` or `owner` and a reason ≥ 10 chars |
| A financial year's series must exist before the first invoice of that year (checked by a pre-flight job on 25 March) |
| Currency of payment must equal the invoice currency |
| `fx_rate` booked at issue and never re-derived |

## M4.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View invoices | ✓ | ✓ | ✓ | ▲ own tenant | ✓ | — | ✓ | ✓ |
| Create/edit draft | ✓ | ✓ | ✓ | — | — | — | — | — |
| Issue invoice | ✓ | — | ✓ | — | — | — | — | — |
| Send invoice | ✓ | ✓ | ✓ | — | ✓ | — | — | — |
| Void invoice | ✓ | — | ✓ | — | — | — | — | — |
| Write off | ✓ | — | ▲ ≤ ₹50k | — | — | — | — | — |
| Record payment | ✓ | ✓ | ✓ | — | — | — | — | — |
| Refund | ✓ | — | ▲ ≤ ₹25k, above needs owner | — | — | — | — | — |
| Credit / debit note | ✓ | — | ✓ | — | — | — | — | — |
| Edit tax rules | ✓ | — | ✓ | — | — | — | — | — |
| Dunning control | ✓ | ✓ | ✓ | — | — | — | — | — |
| Revenue reports | ✓ | ✓ | ✓ | — | — | — | ▲ aggregate | ✓ |
| Export financial data | ✓ | — | ✓ | — | — | — | — | ▲ aggregate |

Every action above additionally requires MFA within the last 12 hours (§M14) — money movement is
step-up-authenticated.

## M4.12 Notifications

**Tenant:** invoice issued (with PDF) · payment received (receipt) · payment failed (with a retry
link) · reminder at −7/−1/0 days · overdue at +3/+7/+14 · service restriction warning ·
suspension notice · credit note issued · refund processed · card expiring in 30 days.

**Operators:** payment failed (billing) · high-value payment received > ₹1L (billing + owner) ·
refund requested above the approver's limit (owner) · settlement variance (billing + owner —
this is the fraud/error tripwire) · dunning reached suspension (billing + CSM) · write-off
executed (owner) · invoice generation job failed (billing + SRE) · GSTIN validation failure on a
new account (billing).

## M4.13 Automation rules

| Trigger | Action |
|---|---|
| Daily 01:00 | `generate_renewal_invoices(current_date + notice_days)` for subscriptions renewing |
| On invoice issue | render PDF → email → start the dunning clock at step 0 |
| Daily 02:00 | mark `open` invoices past `due_date` as `overdue`; create attention items |
| Every hour | advance `dunning_runs` where `next_action_at <= now()` |
| Gateway webhook | verify signature → upsert payment on `gateway_payment_id` → `post_payment()` |
| On payment covering the balance | invoice → `paid`; dunning → `recovered`; subscription → `active`; tenant unsuspended |
| Daily 06:00 | pull the gateway settlement report → `settlement_batches` → match → flag variance |
| Monthly 1st | tax period close: freeze the period, generate GSTR-1 data, notify billing |
| 25 March annually | pre-create the next financial year's number series |
| Card expiring in 30 days | notify the tenant |
| Refund succeeded at the gateway | credit note → `refunded`, payment → `refunded`/`partially_refunded` |

## M4.14 Reports

Revenue summary (invoiced / collected / outstanding / written off) · ageing (0–30/31–60/61–90/90+)
· collections by method and gateway · gateway fee analysis · refund and dispute rate · tax
summary and GSTR-1 export (B2B invoice-level with GSTIN, place of supply, HSN) · TDS deduction
report · deferred revenue schedule · dunning funnel and recovery rate · top debtors ·
settlement reconciliation with variance detail · revenue by plan / region / group.

## M4.15 Dashboard widgets

`kpi.collected` `kpi.outstanding` `kpi.overdue` `kpi.refunds` `kpi.gateway_success_rate`
`kpi.dso` (days sales outstanding) · `chart.collections_trend` `chart.aging` `chart.method_mix` ·
`list.overdue_invoices` `list.failed_payments` `list.latest_payments` `list.settlement_variances`.

## M4.16 Edge cases

| Case | Handling |
|---|---|
| Two operators issue the same draft simultaneously | `for update` row lock in `next_document_number` serialises; the second gets the next number, never a duplicate |
| Number series exhausted / missing for a new FY | pre-flight job on 25 March; issuing without a series raises `EO_SERIES_MISSING` rather than inventing a number |
| Webhook arrives twice | unique partial index on `(gateway, gateway_payment_id)` makes the second an upsert no-op |
| Webhook arrives before our payment row exists | upsert creates it; reconciliation links it to the invoice by `gateway_order_id` |
| Payment received for a voided invoice | recorded against the account as `credit_balance` with an alert |
| Over-payment | excess → `credit_balance`, auto-applied to the next invoice |
| Partial payment | status `partially_paid`; dunning continues on the remainder |
| Refund after the tenant is purged | invoice retains `school_id = null` but keeps the account; refund proceeds |
| Currency mismatch | rejected at validation |
| FX movement between issue and payment | invoice keeps the booked `fx_rate`; the difference is an FX gain/loss line in reporting, not an invoice change |
| Tax rate changes mid-period | `tax_rules.effective_from` governs; already-issued invoices are untouched |
| Inter-state vs intra-state misclassification discovered later | corrected by credit note + fresh invoice, never by editing |
| Tenant disputes a charge | invoice flagged `disputed` via the payment; dunning pauses; ticket auto-created (§M9) |
| Cheque bounces after being recorded | payment → `failed`, invoice balance restored, dunning resumes, tenant notified |
| Consolidated group invoice with one school suspended | invoice remains at group level; suspension is per school |
| Write-off then payment arrives | payment recorded, invoice → `paid`, write-off reversed by a debit note, audit trail preserved |
| Gateway settlement short by its fee | `gateway_fee` recorded per payment; net reconciliation matches |

## M4.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_INVOICE_IMMUTABLE` | editing an issued invoice | dialog offering "Create credit note" |
| `EO_SERIES_MISSING` | no number series for the FY | blocks issue; links to series setup |
| `EO_PAYMENT_EXCEEDS_BALANCE` | over-payment past tolerance | offers "record as advance credit" |
| `EO_REFUND_EXCEEDS_PAYMENT` | over-refund | inline with the refundable amount |
| `EO_GSTIN_INVALID` | checksum or state mismatch | field error explaining which |
| `EO_TAX_RULE_MISSING` | no rule for the jurisdiction+date | blocks issue, links to tax setup |
| `EO_APPROVAL_REQUIRED` | refund above limit | routes to owner approval |
| `EO_GATEWAY_ERROR` | provider failure | payment stays `pending`, retried, never silently marked paid |
| `EO_MFA_REQUIRED` | stale step-up | re-auth dialog, action resumes after |
| `EO_SETTLEMENT_VARIANCE` | ledger ≠ gateway | variance workbench listing unmatched rows both ways |

## M4.18 Acceptance criteria

- [ ] Invoice numbers are gapless and sequential per series per FY under 50 concurrent issuers (race-tested).
- [ ] An issued invoice cannot be modified through the API, the UI, or direct SQL under the app role.
- [ ] GST computes correctly for intra-state (CGST+SGST), inter-state (IGST), and export (zero-rated), verified against hand-worked examples.
- [ ] Invoice totals = Σ lines + tax − discount, to the paisa, on 10,000 generated invoices.
- [ ] A duplicated gateway webhook creates exactly one payment.
- [ ] `revenueSummary` reconciles to the sum of invoices and payments for any period, exactly.
- [ ] Dunning advances on schedule, suspends the tenant at the configured step, and recovers automatically when payment arrives.
- [ ] A refund produces a credit note, hits the gateway, and updates all three documents consistently.
- [ ] Daily settlement reconciliation flags an injected variance.
- [ ] Invoice PDF renders identically on regeneration and contains every statutory field.
- [ ] Purging a tenant leaves its invoices intact and readable.

## M4.19 Future enhancements

Full double-entry general ledger with journal export to Tally/Zoho Books/QuickBooks · revenue
recognition schedules · automated GST return filing via a GSP · e-invoicing (IRN/QR) once the
turnover threshold applies · payment links and hosted checkout for the tenant · auto-charge saved
mandates (eNACH/UPI AutoPay) · multi-entity billing for international subsidiaries · collections
scoring and smart dunning timing · customer billing portal inside the tenant app.

## M4.20 Folder structure

```
src/app/(super)/billing/
├── page.tsx                          revenue dashboard
├── invoices/ page.tsx new/page.tsx [invoiceId]/page.tsx
├── payments/ page.tsx [paymentId]/page.tsx
├── credit-notes/ page.tsx new/page.tsx [id]/page.tsx
├── dunning/ page.tsx                 kanban board
├── tax/ page.tsx rules/ returns/ gstin/
└── settlements/ page.tsx [batchId]/page.tsx

src/features/platform/billing/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     listInvoices, getInvoice, revenueSummary, agingReport
├── actions.ts     invoice/payment/credit-note/refund mutations (MFA-gated)
├── tax.ts         jurisdiction resolution + component computation (pure, unit-tested)
├── numbering.ts   client for next_document_number
├── proration.ts   (shared with M3)
├── dunning.ts     policy evaluation
├── reconcile.ts   settlement matching
├── widgets.ts
└── components/
    ├── invoice-table.tsx invoice-detail.tsx invoice-lines-editor.tsx
    ├── record-payment-dialog.tsx refund-dialog.tsx credit-note-form.tsx
    ├── aging-chart.tsx revenue-cards.tsx dunning-board.tsx
    ├── tax-rule-editor.tsx gstin-field.tsx settlement-variance-table.tsx
    └── money.tsx (currency-aware, tabular-nums, never a raw toFixed)

src/lib/platform/billing/{tax.ts,invoice-number.ts,pdf.ts,dunning.ts}
src/services/platform/{razorpay.ts,stripe.ts}
supabase/functions/platform-billing/   renewals · dunning · webhooks · settlement · pdf
supabase/migrations/0035_platform_billing.sql
```
