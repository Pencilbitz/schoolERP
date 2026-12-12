# M3 — Subscription & Plan Management

## M3.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Plans are data. A new tier ships without a deploy, and an existing tier's terms never change under a customer who already bought them. |
| BR-2 | A plan is a bundle of **entitlements**: feature keys + numeric quotas + price per cycle per currency. |
| BR-3 | Every quota in the plan is machine-enforced (§M2/foundation `assert_quota`), not advisory. |
| BR-4 | Upgrade is instant with a prorated charge; downgrade takes effect at renewal and is blocked if current usage exceeds the target. |
| BR-5 | Trials, coupons, promo codes and negotiated enterprise pricing are all first-class — sales must not need engineering. |
| BR-6 | Every subscription change is an immutable event, so MRR movement (new/expansion/contraction/churn) is derivable, not estimated. |
| BR-7 | Grandfathering: a price change never silently repricies existing customers. |
| BR-8 | Add-ons (extra storage, extra SMS, AI credits, extra branches) attach to a subscription without inventing a new plan. |

## M3.2 Functional requirements

**Plans** — create/edit/archive; monthly, yearly, trial and enterprise (custom) types; per-currency
price books; feature matrix; quota set; visibility (public / private / legacy); sort order;
versioning with grandfathering; clone a plan; compare plans side by side.
**Subscriptions** — assign, upgrade, downgrade, change cycle, extend trial, pause, cancel (at
period end or immediately), reactivate, apply coupon, add add-ons, override a single quota, set a
custom price with a reason.
**Coupons** — percentage or fixed, first-period or recurring for N periods, per-plan or global,
redemption caps, expiry, per-tenant single use, auto-apply rules.
**Lifecycle** — renewal (auto or manual), dunning handoff to §M4, proration engine, scheduled
changes ("downgrade at renewal").

## M3.3 User stories

| As a | I want | So that |
|---|---|---|
| Founder | to launch a new "Growth" tier with its own quotas and price | I can test packaging without an engineering ticket |
| Sales | to give a 3-month 20% coupon on the Pro plan | I can close a deal on the call |
| Sales | to build an enterprise plan with a negotiated price and custom limits | large trusts get bespoke terms cleanly |
| Billing | upgrades to prorate correctly to the paisa | invoices are never disputed |
| Billing | downgrades to be blocked when usage exceeds the target plan | we never orphan data below a quota |
| Owner | MRR movement split into new / expansion / contraction / churn | I understand *why* revenue moved |
| Customer (indirect) | my price to be locked when I signed | a public price rise does not surprise me |

## M3.4 UI wireframe description

**Plans list** — card grid (not a table; plans are compared, not scanned):

```
┌ Trial ──────┐┌ Starter ────┐┌ Pro ★ popular ┐┌ Enterprise ──┐  [+ New plan]
│ ₹0 / 14 days││ ₹4,999/yr   ││ ₹24,800/yr    ││ Custom        │
│ 100 students││ 500 students││ 2,000 students││ Unlimited     │
│ 1 GB · 0 SMS││ 5 GB        ││ 50 GB         ││ Negotiated    │
│ 8 modules   ││ 12 modules  ││ 18 modules    ││ All + beta    │
│ 62 tenants  ││ 310 tenants ││ 780 tenants   ││ 42 tenants    │
│ MRR ₹0      ││ MRR ₹4.2L   ││ MRR ₹28.1L    ││ MRR ₹6.1L     │
│ [Edit][⋯]   ││ [Edit][⋯]   ││ [Edit][⋯]     ││ [Edit][⋯]     │
└─────────────┘└─────────────┘└───────────────┘└──────────────┘
[Compare plans]  [Price book ▾ INR]  [Show archived]
```

**Plan editor** — tabs: *Identity* (name, code, description, badge, visibility, sort) ·
*Pricing* (per currency × cycle, setup fee, trial days, grandfather toggle) · *Quotas* (students,
staff, parents, admins, branches, storage GB, SMS, email, push, API calls/month, AI credits, seats)
· *Features* (the full module matrix with tri-state: off / on / beta) · *Add-ons* (which are
purchasable) · *Tenants* (who is on it, with a migration tool) · *Audit*.

