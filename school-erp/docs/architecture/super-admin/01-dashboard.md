# M1 — Super Admin Dashboard

## M1.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | A vendor operator opens one screen and knows within five seconds whether the business and the platform are healthy. |
| BR-2 | Every number is drillable to the rows behind it. A KPI that cannot be opened is decoration. |
| BR-3 | Revenue figures must reconcile to the invoice ledger to the paisa. The dashboard never computes money independently of §M4. |
| BR-4 | Metrics load in under one second at 5,000 tenants — no live aggregate over the fee or attendance tables of every school. |
| BR-5 | The board is role-aware: billing sees revenue, SRE sees health, support sees tickets, sales sees trials. |
| BR-6 | System health tells the truth about what we can and cannot measure (ADR-P5). No invented CPU gauge. |
| BR-7 | Anything requiring action (past-due tenant, breached SLA, failed job, expiring trial) surfaces here, not just in its module. |

## M1.2 Functional requirements

1. **KPI strip** — 8 headline metrics with value, period delta, sparkline, drill-through.
2. **Full KPI grid** — all 20 metrics from the brief, grouped: Tenants · Revenue · Users · Usage · Activity.
3. **Charts** — MRR/ARR trend, school growth, subscription movement (new/upgrade/downgrade/churn), usage burn-down.
4. **Action queues** — upcoming renewals, overdue invoices, expiring trials, breached SLAs, failed jobs.
5. **Recent activity** — platform audit feed, filtered to material events.
6. **Latest payments** — last 10 with tenant, amount, method, status.
7. **System health** — API, database, storage, realtime, queue, cron, last backup, error rate, each with a source and a timestamp.
8. **Quick actions** — new tenant, new plan, broadcast, maintenance mode, run billing, open ticket.
9. **Period selector** — today / 7d / 30d / QTD / YTD / custom, applied to every delta and chart.
10. **Personalised layout** — operators arrange widgets; role defaults ship out of the box.

## M1.3 User stories

| As a | I want | So that |
|---|---|---|
| Founder | to see MRR, ARR and churn on one screen each morning | I know the business trajectory without asking finance |
| Billing operator | overdue invoices and failed payments surfaced immediately | I chase money the day it fails, not at month end |
| Sales lead | trials expiring in 7 days | I can convert before they lapse |
| Support lead | breached and near-breach SLAs | I reassign before a customer escalates |
| SRE | database, queue and cron health with real timestamps | I know whether an alert is real or stale |
| Owner | to drill from "1,284 schools" into the filtered list | I can act on the number, not just read it |
| Any operator | the board to load in under a second | I actually keep it open |

## M1.4 UI wireframe description

