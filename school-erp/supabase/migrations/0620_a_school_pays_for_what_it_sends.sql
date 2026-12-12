-- 0620 — a school pays for what it sends.
--
-- Between an approved purchase order and a tax invoice an accountant would
-- accept, three things were missing. None of them was a bug in the sense of a
-- wrong line of code; each was a structure that had never been built.
--
-- 1. ONE GST RATE, FOR EVERYTHING.
--    `billing_settings.gst_rate` is a single number, and the generator applied
--    it to the only line it ever wrote. A platform that resells SMS alongside
--    its own software is making two different supplies on one invoice, and
--    nothing here could hold a second rate or a second SAC code.
--    `billing_tax_rules` (0582 §3) was built for versioned rates and has never
--    been read by anything at all.
--
-- 2. NOTHING BILLED USAGE.
--    `tenant_usage` (0010) is read by four screens and written by none:
--    `record_usage` has no caller anywhere in the codebase. The real record of
--    what a school sent is `message_log` — written on every send, 4,328 rows
--    at the time of writing — and no money had ever been computed from it.
--
-- 3. THE HOME STATE WAS NEVER SET.
--    `v_intra` in `generate_po_invoices` requires
--    `billing_settings.home_state_code`. It is NULL, and no screen could set
--    it, so every invoice this platform has raised was taxed IGST. Intra-state
--    CGST+SGST has not fired once. This migration cannot fix that by itself —
--    it is a value, not a structure — but it is why §1 exists, and the
--    platform settings screen added alongside it is where the value now goes.
--
-- The shape of the answer: a SERVICE CATALOGUE, where each billable thing
-- carries its own rate, its own GST percentage and its own HSN/SAC; a per-order
-- list of which services that customer actually bought and at what agreed
-- price; one function that decides the CGST/SGST-versus-IGST split so the rule
-- is written once; and a generator that emits one invoice line per service
-- instead of one line, full stop.

-- -----------------------------------------------------------------------------
-- 0. Sub-paisa rates.
-- -----------------------------------------------------------------------------
-- Bulk SMS is quoted in fractions of a paisa — ₹0.145 a message is an ordinary
-- number on a reseller's rate card. `unit_price numeric(14,2)` would store that
-- as ₹0.15 and overcharge by 3.4%, which on a school sending 40,000 messages a
-- year is real money and, worse, money that cannot be reconciled against the
-- rate the customer signed for.
alter table public.billing_invoice_lines
  alter column unit_price type numeric(14, 4);

-- -----------------------------------------------------------------------------
-- 1. What the seller is, and how it gets paid.
-- -----------------------------------------------------------------------------
-- The QR code on an invoice is only as useful as the payment details behind it,
-- and those had nowhere to live. A UPI VPA makes the invoice scannable-to-pay;
-- the bank block is what a school's accounts department actually uses for NEFT.
alter table public.billing_settings
  add column if not exists seller_address_line1 text,
  add column if not exists seller_address_line2 text,
  add column if not exists seller_city        text,
  add column if not exists seller_state       text,
  add column if not exists seller_postal_code text,
  add column if not exists seller_email       text,
  add column if not exists seller_phone       text,
  add column if not exists seller_website     text,
  add column if not exists upi_vpa            text,
  add column if not exists upi_payee_name     text,
  add column if not exists bank_name          text,
  add column if not exists bank_account_name  text,
  add column if not exists bank_account_number text,
  add column if not exists bank_ifsc          text,
  add column if not exists bank_branch        text,
  -- Printed under the totals. Statutory declarations and "cheques payable to".
  add column if not exists invoice_terms      text,
  add column if not exists invoice_notes      text,
  -- Usage is billed in arrears, one period behind the subscription (§5). An
  -- operator who does not want that at all can turn it off here rather than by
  -- deleting every service from every order.
  add column if not exists meter_usage        boolean not null default true,
  -- Whether a line's GST is worked out on the line or on the invoice total.
  -- Per line is the correct reading of the law once rates differ by line, and
  -- is the only option the generator implements; the column records the choice
  -- so a future rounding argument has a documented answer.
  add column if not exists tax_rounding       text not null default 'per_line'
    check (tax_rounding in ('per_line'));

comment on column public.billing_settings.gst_rate is
  'The FALLBACK rate, used only for a service whose own gst_rate is null. The '
  'rate that actually applies to a line comes from platform_service_rates, or '
  'from the purchase order''s override of it.';