**Subscription drawer** (opened from a tenant) — current plan card, usage-vs-quota bars, a
**change plan** flow showing the proration preview *before* commit:

```
Change plan: Starter → Pro (yearly)
  Unused Starter credit    − ₹2,140
  Pro remainder (218 days) + ₹14,812
  Coupon LAUNCH20 (20%)    − ₹2,962
  ─────────────────────────────────
  Charge today               ₹9,710  (incl. GST ₹1,482)
  Next renewal 12 Sep 2027   ₹24,800
  Quota changes: students 500→2,000 · storage 5→50 GB · +6 modules
[Cancel]  [Preview invoice]  [Confirm change]
```

## M3.5 Navigation flow

```
/plans ──┬─ card → /plans/[planId]  (tabs)
         ├─ [+ New] → /plans/new (or clone-from picker)
         └─ Compare → /plans/compare?ids=…

/subscriptions ──┬─ list of all tenant subscriptions (filter: status, plan, renewal window)
                 └─ row → /tenants/[id]/subscription

/tenants/[id]/subscription
   ├─ Change plan → proration preview → confirm → invoice (§M4) → subscription_events row
   ├─ Apply coupon → validation → preview → confirm
   ├─ Add add-on → quantity → proration → confirm
   ├─ Extend trial → new date → confirm
   ├─ Override quota → value + reason + expiry → confirm
   └─ Cancel → at period end | immediately (+ refund decision → §M4)
```

## M3.6 Database tables

Existing ✅: `public.subscription_plans` (name, code, price_monthly, price_yearly, max_students,
max_staff, storage_quota_mb, sms_quota, email_quota, modules jsonb, is_active, sort_order) and
`public.school_subscriptions` (plan_id, status, billing_cycle, started_on, trial_ends_on,
renews_on, cancelled_on, amount, notes). Both are kept and extended rather than replaced.