```
┌ Overview                       Period: [Last 30 days ▾]   [Customise] [⌘K] ┐
├────────────────────────────────────────────────────────────────────────────┤
│ ┌ Tenants ─────┐┌ MRR ─────────┐┌ ARR ─────────┐┌ Users ───────┐          │
│ │ 1,284        ││ ₹38.4L       ││ ₹4.6Cr       ││ 412,900      │          │
│ │ ▲ 42 (3.4%)  ││ ▲ ₹2.1L 5.8% ││ ▲ 6.1%       ││ ▲ 12,400     │          │
│ │ ▁▂▃▅▆▇       ││ ▁▂▄▅▆▇       ││ ▁▂▃▄▅▆       ││ ▁▃▄▅▆▇       │          │
│ └──────────────┘└──────────────┘└──────────────┘└──────────────┘          │
│ ┌ Active 1,190 ┐┌ Trial 62 ────┐┌ Past due 21 ─┐┌ Churn 0.8% ──┐          │
│ └──────────────┘└──────────────┘└ ⚠ action ────┘└──────────────┘          │
├──────────────────────────────────┬─────────────────────────────────────────┤
│ Revenue trend            [MRR ▾] │ System health           updated 14s ago │
│  ▁▂▃▄▅▆▇█ (area, 12 months)      │  ● API          210 ms    synthetic     │
│  new ▓ expansion ▓ churn ▒       │  ● Database     18 ms     pg_stat       │
│                                  │  ● Storage      99.9%     Supabase API  │
├──────────────────────────────────┤  ● Realtime     1,204 conns              │
│ School growth                    │  ● Queue        12 pending / 0 failed   │
│  ▁▂▃▄▅▆▇ (bars, new vs churned)  │  ● Cron         last 04:00 ✓            │
│                                  │  ● Backup       03:12 today ✓ 4.2 GB    │
├──────────────────────────────────┤  ⚠ Errors       38 in 24h  [view]       │
│ Usage this month                 ├─────────────────────────────────────────┤
│  Storage  ████████░░ 812/1024 GB │ Needs attention                      12 │
│  Email    ██████░░░░ 1.2M/2M     │  ⚠ 21 invoices overdue      ₹4.8L      │
│  SMS      ███░░░░░░░ 240k/800k   │  ⚠ 6 trials end in 3 days              │
│  Push     ████░░░░░░ 980k/2M     │  ⚠ 3 SLA breaches                      │
│  API      █████░░░░░ 4.1M/8M     │  ⚠ 2 failed jobs           [retry]     │
├──────────────────────────────────┴─────────────────────────────────────────┤
│ Latest payments                    │ Recent platform activity              │
│ DPS Vasant  ₹24,800 UPI  ✓ 12:04   │ Priya suspended "Sunrise Public"      │
│ …                                  │ Ravi changed plan Pro→Enterprise      │
├────────────────────────────────────┴───────────────────────────────────────┤
│ Quick actions: [+ Tenant] [+ Plan] [Broadcast] [Run billing] [Maintenance]  │
└────────────────────────────────────────────────────────────────────────────┘
```

Layout: 12-column grid, widget units of 3/6/12. Below 1280px it collapses to 6-column, below
1024px to a single column with charts hidden behind a "show chart" toggle. Each widget is its own
`Suspense` boundary and its own error boundary — one dead provider API cannot blank the board.

## M1.5 Navigation flow

```
/(super)                     ← the dashboard is the console root
  ├ KPI card click ─────────→ /tenants?status=trial      (filter pre-applied)
  ├ MRR card ───────────────→ /reports/revenue?period=30d
  ├ Overdue queue ──────────→ /billing/invoices?status=overdue
  ├ Trials queue ───────────→ /tenants?status=trial&trial_ends_before=…
  ├ SLA queue ──────────────→ /support/tickets?sla=breached
  ├ Failed jobs ────────────→ /monitoring/jobs?status=failed
  ├ Health tile ────────────→ /monitoring/health#<component>
  ├ Payment row ────────────→ /billing/payments/[id]
  ├ Activity row ───────────→ /audit/[logId]
  └ Quick action ───────────→ modal or target route
```

Drill-through always carries the dashboard's period as a query param so the destination shows the
same window. This is the single detail that makes numbers trustworthy — a KPI and its list must
never disagree because they silently used different date ranges.

## M1.6 Database tables

Dashboards read snapshots, never live aggregates across tenants (BR-4).

```sql
-- Nightly + hourly rollups. One row per metric per grain per period.
create table if not exists platform.metric_snapshots (
  id          uuid primary key default gen_random_uuid(),
  metric      text not null,          -- 'tenants.active' | 'revenue.mrr' | 'usage.sms' …
  grain       text not null default 'day' check (grain in ('hour','day','month')),
  period      timestamptz not null,   -- start of the bucket
  scope_kind  text not null default 'platform' check (scope_kind in ('platform','tenant','plan','region')),
  scope_id    uuid,                   -- null for platform-wide
  value       numeric(18,4) not null,
  currency    char(3),                -- set for monetary metrics
  meta        jsonb not null default '{}'::jsonb,
  computed_at timestamptz not null default now(),
  unique (metric, grain, period, scope_kind, coalesce(scope_id,'00000000-0000-0000-0000-000000000000'::uuid))
);
create index if not exists idx_metric_snapshots_lookup
  on platform.metric_snapshots (metric, grain, period desc);
create index if not exists idx_metric_snapshots_scope
  on platform.metric_snapshots (scope_kind, scope_id, metric, period desc);

-- Which widgets an operator sees, and where.
create table if not exists platform.dashboard_layouts (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid references platform.operators(id) on delete cascade,
  role        text,                   -- null = personal layout; set = role default
  widgets     jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (operator_id is not null or role is not null)
);
create unique index if not exists idx_dashboard_layout_operator
  on platform.dashboard_layouts(operator_id) where operator_id is not null;

-- Items requiring human action, materialised so the queue is one indexed read.
create table if not exists platform.attention_items (
  id           uuid primary key default gen_random_uuid(),
  kind         text not null,         -- 'invoice_overdue' | 'trial_expiring' | 'sla_breach' | 'job_failed'
  severity     text not null default 'warning' check (severity in ('info','warning','critical')),
  title        text not null,
  detail       text,
  entity_type  text, entity_id uuid,
  school_id    uuid references public.schools(id) on delete cascade,
  amount       numeric(14,2), currency char(3),
  due_at       timestamptz,
  assigned_role text,                 -- which operator role owns it
  resolved_at  timestamptz,
  resolved_by  uuid references platform.operators(id) on delete set null,
  created_at   timestamptz not null default now(),
  unique (kind, entity_type, entity_id) 
);
create index if not exists idx_attention_open
  on platform.attention_items (severity, due_at) where resolved_at is null;
```