-- -----------------------------------------------------------------------------
-- 2. The service catalogue — one row per billable thing.
-- -----------------------------------------------------------------------------
-- `kind` decides how a quantity is arrived at, and it is the whole reason this
-- table is not just a price list:
--
--   subscription — quantity is the billable roll; one per invoice, in advance.
--   usage        — quantity is counted from what the school actually did, in
--                  arrears, for a period that has closed.
--   fixed        — quantity is 1 and the rate is the whole charge: onboarding,
--                  training, a data migration. Billed once, on the first
--                  invoice of the order.
create table if not exists public.platform_service_rates (
  id             uuid primary key default gen_random_uuid(),
  code           text not null unique
                   check (code ~ '^[a-z][a-z0-9_]{1,38}$'),
  name           text not null,
  description    text,
  kind           text not null default 'usage'
                   check (kind in ('subscription','usage','fixed')),

  -- Which meter answers "how many". Null for subscription and fixed, whose
  -- quantities come from the roll and from the number 1 respectively.
  usage_metric   text
                   check (usage_metric in ('sms','whatsapp','email','push','storage_gb')),
  unit_label     text not null default 'unit',

  -- Four decimal places, for the same reason as §0.
  default_rate   numeric(12, 4) not null default 0 check (default_rate >= 0),
  -- Free allowance per billing period, applied before the rate. A plan that
  -- bundles "5,000 SMS included" is this number, not a discount line.
  included_free  integer not null default 0 check (included_free >= 0),

  -- THE POINT OF THE TABLE. Each service answers for its own tax. Null means
  -- "use billing_settings.gst_rate", so a catalogue that has never been touched
  -- behaves exactly as the platform did before this migration.
  gst_rate       numeric(5, 2) check (gst_rate >= 0 and gst_rate <= 100),
  hsn_sac        text,

  is_active      boolean not null default true,
  -- Charged by default on a new order, without an operator ticking it.
  bill_by_default boolean not null default false,
  sort_order     smallint not null default 100,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  -- A usage service with no meter can never produce a quantity; a subscription
  -- or fixed service with one would be read by the generator and ignored.
  constraint platform_service_metric_matches_kind
    check ((kind = 'usage') = (usage_metric is not null))
);

create index if not exists idx_platform_service_rates_active
  on public.platform_service_rates(is_active, sort_order);

drop trigger if exists trg_platform_service_rates_touch on public.platform_service_rates;
create trigger trg_platform_service_rates_touch before update on public.platform_service_rates
  for each row execute function public.touch_updated_at();

comment on table public.platform_service_rates is
  'The platform''s own rate card. One row per billable service, each carrying '
  'its own GST rate and HSN/SAC so one invoice can hold supplies taxed '
  'differently. Rates here are defaults; a purchase order may agree another.';

-- The catalogue, seeded. `on conflict do nothing` so re-running the migration
-- never overwrites a rate an operator has since negotiated downward.
insert into public.platform_service_rates
  (code, name, description, kind, usage_metric, unit_label,
   default_rate, included_free, gst_rate, hsn_sac, bill_by_default, sort_order)
values
  ('subscription', 'School ERP subscription',
   'The per-student licence fee, billed in advance for each service period.',
   'subscription', null, 'student',
   0, 0, 18.00, '998314', true, 10),

  ('sms', 'SMS messages',
   'Transactional SMS sent by the school. Counted from the delivery log, '
   'billed in arrears, and only for messages a provider accepted.',
   'usage', 'sms', 'message',
   0.2000, 0, 18.00, '998413', true, 20),

  ('whatsapp', 'WhatsApp messages',
   'WhatsApp template messages sent by the school.',
   'usage', 'whatsapp', 'message',
   0.8000, 0, 18.00, '998413', false, 30),

  ('email', 'Email messages',
   'Transactional email sent by the school.',
   'usage', 'email', 'message',
   0.0500, 2000, 18.00, '998413', false, 40),

  ('push', 'Push notifications',
   'Mobile push notifications delivered to parent and staff devices.',
   'usage', 'push', 'notification',
   0.0100, 10000, 18.00, '998413', false, 50),

  ('storage', 'Document storage',
   'Storage occupied by the school''s documents and media, per GB per period.',
   'usage', 'storage_gb', 'GB',
   12.0000, 5, 18.00, '998315', false, 60),

  ('onboarding', 'Onboarding & setup',
   'One-off implementation charge, billed on the first invoice of the order.',
   'fixed', null, 'engagement',
   0, 0, 18.00, '998314', false, 70),

  ('training', 'Staff training',
   'One-off training charge, billed on the first invoice of the order.',
   'fixed', null, 'engagement',
   0, 0, 18.00, '999293', false, 80)
on conflict (code) do nothing;

-- -----------------------------------------------------------------------------
-- 3. What this customer bought — the order's own rate card.
-- -----------------------------------------------------------------------------
-- A purchase order is a signed price. The catalogue moves; what a school agreed
-- to pay must not. So every service an order buys is COPIED onto the order at
-- the price agreed, and the generator reads the order, never the catalogue.
create table if not exists public.platform_purchase_order_services (
  id             uuid primary key default gen_random_uuid(),
  purchase_order_id uuid not null
                   references public.platform_purchase_orders(id) on delete cascade,
  service_code   text not null
                   references public.platform_service_rates(code) on delete restrict,

  rate           numeric(12, 4) not null default 0 check (rate >= 0),
  included_free  integer not null default 0 check (included_free >= 0),
  -- Null on either of these means "whatever the catalogue said when this row
  -- was written", resolved at generation by `platform_po_service_terms`.
  gst_rate       numeric(5, 2) check (gst_rate >= 0 and gst_rate <= 100),
  hsn_sac        text,
  notes          text,

  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (purchase_order_id, service_code)
);

create index if not exists idx_platform_po_services
  on public.platform_purchase_order_services(purchase_order_id);

drop trigger if exists trg_platform_po_services_touch on public.platform_purchase_order_services;
create trigger trg_platform_po_services_touch before update on public.platform_purchase_order_services
  for each row execute function public.touch_updated_at();

comment on table public.platform_purchase_order_services is
  'The services one purchase order buys, at the price that order agreed. Frozen '
  'once the order is approved, for the same reason the rate per student is.';