```sql
-- Plan extensions.
alter table public.subscription_plans add column if not exists kind text not null default 'standard'
  check (kind in ('trial','standard','enterprise','legacy','internal'));
alter table public.subscription_plans add column if not exists visibility text not null default 'public'
  check (visibility in ('public','private','legacy'));
alter table public.subscription_plans add column if not exists version integer not null default 1;
alter table public.subscription_plans add column if not exists supersedes_id uuid
  references public.subscription_plans(id) on delete set null;
alter table public.subscription_plans add column if not exists trial_days integer not null default 0;
alter table public.subscription_plans add column if not exists setup_fee numeric(14,2) not null default 0;
alter table public.subscription_plans add column if not exists badge text;      -- 'Most popular'
alter table public.subscription_plans add column if not exists is_grandfathered boolean not null default true;
alter table public.subscription_plans add column if not exists max_parents integer;
alter table public.subscription_plans add column if not exists max_admins integer;
alter table public.subscription_plans add column if not exists max_branches integer;
alter table public.subscription_plans add column if not exists push_quota integer not null default 0;
alter table public.subscription_plans add column if not exists api_quota integer not null default 0;
alter table public.subscription_plans add column if not exists ai_credits integer not null default 0;
alter table public.subscription_plans add column if not exists seat_count integer;

-- Multi-currency price book (supersedes price_monthly/price_yearly for new plans;
-- the legacy columns remain as the INR fallback so existing rows keep working).
create table if not exists platform.plan_prices (
  id          uuid primary key default gen_random_uuid(),
  plan_id     uuid not null references public.subscription_plans(id) on delete cascade,
  currency    char(3) not null,
  cycle       text not null check (cycle in ('monthly','quarterly','yearly','biennial')),
  amount      numeric(14,2) not null check (amount >= 0),
  is_active   boolean not null default true,
  effective_from date not null default current_date,
  created_at  timestamptz not null default now(),
  unique (plan_id, currency, cycle, effective_from)
);
create index if not exists idx_plan_prices_lookup
  on platform.plan_prices(plan_id, currency, cycle) where is_active;

-- Feature entitlements per plan (replaces the coarse `modules` jsonb ✅, which is kept in sync).
create table if not exists platform.plan_features (
  id         uuid primary key default gen_random_uuid(),
  plan_id    uuid not null references public.subscription_plans(id) on delete cascade,
  feature_key text not null,                 -- matches platform.feature_flags.key (§M7)
  state      text not null default 'on' check (state in ('on','off','beta','addon')),
  limit_value numeric(14,2),                 -- optional per-feature numeric cap
  created_at timestamptz not null default now(),
  unique (plan_id, feature_key)
);

-- Purchasable add-ons.
create table if not exists platform.addons (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique,          -- 'storage_10gb' | 'sms_10k' | 'ai_credits_1k'
  name        text not null,
  description text,
  meter       text not null,                 -- which quota it increases
  quantity    numeric(14,2) not null,        -- units added per purchase
  is_recurring boolean not null default true,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);
create table if not exists platform.addon_prices (
  id       uuid primary key default gen_random_uuid(),
  addon_id uuid not null references platform.addons(id) on delete cascade,
  currency char(3) not null, cycle text not null,
  amount   numeric(14,2) not null check (amount >= 0),
  unique (addon_id, currency, cycle)
);
create table if not exists platform.subscription_addons (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  addon_id   uuid not null references platform.addons(id) on delete restrict,
  quantity   integer not null default 1 check (quantity > 0),
  starts_on  date not null default current_date,
  ends_on    date,
  created_at timestamptz not null default now()
);
create index if not exists idx_subscription_addons_school
  on platform.subscription_addons(school_id) where ends_on is null;

-- Subscription extensions.
alter table public.school_subscriptions add column if not exists currency char(3) not null default 'INR';
alter table public.school_subscriptions add column if not exists auto_renew boolean not null default true;
alter table public.school_subscriptions add column if not exists custom_price numeric(14,2);
alter table public.school_subscriptions add column if not exists custom_price_reason text;
alter table public.school_subscriptions add column if not exists locked_plan_version integer;
alter table public.school_subscriptions add column if not exists coupon_id uuid;
alter table public.school_subscriptions add column if not exists scheduled_plan_id uuid
  references public.subscription_plans(id) on delete set null;
alter table public.school_subscriptions add column if not exists scheduled_change_at timestamptz;
alter table public.school_subscriptions add column if not exists paused_until date;
alter table public.school_subscriptions add column if not exists seats_purchased integer;
alter table public.school_subscriptions add column if not exists mrr numeric(14,2) not null default 0;
create index if not exists idx_school_subscriptions_renews
  on public.school_subscriptions(renews_on) where status in ('active','trial','past_due');
create index if not exists idx_school_subscriptions_plan
  on public.school_subscriptions(plan_id);

-- Per-tenant quota overrides (a negotiated exception without a bespoke plan).
create table if not exists platform.quota_overrides (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  meter      text not null,               -- 'students'|'storage_mb'|'sms'|…
  value      numeric(14,2) not null,
  reason     text not null,
  expires_at timestamptz,
  created_by uuid references platform.operators(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (school_id, meter)
);

-- Coupons / promo codes.
create table if not exists platform.coupons (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  name          text not null,
  kind          text not null check (kind in ('percent','fixed','free_months','free_trial_extension')),
  value         numeric(14,2) not null check (value >= 0),
  currency      char(3),                       -- required for 'fixed'
  applies_to    text not null default 'any' check (applies_to in ('any','plan','cycle','first_period')),
  plan_ids      uuid[] not null default '{}',
  duration_periods integer not null default 1, -- how many billing periods it applies
  max_redemptions integer,
  redeemed_count  integer not null default 0,
  once_per_tenant boolean not null default true,
  starts_at     timestamptz not null default now(),
  expires_at    timestamptz,
  is_active     boolean not null default true,
  created_by    uuid references platform.operators(id) on delete set null,
  created_at    timestamptz not null default now()
);
create table if not exists platform.coupon_redemptions (
  id         uuid primary key default gen_random_uuid(),
  coupon_id  uuid not null references platform.coupons(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  invoice_id uuid,
  amount_off numeric(14,2) not null,
  currency   char(3) not null,
  redeemed_at timestamptz not null default now(),
  unique (coupon_id, school_id, invoice_id)
);

-- The event ledger that makes MRR derivable rather than guessed.
create table if not exists platform.subscription_events (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  kind          text not null check (kind in
                  ('created','trial_started','trial_extended','trial_converted','trial_expired',
                   'upgraded','downgraded','cycle_changed','renewed','paused','resumed',
                   'cancelled','reactivated','addon_added','addon_removed','price_overridden',
                   'coupon_applied','quota_overridden')),
  from_plan_id  uuid references public.subscription_plans(id) on delete set null,
  to_plan_id    uuid references public.subscription_plans(id) on delete set null,
  mrr_before    numeric(14,2) not null default 0,
  mrr_after     numeric(14,2) not null default 0,
  mrr_delta     numeric(14,2) generated always as (mrr_after - mrr_before) stored,
  currency      char(3) not null default 'INR',
  effective_at  timestamptz not null default now(),
  reason        text,
  operator_id   uuid references platform.operators(id) on delete set null,
  is_automatic  boolean not null default false,
  meta          jsonb not null default '{}'::jsonb,
  created_at    timestamptz not null default now()
);
create index if not exists idx_subscription_events_school
  on platform.subscription_events(school_id, effective_at desc);
create index if not exists idx_subscription_events_kind
  on platform.subscription_events(kind, effective_at desc);
```