The `unique (kind, entity_type, entity_id)` on `attention_items` is what stops the queue from
filling with duplicates when the generator runs every hour.

### Metric catalogue

| Metric | Source | Grain | Notes |
|---|---|---|---|
| `tenants.total` `.active` `.inactive` `.trial` `.expired` `.suspended` | `public.schools` + `school_subscriptions` | day | status from §M2 lifecycle |
| `revenue.mrr` `.arr` `.new` `.expansion` `.contraction` `.churn` | `platform.invoices` + `subscription_events` | day, month | normalised: yearly plans ÷ 12 |
| `revenue.collected` `.outstanding` `.overdue` | `platform.invoices`/`payments` | day | reconciles to the ledger |
| `users.students` `.staff` `.parents` `.total` | per-tenant count, rolled nightly | day | never a live cross-tenant count |
| `usage.storage_gb` `.email` `.sms` `.push` `.api` | `public.tenant_usage` ✅ + `platform.api_usage` | day, month | tenant_usage is already monthly ✅ |
| `activity.logins_today` `.active_sessions` | `public.login_history` ✅ + `platform.sessions` | hour | |
| `support.open` `.breached` `.csat` | `platform.tickets` | hour | |
| `health.*` | provider APIs + probes | hour | §M11 |

## M1.7 Relationships

`metric_snapshots.scope_id` → `schools.id` when `scope_kind='tenant'`, → `subscription_plans.id`
when `'plan'` (soft reference; snapshots survive deletion of the scope).
`attention_items.school_id` → `public.schools` (cascade).
`dashboard_layouts.operator_id` → `platform.operators`.
All widget queries read `metric_snapshots`; only "today" tiles hit live tables, and only ones with
an index that makes it a count on `(status)`.

## M1.8 Indexes

Listed inline above. Additionally: `platform.invoices (status, due_date)` partial
`where status in ('open','overdue')` for the money tiles; `public.schools (is_active)` and the
lifecycle status index from §M2 for tenant counts; `platform.tickets (sla_due_at) where
resolved_at is null` for the SLA tile. Every dashboard query must be index-only or a single
index scan — asserted with `explain analyze` baselines in CI.

## M1.9 API design

```ts
// features/platform/dashboard/queries.ts   (RSC, cached)
getDashboard(period: Period, layout: LayoutId): Promise<DashboardData>
getKpi(metric: MetricKey, period: Period): Promise<{ value; delta; series: Point[] }>
getAttentionQueue(roles: OperatorRole[]): Promise<AttentionItem[]>
getSystemHealth(): Promise<HealthReport>          // cached 30 s, degrades to stale-with-timestamp
getLatestPayments(limit = 10): Promise<Payment[]>
getRecentActivity(limit = 20): Promise<AuditRow[]>

// actions
saveDashboardLayout(widgets): ActionResult<void>
resolveAttentionItem(id, note?): ActionResult<void>
refreshMetrics(metric?): ActionResult<{ queued: true }>   // owner/sre only
```