-- An addendum is not a re-pricing.
--
-- 0588 froze `rate_per_student` on an approved order and stated why: a
-- re-priced order bills differently from the document two people put their
-- names to. That argument applies with full force to the PRICE of a service
-- line — change SMS from ₹0.20 to ₹0.60 and the signed order says nothing
-- about it.
--
-- It does NOT apply to adding a service that was not on the order before.
-- Agreeing to buy something further is an addendum, which is ordinary
-- commercial practice and is settled by a signed annexure, not by tearing up
-- the contract and starting again. Refusing it would also mean every order
-- approved before this migration existed could never sell a message, because
-- it has no service rows and no way to acquire any.
--
-- So the rule is per-operation, not per-row:
--   INSERT on an approved order — allowed, and stamped, so the addendum is
--                                 visible on the order rather than silent.
--   UPDATE of a price, allowance, tax rate or SAC — refused.
--   DELETE — refused. Withdrawing a service is stopping a charge the school
--            agreed to pay; it is done by closing the order, so the record of
--            what was sold survives.
alter table public.platform_purchase_order_services
  add column if not exists agreed_at timestamptz not null default now(),
  add column if not exists agreed_by uuid references public.profiles(id) on delete set null,
  -- True when the row arrived after the order was approved, so the order detail
  -- can show it as an addendum rather than as original terms.
  add column if not exists is_addendum boolean not null default false;

create or replace function public.platform_po_service_frozen()
returns trigger language plpgsql set search_path = public as $$
declare
  v_status text;
begin
  select status into v_status
    from public.platform_purchase_orders
   where id = coalesce(new.purchase_order_id, old.purchase_order_id);

  if v_status is distinct from 'approved' then
    return coalesce(new, old);       -- a draft may be edited freely
  end if;

  if tg_op = 'INSERT' then
    new.is_addendum := true;         -- an addition, recorded as one
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception
      'EO_PO_FROZEN: a service cannot be removed from an approved purchase order — close the order instead';
  end if;

  if new.rate          is distinct from old.rate
     or new.included_free is distinct from old.included_free
     or new.gst_rate   is distinct from old.gst_rate
     or new.hsn_sac    is distinct from old.hsn_sac
     or new.service_code is distinct from old.service_code then
    raise exception
      'EO_PO_FROZEN: a service on an approved purchase order cannot be re-priced — close it and raise a new one';
  end if;

  return new;                        -- `notes` may still be corrected
end $$;

drop trigger if exists trg_platform_po_services_frozen on public.platform_purchase_order_services;
create trigger trg_platform_po_services_frozen
  before insert or update or delete on public.platform_purchase_order_services
  for each row execute function public.platform_po_service_frozen();

-- -----------------------------------------------------------------------------
-- 4. The GST split, written once.
-- -----------------------------------------------------------------------------
-- 0588 computed this inline inside the generator. With one rate and one line
-- that was defensible; with a rate per service it would be the same twelve
-- lines of rounding repeated per line, which is how a CGST half ends up a
-- paisa short of its SGST half in one branch and not the other.
--
-- Returns both the total and the components, from one rounding, because
-- computing the total separately is exactly the drift being avoided:
--   {"tax": 1234.56, "kind": "gst_intra",
--    "components": [{"name":"CGST","rate":9,"amount":617.28}, …]}
--
-- The halving rule is deliberate and must not be "round each half": CGST is
-- rounded and SGST takes the remainder, so the two always sum to the tax and
-- the tax always equals rate × amount. Splitting ₹18.01 gives 9.01 + 9.00,
-- never 9.01 + 9.01.
create or replace function public.billing_gst_split(
  p_amount numeric,
  p_rate   numeric,
  p_intra  boolean)
returns jsonb language plpgsql immutable as $$
declare
  v_tax  numeric(14,2);
  v_half numeric(14,2);
begin
  if p_amount is null or coalesce(p_rate, 0) <= 0 then
    return jsonb_build_object('tax', 0, 'kind', 'none', 'components', '[]'::jsonb);
  end if;

  v_tax := round(p_amount * p_rate / 100.0, 2);

  if coalesce(p_intra, false) then
    v_half := round(v_tax / 2, 2);
    return jsonb_build_object(
      'tax', v_tax,
      'kind', 'gst_intra',
      'components', jsonb_build_array(
        jsonb_build_object('name', 'CGST', 'rate', p_rate / 2, 'amount', v_half),
        jsonb_build_object('name', 'SGST', 'rate', p_rate / 2, 'amount', v_tax - v_half)));
  end if;

  return jsonb_build_object(
    'tax', v_tax,
    'kind', 'gst_inter',
    'components', jsonb_build_array(
      jsonb_build_object('name', 'IGST', 'rate', p_rate, 'amount', v_tax)));
end $$;

comment on function public.billing_gst_split(numeric, numeric, boolean) is
  'The CGST/SGST-versus-IGST decision and its rounding, in one place. CGST is '
  'rounded and SGST takes the remainder so the halves always sum to the tax.';

-- The terms that actually apply to one service on one order: the order's
-- agreement, falling back to the catalogue, falling back to the platform
-- default. Resolved in SQL rather than in the generator so the settings screen
-- and the generator cannot disagree about what a blank override means.
create or replace function public.platform_po_service_terms(p_purchase_order uuid)
returns table (
  code          text,
  name          text,
  kind          text,
  usage_metric  text,
  unit_label    text,
  rate          numeric,
  included_free integer,
  gst_rate      numeric,
  hsn_sac       text)