`mrr_delta` as a generated column is the small decision that makes the MRR waterfall a
`sum(mrr_delta) group by kind` instead of an application-side reconstruction.

## M3.7 Relationships

```
subscription_plans 1──N platform.plan_prices          cascade
subscription_plans 1──N platform.plan_features        cascade
subscription_plans 1──N public.school_subscriptions   set null (never orphan a tenant)
subscription_plans 1──N subscription_plans            supersedes_id (version chain)
public.schools 1──1 public.school_subscriptions ✅    cascade
public.schools 1──N platform.subscription_addons      cascade
public.schools 1──N platform.quota_overrides          cascade
public.schools 1──N platform.subscription_events      cascade
platform.coupons 1──N platform.coupon_redemptions     cascade
platform.addons 1──N platform.addon_prices            cascade
subscription_events N──1 platform.invoices (§M4)      via meta.invoice_id
```

**Deletion rule:** a plan with active subscribers cannot be deleted — only archived
(`is_active=false`, `visibility='legacy'`). The FK is `on delete set null` as a last resort, but
the application blocks it first with a count and a migration offer.

## M3.8 Indexes

Inline above. Additionally: `platform.coupons (lower(code)) unique` for case-insensitive
redemption; `platform.subscription_events (effective_at desc)` for the global MRR waterfall;
`public.school_subscriptions (status, renews_on)` for the renewal queue; a partial index
`platform.quota_overrides (school_id) where expires_at is null or expires_at > now()` so quota
resolution is one index hit on the hot path.

## M3.9 API design