Postgres:

```sql
platform.rollup_metrics(p_grain text, p_from date, p_to date) returns integer   -- idempotent
platform.rebuild_attention_items() returns integer
platform.kpi(p_metric text, p_grain text, p_from timestamptz, p_to timestamptz)
  returns table (period timestamptz, value numeric)
```

`rollup_metrics` is idempotent by `on conflict … do update`, so a re-run after a fix corrects
history instead of doubling it.

## M1.10 Validation rules

Period ≤ 24 months · custom range start < end · metric keys validated against a registry (an
unknown key returns a typed error, never an empty chart) · layout JSON: known widget keys, ≤ 24
widgets, no overlap, `x+w ≤ 12` · currency required on monetary metrics · a metric with no
snapshot renders "No data yet" with the reason, never `0` (a false zero on revenue is a
business-decision hazard).

## M1.11 Permission matrix

| Widget group | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| Tenant KPIs | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Revenue KPIs & charts | ✓ | ✓ | ✓ | — | — | — | ▲ aggregate only | ✓ |
| Usage KPIs | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| User counts | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Support queue | ✓ | ✓ | — | ✓ | ✓ | — | — | ✓ |
| System health | ✓ | ✓ | — | ▲ status only | ▲ status only | ✓ | — | ✓ |
| Attention queue | ✓ | ✓ | ▲ billing items | ▲ support items | ▲ support items | ▲ job items | ▲ trial items | ✓ |
| Quick actions | ✓ | ✓ | ▲ billing only | — | ▲ limited | ▲ maintenance | ▲ new tenant | — |
| Customise layout | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ (personal only) |
| Edit role default layout | ✓ | ✓ | — | — | — | — | — | — |

`▲` = partial. A widget the operator cannot see is **not fetched**, not fetched-and-hidden.

## M1.12 Notifications

Dashboard is a consumer, but it triggers alerts through §M13 when a threshold crosses:
MRR down > 5% week-over-week (owner, email + in-app) · churn > 2% in a month (owner) ·
overdue total > ₹5L (billing) · any `critical` attention item (assigned role, immediately) ·
health check red for > 5 minutes (SRE, email + push + PagerDuty webhook) · backup missed (SRE + owner)
· rollup job failed (SRE — because a stale dashboard silently lying is worse than a red one).

## M1.13 Automation rules

| Trigger | Action |
|---|---|
| Hourly `:05` | rollup `grain='hour'` for activity/usage/health metrics |
| Nightly 02:00 UTC | rollup `grain='day'` for all metrics; recompute MRR/ARR from the ledger |
| Monthly 1st 03:00 | rollup `grain='month'`; snapshot tenant/user counts for billing |
| Every 15 min | `rebuild_attention_items()` |
| On invoice overdue | insert attention item, notify billing |
| On trial ending ≤ 7d | insert attention item, notify sales |
| On job failure | insert attention item (critical), notify SRE |
| Rollup failure | dashboard shows a "metrics stale since HH:MM" banner — never silent |

## M1.14 Reports

The dashboard links to, and never duplicates, §M12: Revenue summary · Subscription movement
(MRR waterfall) · Tenant growth · Usage by tenant · Activity summary. "Export this view" produces
a PDF board pack of the current period's widgets, scheduled monthly to the owner.

## M1.15 Dashboard widgets

Registry (`features/platform/dashboard/widgets.ts`), each declaring `key, title, size, roles,
metric(s), refresh, drillTo`:

`kpi.tenants` `kpi.active` `kpi.trial` `kpi.suspended` `kpi.expired` · `kpi.mrr` `kpi.arr`
`kpi.new_revenue` `kpi.churn_rate` `kpi.outstanding` · `kpi.students` `kpi.staff` `kpi.parents`
`kpi.users` · `kpi.storage` `kpi.email` `kpi.sms` `kpi.push` `kpi.api` · `kpi.logins_today`
`kpi.active_sessions` `kpi.open_tickets` · `chart.revenue_trend` `chart.mrr_waterfall`
`chart.school_growth` `chart.subscription_movement` `chart.usage_burndown` `chart.plan_mix` ·
`list.attention` `list.renewals` `list.latest_payments` `list.recent_activity` `list.top_tenants`
`list.failed_jobs` · `panel.system_health` `panel.quick_actions`.