language sql stable set search_path = public as $$
  select sr.code,
         sr.name,
         sr.kind,
         sr.usage_metric,
         sr.unit_label,
         pos.rate,
         pos.included_free,
         coalesce(pos.gst_rate, sr.gst_rate,
                  (select bs.gst_rate from public.billing_settings bs where bs.id)),
         coalesce(nullif(pos.hsn_sac, ''), nullif(sr.hsn_sac, ''),
                  (select bs.hsn_sac from public.billing_settings bs where bs.id))
    from public.platform_purchase_order_services pos
    join public.platform_service_rates sr on sr.code = pos.service_code
   where pos.purchase_order_id = p_purchase_order
     and sr.is_active
   order by sr.sort_order, sr.code
$$;

-- -----------------------------------------------------------------------------
-- 5. The meter — what a school actually sent.
-- -----------------------------------------------------------------------------
-- Counted from `message_log`, which is written on every send attempt, and NOT
-- from `tenant_usage`, which nothing writes.
--
-- `status = 'sent'` only. 0051 is explicit that the three statuses mean
-- different things: `sent` is "the provider accepted it", `failed` is "the
-- provider refused", `skipped` is "there was nothing configured or nobody to
-- send to". A school is charged for the first and not the other two — billing
-- for a failure charges a customer for our outage, and billing for a skip
-- charges them for a blank field.
--
-- Storage is a STANDING figure, not a sum of events: `school_settings
-- .storage_used_mb` is what is occupied now. Metering it per period means
-- charging for the occupancy observed when the invoice was cut, which is the
-- only honest reading available without a storage history table.
-- SECURITY INVOKER, deliberately — note the absence of `security definer`.
--
-- It takes a school id, and a definer that takes a school id and does not check
-- it is a hole: a definer runs as its owner, so RLS does not apply inside it,
-- and whoever may call it may call it for ANYBODY. Revoking execute from
-- `authenticated` (§10) closes that, but it closes it in a grant that a later
-- migration could restore without anyone noticing.
--
-- Invoker rights need no such care. Called from `generate_po_invoices` — itself
-- a definer owned by `postgres` — the effective user inside is that owner, so
-- the generator reads every school exactly as it must. Called by the service
-- role from the settings preview, likewise. Called by anybody else, RLS on
-- `message_log` scopes the answer to their own school, which is the correct
-- answer rather than a refusal. The privilege comes from the caller that has
-- it, instead of being minted here and then guarded.
create or replace function public.platform_service_usage(
  p_school uuid,
  p_from   date,
  p_to     date)
returns table (metric text, quantity numeric)
language sql stable set search_path = public as $$
  select m.channel::text as metric, count(*)::numeric as quantity
    from public.message_log m
   where m.school_id = p_school
     and m.status = 'sent'
     and m.created_at >= p_from::timestamptz
     and m.created_at <  (p_to + 1)::timestamptz
     and m.channel in ('sms','whatsapp','email','push')
   group by m.channel

  union all

  select 'storage_gb',
         round(coalesce(ss.storage_used_mb, 0) / 1024.0, 3)
    from public.school_settings ss
   where ss.school_id = p_school
$$;

comment on function public.platform_service_usage(uuid, date, date) is
  'What one school sent in a window, from message_log, counting only messages a '
  'provider accepted. Storage is the occupancy now, there being no history of it.';