```ts
// Plans
listPlans(filter): Promise<PlanRow[]>
getPlan(id): Promise<PlanDetail>
createPlan(input) / updatePlan(id, patch) / archivePlan(id): ActionResult<…>
clonePlan(id, input): ActionResult<{ id }>
setPlanFeatures(id, features: PlanFeatureInput[]): ActionResult<void>
setPlanPrices(id, prices: PriceInput[]): ActionResult<void>
migrateTenants(fromPlanId, toPlanId, opts: { effective: 'now'|'renewal'; dryRun }): ActionResult<{ jobId }>

// Subscriptions
getSubscription(schoolId): Promise<SubscriptionDetail>
previewPlanChange(schoolId, toPlanId, cycle, couponCode?): Promise<ProrationPreview>
changePlan(schoolId, input): ActionResult<{ invoiceId?: string }>
scheduleePlanChange(schoolId, toPlanId, at): ActionResult<void>
changeCycle(schoolId, cycle): ActionResult<{ invoiceId?: string }>
extendTrial(schoolId, days, reason): ActionResult<void>
pauseSubscription(schoolId, until, reason) / resumeSubscription(schoolId)
cancelSubscription(schoolId, { when: 'period_end'|'immediate'; reason; refund? })
reactivateSubscription(schoolId)
setCustomPrice(schoolId, amount, reason): ActionResult<void>
setAutoRenew(schoolId, enabled): ActionResult<void>
addAddon(schoolId, addonCode, quantity) / removeAddon(id)
setQuotaOverride(schoolId, meter, value, reason, expiresAt)

// Coupons
listCoupons / createCoupon / updateCoupon / deactivateCoupon
validateCoupon(code, schoolId, planId): Promise<CouponValidation>
applyCoupon(schoolId, code): ActionResult<void>
```

Postgres:

```sql
platform.compute_mrr(p_school_id uuid) returns numeric      -- normalises any cycle to monthly
platform.effective_quota(p_school_id uuid, p_meter text) returns numeric
  -- plan quota + add-ons + override, override wins; null = unlimited
platform.proration(p_school_id uuid, p_to_plan uuid, p_cycle text, p_at timestamptz)
  returns table (line text, amount numeric)
platform.record_subscription_event(...) returns uuid       -- writes the ledger + recomputes mrr
```

`effective_quota()` replaces the current `usage_remaining()` ✅ lookup, which reads plan columns
directly and therefore cannot see add-ons or overrides. It becomes the single quota authority for
the whole platform, called by `assert_quota()` in the tenant app.

## M3.10 Validation rules

| Rule |
|---|
| Plan `code`: `^[a-z0-9_]{3,30}$`, unique, immutable once any tenant subscribes |
| At least one active price per plan per supported currency |
| Yearly price ≤ 12 × monthly (a warning if violated, since it usually signals a typo) |
| Quotas: non-negative integers; `null` means unlimited and is only allowed on enterprise plans |
| A quota cannot be reduced below the highest current usage among subscribers without an explicit "grandfather existing tenants" acknowledgement |
| Trial days 0–90 |
| Coupon: `percent` value 1–100; `fixed` requires a currency; `expires_at > starts_at`; `max_redemptions ≥ redeemed_count` |
| Coupon redemption: within window, under cap, plan matches, not already used by the tenant when `once_per_tenant` |
| Downgrade: refused if any usage meter exceeds the target plan's quota — the error names each offending meter with current vs allowed |
| Custom price: requires a reason ≥ 10 chars and `billing` or `owner` role |
| Cancel immediately: requires a refund decision (issue / withhold), recorded |
| Quota override: reason required, expiry ≤ 24 months |
| Plan archive: blocked while subscribers exist; offers migration |

## M3.11 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View plans | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Create / edit plan | ✓ | ✓ | ✓ | — | — | — | — | — |
| Archive plan | ✓ | ✓ | — | — | — | — | — | — |
| Set prices | ✓ | — | ✓ | — | — | — | — | — |
| View subscription | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ |
| Upgrade | ✓ | ✓ | ✓ | — | — | — | ✓ | — |
| Downgrade | ✓ | ✓ | ✓ | — | — | — | — | — |
| Extend trial | ✓ | ✓ | ✓ | — | ▲ ≤7 days | — | ✓ | — |
| Custom price | ✓ | — | ✓ | — | — | — | ▲ request | — |
| Quota override | ✓ | ✓ | ✓ | — | ▲ ≤30 days | — | — | — |
| Cancel | ✓ | ✓ | ✓ | — | — | — | — | — |
| Create coupon | ✓ | ✓ | ✓ | — | — | — | ▲ ≤20% | — |
| Apply coupon | ✓ | ✓ | ✓ | — | — | — | ✓ | — |
| Migrate tenants between plans | ✓ | ✓ | — | — | — | — | — | — |