## M1.16 Edge cases

| Case | Handling |
|---|---|
| Zero tenants (day one) | onboarding board: "Create your first plan → first tenant", not empty charts |
| Rollup hasn't run | banner "Metrics last updated 03:12 — refresh queued"; tiles show last known value with a timestamp, never a fresh-looking zero |
| Provider metrics API down | health tile shows `unknown` with the last successful reading and its age (`DegradedState`) |
| Multi-currency tenants | MRR displayed in platform base currency, converted at the month's booked rate stored on the invoice — never at today's rate |
| Tenant deleted mid-period | historical snapshots retained; current counts exclude it; the MRR waterfall shows it as churn |
| Trial that never converts | counted in `tenants.trial` until expiry, then `expired`, never silently dropped |
| Timezone | all platform metrics in UTC with the operator's timezone shown for timestamps; monthly boundaries are platform-timezone (configurable, §M8) |
| Clock drift between rollup and read | snapshots carry `computed_at`; the UI shows the age of anything older than 2× its expected interval |
| An operator with only `billing` | sees a 4-widget board, not a wall of permission cards |
| 5,000 tenants | every tile is a snapshot read; the board's total query cost is bounded and measured |

## M1.17 Error handling

| Condition | Code | Behaviour |
|---|---|---|
| Widget query failed | `EO_WIDGET_FAILED` | compact error card with retry + incident id; siblings unaffected |
| Metric unknown | `EO_METRIC_UNKNOWN` | logged; widget removed from layout on next save |
| Stale metrics | `EO_METRICS_STALE` | banner + per-tile age badge |
| Provider timeout | `EO_PROVIDER_TIMEOUT` | degraded tile, retry with backoff, SRE alert after 3 failures |
| Insufficient permission | — | widget absent (never a 403 card) |
| Rollup conflict | handled by `on conflict do update` | no user-visible error |

## M1.18 Acceptance criteria

- [ ] Board renders in < 1 s TTFB and < 1.5 s LCP against a seeded 5,000-tenant dataset.
- [ ] Every KPI drills to a list whose total equals the KPI for the same period, exactly.
- [ ] Revenue figures reconcile to `platform.invoices` to the paisa (automated reconciliation test).
- [ ] Killing the metrics rollup shows a stale banner rather than zeros.
- [ ] A billing-only operator sees only billing widgets, and the others are never queried (verified by query log).
- [ ] One failing widget leaves the rest of the board rendered.
- [ ] Health tiles state their source and their age; no tile displays a number we cannot actually measure.
- [ ] Attention queue de-duplicates and clears when the underlying condition resolves.
- [ ] Layout persists per operator and survives a role change without corrupting.

## M1.19 Future enhancements

Cohort retention and NRR curves · forecast (MRR projection with confidence band) · anomaly
detection on usage and revenue · per-region and per-plan board slices · a TV/wallboard mode ·
Slack digest of the attention queue · natural-language query ("show me tenants churning at
renewal") · goal tracking against an annual plan.

## M1.20 Folder structure

```
src/app/(super)/page.tsx                          dashboard route (RSC, < 60 lines)
src/features/platform/dashboard/
├── queries.ts        getDashboard, getKpi, getAttentionQueue, getSystemHealth
├── actions.ts        saveDashboardLayout, resolveAttentionItem, refreshMetrics
├── registry.ts       widget definitions (the extension point)
├── widgets/          kpi-card.tsx, revenue-trend.tsx, school-growth.tsx,
│                     usage-burndown.tsx, system-health.tsx, attention-queue.tsx,
│                     latest-payments.tsx, recent-activity.tsx, quick-actions.tsx
├── components/       widget-grid.tsx, widget-host.tsx, period-selector.tsx,
│                     layout-editor.tsx (lazy), add-widget-drawer.tsx
├── schema.ts types.ts constants.ts permissions.ts
src/lib/platform/metrics.ts                        provider adapters + rollup client
supabase/functions/platform-metrics/               hourly + nightly rollup worker
supabase/migrations/0032_platform_metrics.sql
```