-- `tenant_usage` becomes true.
--
-- The table has been read by the tenant subscription screen, the console tenant
-- list, the per-tenant usage screen and two dashboards since 0010, and written
-- by nothing — `record_usage` was never called from anywhere. Those screens
-- have shown every school zero for its entire life.
--
-- Rather than add the missing call to forty send paths, roll the log into the
-- table: `message_log` already knows, and a monthly rollup is idempotent in a
-- way an incrementing counter can never be. Called by the nightly sweep.
create or replace function public.sync_tenant_usage(p_period date default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_period date := date_trunc('month', coalesce(p_period, current_date))::date;
  v_end    date := (v_period + interval '1 month' - interval '1 day')::date;
  v_rows   integer := 0;
begin
  with counted as (
    select m.school_id,
           count(*) filter (where m.channel = 'sms')   as sms,
           count(*) filter (where m.channel = 'email') as email,
           count(*) filter (where m.channel in ('push','whatsapp')) as push
      from public.message_log m
     where m.status = 'sent'
       and m.created_at >= v_period::timestamptz
       and m.created_at <  (v_end + 1)::timestamptz
     group by m.school_id
  ),
  merged as (
    insert into public.tenant_usage
        (school_id, period, sms_count, email_count, push_count, storage_mb)
    select c.school_id, v_period, c.sms, c.email, c.push,
           coalesce((select ss.storage_used_mb from public.school_settings ss
                      where ss.school_id = c.school_id), 0)
      from counted c
    on conflict (school_id, period) do update set
      -- Assigned, not incremented: this is a rollup of the log, so the log's
      -- count IS the answer. `+=` here would double every night.
      sms_count   = excluded.sms_count,
      email_count = excluded.email_count,
      push_count  = excluded.push_count,
      storage_mb  = excluded.storage_mb,
      updated_at  = now()
    returning 1
  )
  select count(*) into v_rows from merged;

  return v_rows;
end $$;

comment on function public.sync_tenant_usage(date) is
  'Rolls message_log into tenant_usage for a month. Assigns rather than '
  'increments, so running it nightly converges instead of compounding.';

-- -----------------------------------------------------------------------------
-- 6. The invoice remembers which usage window it charged for.
-- -----------------------------------------------------------------------------
-- Subscription is billed in advance and usage in arrears, so one invoice covers
-- two different windows (§7). Without these columns the second one is
-- unknowable after the fact, and "why does November's invoice have 1,132 SMS on
-- it" has no answer.
alter table public.billing_invoices
  add column if not exists usage_period_start date,
  add column if not exists usage_period_end   date;

comment on column public.billing_invoices.usage_period_start is
  'The CLOSED period whose usage this invoice charges for — one cycle behind '
  'period_start. Null when there was no prior period, or usage is not metered.';

-- 0588's immutability trigger lists the columns an issued invoice may still
-- change. The two added above are stamped at generation and must never move
-- afterwards, which is the default for any column that trigger does not
-- whitelist — so nothing more is needed here. Stated so the next reader of
-- that trigger does not go looking.

-- -----------------------------------------------------------------------------
-- 7. The generator — one line per service.
-- -----------------------------------------------------------------------------
-- Replaces 0588's single-line version. What it does differently:
--
--   * Line 1 is still the subscription: billable roll × rate per student, for
--     the period STARTING now, in advance. Unchanged arithmetic, unchanged
--     stamping of `student_count` / `billable_students` / `counted_on`.
--
--   * Then one line per usage service on the order, for the period that just
--     ENDED, in arrears. This is not a style choice: on 1 November nobody can
--     know how many messages November will hold, so billing November's SMS on
--     November's invoice bills zero, every time, for ever. The first invoice of
--     an order therefore carries no usage lines, correctly — there is no closed
--     period behind it.
--
--   * Then one line per fixed service, on the FIRST invoice of the order only.
--
--   * Each line carries its own GST rate, its own HSN/SAC and its own
--     components, from `billing_gst_split`. The invoice totals are the sums of
--     the lines, so a two-rate invoice adds up.
--
--   * A usage line is written only when the quantity above the free allowance
--     is positive. A zero line on a tax invoice invites the question "why am I
--     being shown this" and answers it with nothing.
--
-- Still idempotent: one invoice per (order, period_start) that is not void or
-- rejected, so re-running on the same day creates nothing. Unchanged from 0588.
create or replace function public.generate_po_invoices(
  p_as_of date default current_date,
  p_school uuid default null,
  p_purchase_order uuid default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_set      public.billing_settings;
  v_po       record;
  v_acct     public.billing_accounts;
  v_svc      record;
  v_step     int;
  v_pstart   date;
  v_pend     date;
  v_ustart   date;
  v_uend     date;
  v_first    boolean;
  v_active   int;
  v_billable int;
  v_amount   numeric(14,2);
  v_split    jsonb;
  v_sub      numeric(14,2);
  v_tax      numeric(14,2);
  v_intra    boolean;
  v_taxkind  text;
  v_inv_id   uuid;
  v_line     int;
  v_qty      numeric(14,3);
  v_free     numeric(14,3);
  v_created  int := 0;
  v_guard    int;
  v_label    text;
  v_detail   text;
begin
  select * into v_set from public.billing_settings where id;

  for v_po in
    select po.*, s.name as school_name, s.email as school_email,
           pl.name as plan_name,
           app.legal_name, app.gstin, app.state_code as app_state_code,
           app.billing_email, app.address_line1, app.address_line2,
           app.city, app.postal_code
      from public.platform_purchase_orders po
      join public.schools s on s.id = po.school_id
      left join public.subscription_plans pl on pl.id = po.plan_id
      left join public.school_applications app on app.id = po.application_id
     where po.status = 'approved'
       and po.school_id is not null
       and (p_school is null or po.school_id = p_school)
       and (p_purchase_order is null or po.id = p_purchase_order)
       /*
         0588 required `rate_per_student > 0` here. That was right when the
         per-student line was the only thing an invoice could hold; it is wrong
         now, because an order may legitimately be priced at zero per student
         and sell nothing but messages — a pilot, or a school on a grant. Such
         an order would have been silently skipped for ever. The guard that
         matters is further down: an invoice is written only if it has at least
         one line worth more than nothing.
       */
  loop
    v_step := case v_po.billing_cycle
                when 'monthly' then 1 when 'half_yearly' then 6 else 12 end;

    -- The payer identity. Provisioned from the APPLICATION rather than from the
    -- school row: the legal name on an invoice is the trust that signed, which
    -- is routinely not the name on the school gate.
    select * into v_acct from public.billing_accounts where school_id = v_po.school_id;
    if not found then
      insert into public.billing_accounts (
          school_id, legal_name, gstin, state_code, billing_email,
          address_line1, address_line2, city, postal_code,
          currency, payment_terms_days)
        values (
          v_po.school_id,
          coalesce(nullif(v_po.legal_name, ''), v_po.school_name),
          nullif(v_po.gstin, ''), nullif(v_po.app_state_code, ''),
          coalesce(nullif(v_po.billing_email, ''), v_po.school_email),
          v_po.address_line1, v_po.address_line2, v_po.city, v_po.postal_code,
          v_po.currency, v_po.payment_terms_days)
        returning * into v_acct;
    end if;

    -- Where the supply lands, decided once per order rather than per line: the
    -- place of supply is a property of the two parties, not of the service.
    v_intra := v_set.gst_enabled
               and not v_acct.is_tax_exempt
               and v_acct.state_code is not null
               and v_set.home_state_code is not null
               and v_acct.state_code = v_set.home_state_code;

    v_taxkind := case
                   when not v_set.gst_enabled or v_acct.is_tax_exempt then 'none'
                   when v_intra then 'gst_intra'
                   else 'gst_inter'
                 end;

    v_guard  := 0;
    v_pstart := v_po.first_invoice_on;

    while v_pstart is not null and v_pstart <= p_as_of and v_guard < 240 loop
      v_guard := v_guard + 1;
      v_pend  := (v_pstart + (v_step || ' months')::interval - interval '1 day')::date;
      v_first := v_pstart = v_po.first_invoice_on;

      -- The term ends the billing, not the calendar.
      exit when v_po.contract_end is not null and v_pstart > v_po.contract_end;
      if v_po.contract_end is not null and v_pend > v_po.contract_end then
        v_pend := v_po.contract_end;
      end if;

      if not exists (
        select 1 from public.billing_invoices
         where purchase_order_id = v_po.id
           and period_start = v_pstart
           and status not in ('void','rejected')
      ) then
        /*
          The usage window: the cycle immediately before this one, clipped to
          the contract so messages sent before the school was a customer are
          not charged for. Null on the first invoice, which has nothing behind
          it.
        */
        if v_set.meter_usage and not v_first then
          v_ustart := (v_pstart - (v_step || ' months')::interval)::date;
          v_uend   := v_pstart - 1;
          if v_po.contract_start is not null and v_ustart < v_po.contract_start then
            v_ustart := v_po.contract_start;
          end if;
          if v_ustart > v_uend then
            v_ustart := null; v_uend := null;
          end if;
        else
          v_ustart := null; v_uend := null;
        end if;

        select count(*) into v_active
          from public.students
         where school_id = v_po.school_id and status = 'active';

        v_billable := greatest(coalesce(v_active, 0), coalesce(v_po.minimum_students, 0));
        v_amount   := round(v_billable * v_po.rate_per_student, 2);

        /*
          The invoice is written first, at zero, and its lines then add
          themselves up into it.

          0588 computed the single line's money BEFORE the insert and wrote the
          totals in one statement. That cannot work once the number of lines is
          not known until the services have been walked — and the alternative,
          walking them twice to total first and insert second, is how the
          totals and the lines come to disagree. So: insert at zero, append
          lines, then one update with the sums. A row that ends up with no
          lines at all is deleted again below, so nothing empty survives.
        */
        insert into public.billing_invoices (
          billing_account_id, school_id, purchase_order_id, kind, status,
          currency, cycle, subtotal, tax_total, total,
          place_of_supply, tax_kind, period_start, period_end,
          usage_period_start, usage_period_end,
          student_count, billable_students, rate_per_student, counted_on,
          submitted_at)
        values (
          v_acct.id, v_po.school_id, v_po.id, 'subscription', 'pending_approval',
          v_po.currency, v_po.billing_cycle, 0, 0, 0,
          v_acct.state_code, v_taxkind, v_pstart, v_pend,
          v_ustart, v_uend,
          v_active, v_billable, v_po.rate_per_student, p_as_of,
          now())
        returning id into v_inv_id;

        v_line := 0;
        v_sub  := 0;
        v_tax  := 0;

        -- ── The subscription line ────────────────────────────────────────
        if v_amount > 0 then
          v_split := public.billing_gst_split(
                       v_amount,
                       coalesce((select t.gst_rate from public.platform_po_service_terms(v_po.id) t
                                  where t.code = 'subscription'),
                                (select sr.gst_rate from public.platform_service_rates sr
                                  where sr.code = 'subscription'),
                                v_set.gst_rate),
                       v_intra);
          if v_taxkind = 'none' then
            v_split := jsonb_build_object('tax', 0, 'kind', 'none', 'components', '[]'::jsonb);
          end if;

          v_line  := v_line + 1;
          v_label := coalesce(nullif(v_po.plan_name, ''), 'School ERP subscription')
                     || ' — ' || replace(v_po.billing_cycle, '_', '-');

          insert into public.billing_invoice_lines (
            invoice_id, line_no, description, detail, hsn_sac,
            quantity, unit_price, amount, tax_components, tax_amount)
          values (
            v_inv_id, v_line, v_label,
            v_billable || ' students × ' || to_char(v_po.rate_per_student, 'FM999999990.00')
              || case when v_billable > coalesce(v_active, 0)
                      then ' (minimum; ' || coalesce(v_active, 0) || ' active)'
                      else ' (active roll on ' || to_char(p_as_of, 'DD Mon YYYY') || ')' end
              || ' · ' || to_char(v_pstart, 'DD Mon YYYY') || ' – ' || to_char(v_pend, 'DD Mon YYYY'),
            coalesce((select t.hsn_sac from public.platform_po_service_terms(v_po.id) t
                       where t.code = 'subscription'),
                     v_set.hsn_sac),
            v_billable, v_po.rate_per_student, v_amount,
            v_split -> 'components', (v_split ->> 'tax')::numeric);

          v_sub := v_sub + v_amount;
          v_tax := v_tax + (v_split ->> 'tax')::numeric;
        end if;

        -- ── The service lines ────────────────────────────────────────────
        for v_svc in select * from public.platform_po_service_terms(v_po.id)
                      where code <> 'subscription'
        loop
          v_qty := 0;

          if v_svc.kind = 'usage' then
            if v_ustart is null then
              continue;   -- nothing closed behind this invoice yet
            end if;
            select coalesce(u.quantity, 0) into v_qty
              from public.platform_service_usage(v_po.school_id, v_ustart, v_uend) u
             where u.metric = v_svc.usage_metric;
            v_qty := coalesce(v_qty, 0);

            v_free := least(coalesce(v_svc.included_free, 0)::numeric, v_qty);
            v_qty  := v_qty - v_free;

          elsif v_svc.kind = 'fixed' then
            -- Once per order, on its first invoice.
            if not v_first then
              continue;
            end if;
            v_qty  := 1;
            v_free := 0;
          else
            continue;
          end if;

          v_amount := round(v_qty * v_svc.rate, 2);
          if v_amount <= 0 then
            continue;
          end if;

          v_split := public.billing_gst_split(v_amount, v_svc.gst_rate, v_intra);
          if v_taxkind = 'none' then
            v_split := jsonb_build_object('tax', 0, 'kind', 'none', 'components', '[]'::jsonb);
          end if;

          if v_svc.kind = 'usage' then
            /*
              `FM999999990.999` leaves a TRAILING DOT on a whole number — 2.000
              renders as "2." — so the line read "2. messages × 0.0500" on a
              printed invoice. Trimmed here rather than in the document,
              because the detail string is stored on the line and is what every
              reader of that row gets.
            */
            v_detail := trim(trailing '.' from trim(to_char(v_qty, 'FM999999990.999')))
                        || ' ' || v_svc.unit_label
                        || case when v_qty <> 1 then 's' else '' end
                        || ' × ' || to_char(v_svc.rate, 'FM999999990.0000')
                        || case when v_free > 0
                                then ' (' || trim(to_char(v_free, 'FM999999990')) || ' included free)'
                                else '' end
                        || ' · ' || to_char(v_ustart, 'DD Mon YYYY')
                        || ' – ' || to_char(v_uend, 'DD Mon YYYY');
          else
            v_detail := 'One-off charge on the first invoice of ' || coalesce(v_po.po_number, 'this order');
          end if;

          v_line := v_line + 1;
          insert into public.billing_invoice_lines (
            invoice_id, line_no, description, detail, hsn_sac,
            quantity, unit_price, amount, tax_components, tax_amount)
          values (
            v_inv_id, v_line, v_svc.name, v_detail, v_svc.hsn_sac,
            v_qty, v_svc.rate, v_amount,
            v_split -> 'components', (v_split ->> 'tax')::numeric);

          v_sub := v_sub + v_amount;
          v_tax := v_tax + (v_split ->> 'tax')::numeric;
        end loop;

        if v_line = 0 then
          -- Nothing to bill for this period. Delete rather than leave a zero
          -- invoice in the approval queue for somebody to puzzle over.
          delete from public.billing_invoices where id = v_inv_id;
        else
          update public.billing_invoices
             set subtotal  = v_sub,
                 tax_total = v_tax,
                 total     = v_sub + v_tax
           where id = v_inv_id;
          v_created := v_created + 1;
        end if;
      end if;

      v_pstart := (v_po.first_invoice_on + ((v_guard * v_step) || ' months')::interval)::date;
    end loop;
  end loop;

  return v_created;
end $$;

-- -----------------------------------------------------------------------------
-- 8. Copying the catalogue onto a new order.
-- -----------------------------------------------------------------------------
-- Called when an order is created, so the services marked `bill_by_default`
-- arrive priced without an operator retyping a rate card. A draft order's
-- services can then be edited; an approved one's cannot (§3).
create or replace function public.platform_po_seed_services(p_purchase_order uuid)
returns integer language plpgsql security definer set search_path = public as $$
declare v_rows integer := 0;
begin
  if not exists (select 1 from public.platform_purchase_orders
                  where id = p_purchase_order and status in ('draft','submitted','approved')) then
    return 0;
  end if;

  with seeded as (
    insert into public.platform_purchase_order_services
      (purchase_order_id, service_code, rate, included_free, gst_rate, hsn_sac)
    select p_purchase_order, sr.code, sr.default_rate, sr.included_free,
           sr.gst_rate, sr.hsn_sac
      from public.platform_service_rates sr
     where sr.is_active
       and sr.bill_by_default
       -- The subscription's price is the order's own `rate_per_student`; its
       -- row here exists only to carry the GST rate and SAC for that line.
    on conflict (purchase_order_id, service_code) do nothing
    returning 1
  )
  select count(*) into v_rows from seeded;

  return v_rows;
end $$;

-- -----------------------------------------------------------------------------
-- 8b. Orders that predate the catalogue.
-- -----------------------------------------------------------------------------
-- Every order approved before this migration has no service rows at all, which
-- would leave its subscription line falling back to the platform default rate
-- and SAC for ever rather than reading the catalogue.
--
-- Only the `subscription` row is backfilled, and that row carries NO price —
-- the per-student price is the order's own `rate_per_student`. So this changes
-- not one paisa of what any school is billed; it only gives the existing line
-- the GST rate and SAC code it should have had.
--
-- Usage services are deliberately NOT backfilled. Charging a live school for
-- messages it has already sent, because a migration decided it had bought SMS,
-- is not a thing a migration may do. Those are added per order, by a person,
-- on the order screen — where the addendum is stamped and auditable.
do $$
declare v_added int;
begin
  insert into public.platform_purchase_order_services
    (purchase_order_id, service_code, rate, included_free, gst_rate, hsn_sac, notes)
  select po.id, 'subscription', 0, 0, sr.gst_rate, sr.hsn_sac,
         'Backfilled by 0620 — carries the tax rate and SAC for the per-student line only.'
    from public.platform_purchase_orders po
    cross join public.platform_service_rates sr
   where sr.code = 'subscription'
     and po.status in ('draft','submitted','approved')
  on conflict (purchase_order_id, service_code) do nothing;

  get diagnostics v_added = row_count;

  -- The freeze trigger stamps anything inserted onto an approved order as an
  -- addendum, which is right for an operator adding SMS and wrong for this
  -- row: it is the original terms, arriving late only because the catalogue
  -- did not exist when the order was signed. Said plainly rather than left for
  -- somebody to misread on the order screen.
  update public.platform_purchase_order_services
     set is_addendum = false
   where service_code = 'subscription'
     and notes like 'Backfilled by 0620%';

  raise notice '0620: subscription terms backfilled onto % order(s); % approved order(s) still sell no metered service',
    v_added,
    (select count(*) from public.platform_purchase_orders po
      where po.status = 'approved'
        and not exists (
          select 1 from public.platform_purchase_order_services pos
            join public.platform_service_rates sr on sr.code = pos.service_code
           where pos.purchase_order_id = po.id and sr.kind = 'usage'));
end $$;

-- -----------------------------------------------------------------------------
-- 9. RLS.
-- -----------------------------------------------------------------------------
-- The catalogue is the platform's own rate card and a school has no business
-- reading what every other school is charged. Its own order's services it may
-- read, mirroring `platform_po_read_own` in 0588.
do $$
declare t text;
begin
  foreach t in array array[
    'platform_service_rates','platform_purchase_order_services'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_super', t);
    execute format(
      'create policy %I on public.%I for all to authenticated using ((select public.is_super_admin())) with check ((select public.is_super_admin()))',
      t || '_super', t);
  end loop;
end $$;

drop policy if exists platform_po_services_read_own on public.platform_purchase_order_services;
create policy platform_po_services_read_own on public.platform_purchase_order_services
  for select to authenticated
  using (
    (select public.is_super_admin())
    or exists (
      select 1 from public.platform_purchase_orders po
       where po.id = purchase_order_id
         and po.school_id = (select public.current_school_id())));

-- -----------------------------------------------------------------------------
-- 10. Grants.
-- -----------------------------------------------------------------------------
-- `service_role` only, for the same reason 0588 §9 gives at length: a
-- SECURITY DEFINER function runs as its owner, so RLS does not apply inside it
-- and whoever may call it may call it with any arguments.
-- `generate_po_invoices` would otherwise let any signed-in teacher bill
-- anybody, and `sync_tenant_usage` would let them rewrite every school's
-- metering.
--
-- `platform_service_usage` is in this list as well, but as a second lock
-- rather than the only one: it is invoker-rights (§5), so RLS already scopes
-- it to the caller. Narrow grants on top mean a stray `grant` in a later
-- migration cannot turn it into a cross-tenant read on its own.
revoke all on function public.generate_po_invoices(date, uuid, uuid) from public, authenticated;
revoke all on function public.platform_service_usage(uuid, date, date) from public, authenticated;
revoke all on function public.sync_tenant_usage(date) from public, authenticated;
revoke all on function public.platform_po_seed_services(uuid) from public, authenticated;

grant execute on function public.generate_po_invoices(date, uuid, uuid) to service_role;
grant execute on function public.platform_service_usage(uuid, date, date) to service_role;
grant execute on function public.sync_tenant_usage(date) to service_role;
grant execute on function public.platform_po_seed_services(uuid) to service_role;

-- These two are not definers and read nothing privileged: the split is pure
-- arithmetic, and the terms resolver is `stable` and invoker-rights, so RLS on
-- the underlying tables still applies to whoever calls it.
grant execute on function public.billing_gst_split(numeric, numeric, boolean) to authenticated, service_role;
grant execute on function public.platform_po_service_terms(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. Self-verification.
-- -----------------------------------------------------------------------------
-- Proves the two claims a reader would most want checked: that the GST split
-- halves without losing a paisa, and that the catalogue can hold two rates.
do $$
declare
  v jsonb;
begin
  -- An odd tax: ₹100.05 at 18% is ₹18.01, which must halve to 9.01 + 9.00.
  v := public.billing_gst_split(100.05, 18, true);
  if (v ->> 'tax')::numeric <> 18.01 then
    raise exception '0620: intra-state tax on 100.05 @ 18%% came to %, expected 18.01', v ->> 'tax';
  end if;
  if (v -> 'components' -> 0 ->> 'amount')::numeric
     + (v -> 'components' -> 1 ->> 'amount')::numeric <> 18.01 then
    raise exception '0620: CGST + SGST did not sum to the tax: %', v -> 'components';
  end if;

  v := public.billing_gst_split(100.05, 18, false);
  if (v ->> 'kind') <> 'gst_inter' or jsonb_array_length(v -> 'components') <> 1 then
    raise exception '0620: inter-state split should be one IGST component, got %', v;
  end if;

  v := public.billing_gst_split(100, 0, true);
  if (v ->> 'tax')::numeric <> 0 or (v ->> 'kind') <> 'none' then
    raise exception '0620: a zero rate should produce no tax, got %', v;
  end if;

  if (select count(*) from public.platform_service_rates where is_active) < 8 then
    raise exception '0620: the service catalogue did not seed';
  end if;

  if not exists (select 1 from public.platform_service_rates
                  where code = 'sms' and usage_metric = 'sms' and kind = 'usage') then
    raise exception '0620: the SMS service is not metered';
  end if;

  raise notice '0620: GST splits cleanly, and the rate card holds % services',
    (select count(*) from public.platform_service_rates where is_active);
end $$;