## M3.12 Notifications

**Tenant:** trial started · trial ending 7/3/1 days · trial converted · trial expired · plan
changed (with the new entitlements listed) · add-on purchased · coupon applied and its expiry ·
renewal in 30/7/1 days with the amount · auto-renew disabled · subscription cancelled with the
access-until date · quota override granted/expiring.

**Operators:** new subscription (sales + owner) · upgrade (celebration to sales) · downgrade or
cancel with reason (owner + CSM — this is the churn signal) · custom price set (owner, for
approval visibility) · coupon redeemed past 80% of cap (creator) · a plan's subscriber count
crosses a threshold · renewal failure (billing).

## M3.13 Automation rules

| Trigger | Action |
|---|---|
| Trial `trial_ends_on` reached | convert if a payment method exists, else `expired`; event written |
| `renews_on` reached, `auto_renew` | generate the renewal invoice (§M4), extend `renews_on` |
| `renews_on` reached, no auto-renew | notify; status → `past_due` after the grace period |
| Payment succeeds on a `past_due` subscription | status → `active`; tenant unsuspended |
| `scheduled_change_at` reached | apply the scheduled plan change; write the event |
| Add-on `ends_on` reached | remove entitlement; recompute quota |
| Coupon `expires_at` | deactivate; stop applying to future invoices |
| Quota override expiry | revert to plan quota; notify the tenant 7 days ahead |
| Any subscription mutation | `record_subscription_event()` + MRR recompute (trigger, not app code) |
| Nightly | recompute every tenant's MRR and reconcile against the event ledger; alert on drift |

## M3.14 Reports

MRR waterfall (new / expansion / contraction / churn / reactivation) · ARR · plan mix and
migration flows (Sankey) · trial conversion rate by source and plan · average revenue per tenant ·
churn by plan and by reason · coupon effectiveness (redemptions, discount given, retention of
coupon users vs not) · add-on attach rate · quota headroom distribution (who is about to need an
upgrade — the upsell list) · grandfathered-price exposure.

## M3.15 Dashboard widgets

`kpi.mrr` `kpi.arr` `kpi.arpt` `kpi.trial_conversion` `kpi.churn_rate` `kpi.expansion_mrr` ·
`chart.mrr_waterfall` `chart.plan_mix` `chart.subscription_movement` ·
`list.upcoming_renewals` `list.trials_ending` `list.downgrade_risk` (usage ≪ quota) ·
`list.upsell_candidates` (usage > 85% of quota).

## M3.16 Edge cases

| Case | Handling |
|---|---|
| Upgrade mid-cycle | prorated credit for unused time + prorated charge for the new plan; preview shown before commit |
| Downgrade with usage above target | blocked, each offending meter named with current vs allowed and a link to the tenant's usage tab |
| Downgrade allowed but data exceeds the new limit at renewal | tenant enters read-only for the offending module rather than losing data; notified 14 days ahead |
| Plan price changed | existing subscribers keep their price when `is_grandfathered`; a new plan **version** is created rather than editing history |
| Currency change for an existing tenant | not permitted; requires cancel + re-subscribe with a documented migration |
| Coupon stacking | one coupon per subscription; applying a second replaces the first with an explicit confirmation showing both values |
| Coupon on an enterprise custom price | blocked — custom price already reflects the negotiation |
| Trial extended repeatedly | each extension is an event; more than 2 extensions requires owner approval |
| Tenant cancels then returns | `reactivated` event; MRR counted as reactivation, not new |
| Pause | quotas frozen, app read-only, no invoices generated, MRR excluded and reported separately |
| Plan deleted with subscribers | blocked; archive + migrate is the supported path |
| Cycle change monthly → yearly mid-period | proration credits the unused monthly remainder |
| Add-on purchased then plan upgraded to include it | add-on auto-removed with a credit note (§M4) |
| Two operators change the same subscription | optimistic concurrency; the second sees the first's event in the diff |
| Seat-based enterprise plan exceeding seats | soft block with an overage line on the next invoice (configurable per plan) |

## M3.17 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_PLAN_IN_USE` | archive/delete with subscribers | dialog with the count + "migrate them" action |
| `EO_DOWNGRADE_BLOCKED` | usage above target quota | table of offending meters |
| `EO_COUPON_INVALID` / `_EXPIRED` / `_EXHAUSTED` / `_ALREADY_USED` | redemption failure | inline on the coupon field with the specific reason |
| `EO_PRICE_MISSING` | no price for the tenant's currency+cycle | blocks the change, links to the price book |
| `EO_PRORATION_FAILED` | computation error | change aborted, nothing charged, incident logged |
| `EO_CODE_IMMUTABLE` | editing a plan code in use | explains and offers clone |
| `EO_APPROVAL_REQUIRED` | third trial extension, sales custom price | routes to approval |

## M3.18 Acceptance criteria

- [ ] A new plan with prices, quotas and features is created entirely through the UI and is immediately assignable.
- [ ] Proration matches a hand-calculated figure to the paisa for upgrade, downgrade, and cycle change, across month boundaries and leap years.
- [ ] Downgrading a tenant whose usage exceeds the target is refused with every offending meter named.
- [ ] Editing a plan's price does not change any existing subscriber's charge when grandfathering is on.
- [ ] MRR computed from `subscription_events` equals MRR computed from active subscriptions, nightly, to the paisa.
- [ ] The MRR waterfall's components sum exactly to the period's net MRR change.
- [ ] A coupon respects its cap, window, plan restriction and once-per-tenant rule under concurrent redemption (race-tested).
- [ ] `effective_quota()` returns plan + add-ons + override correctly, and the tenant app enforces it.
- [ ] Archiving a plan with 300 subscribers is blocked and the migration tool moves them with a dry run first.

## M3.19 Future enhancements

Usage-based (metered) billing per student per month · self-serve plan changes in the tenant app
with the same proration engine · regional price books with purchasing-power parity · annual
prepay discounts and multi-year contracts · revenue recognition schedules (ASC 606 / Ind AS 115)
· partner/reseller margins · plan recommendation from usage patterns · dunning-aware downgrade
("offer Starter instead of cancelling").

## M3.20 Folder structure

```
src/app/(super)/
├── plans/
│   ├── page.tsx  new/page.tsx  compare/page.tsx
│   └── [planId]/ layout.tsx page.tsx pricing/ quotas/ features/ addons/ tenants/ audit/
├── subscriptions/page.tsx                 cross-tenant subscription list
└── coupons/ page.tsx [couponId]/page.tsx

src/features/platform/subscriptions/
├── schema.ts        plan, price, feature, addon, coupon, change-plan (Zod)
├── types.ts constants.ts permissions.ts
├── queries.ts       listPlans, getPlan, getSubscription, listCoupons
├── actions.ts       plan CRUD, subscription mutations, coupon CRUD
├── proration.ts     the proration engine (pure, unit-tested to the paisa)
├── mrr.ts           normalisation + waterfall aggregation
├── quota.ts         effective quota resolution (plan + addons + overrides)
├── widgets.ts
└── components/
    ├── plan-card.tsx plan-grid.tsx plan-editor-tabs.tsx price-book-table.tsx
    ├── feature-matrix.tsx quota-editor.tsx plan-compare.tsx
    ├── subscription-card.tsx change-plan-dialog.tsx proration-preview.tsx
    ├── coupon-form.tsx coupon-table.tsx addon-picker.tsx quota-override-dialog.tsx
    └── mrr-waterfall.tsx

supabase/migrations/0034_platform_subscriptions.sql
supabase/functions/platform-billing/renewals.ts     (shared with §M4)
```
