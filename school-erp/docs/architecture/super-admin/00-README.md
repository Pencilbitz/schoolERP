# Edu Orbiq — Super Admin Platform (Vendor Console)

> **Scope:** the SaaS *owner's* platform only. Nothing in this document set belongs to a school
> admin. If a screen would be used by a principal, a teacher or a parent, it is out of scope.
> **Status:** specification. Tenants, plans, subscriptions, integrations, domains, audit and
> operators are built; the rest of the modules below are not. See `PLANNED_MODULES` in
> `src/features/platform/planned-modules.ts`, which each unbuilt screen renders from and which is
> kept current as pieces land.
> **Date:** 2026-08-01, revised 2026-08-21. Verified against `supabase/migrations/0001–0016` and `src/**`.

> **The console's URL prefix changed twice.** It was `/schools`, then `/console`, and since
> 2026-08-21 it is **`/master`** — matching the `MASTER` sign-in code operators now use instead of
> borrowing a tenant's. Both former prefixes still resolve: `app/(super)/console/[[...rest]]`
> forwards the whole tail, so a deep link in an old ticket still opens the screen it names.
> Paths written below as `/console/…` or `/schools` should be read as `/master/…`.

---

## 0.1 What this platform is

Two products share one deployment:

| | **Tenant app** (`app.eduorbiq.com`, `*.eduorbiq.com`) | **Platform console** (`admin.eduorbiq.com`) |
|---|---|---|
| Users | school staff, parents, students | vendor employees only (≈5–50 people) |
| Data | one tenant's rows, enforced by RLS | *all* tenants, plus platform-only data |
| Auth | tenant-bound `profiles` | platform operators, MFA-mandatory |
| Failure blast radius | one school | every school |
| Design reference | PowerSchool, Zoho One | Microsoft 365 Admin Center, Salesforce Setup, Stripe Dashboard |

The console is a **control plane**. Its job is: onboard, meter, bill, support, observe and
intervene. It is not a super-sized school admin.

## 0.2 The decision that shapes everything: a separate `platform` schema

Today `is_super_admin()` is a `profiles.role = 'super_admin'` check, and platform-ish tables
(`subscription_plans`, `school_subscriptions`, `tenant_usage`) sit in `public` alongside 60 tenant
tables, guarded by RLS policies that read `is_super_admin()`. That works, but it means **one
mistaken policy on one of 63 tables can expose platform data to a tenant**.

**ADR-P1 — platform data moves to its own `platform` schema.**

```
public.*     tenant data. RLS keyed on school_id. anon + authenticated may reach it.
platform.*   vendor data. RLS denies everyone except platform operators.
             `grant usage on schema platform` is NOT given to `authenticated`.
```

Two independent locks: PostgREST cannot even see `platform` unless the schema is exposed and
granted, and every table inside additionally carries RLS `using (platform.is_operator())`. A
tenant-side RLS bug therefore cannot reach billing, tickets, or another school's metrics.

`subscription_plans`, `school_subscriptions` and `tenant_usage` stay in `public` (tenants must
read their own plan and usage) but gain **platform-only write policies** — already the case ✅.

**ADR-P2 — platform operators are not `profiles`.** A vendor employee is a
`platform.operators` row keyed to `auth.users`, with `school_id` deliberately absent. The
existing `profiles.role='super_admin'` pattern is migrated to it. This removes the current
awkwardness where a super admin is "a user with no school" inside a tenant table, and it lets
operator roles (Support L1, Billing, SRE) exist without polluting the tenant role catalogue.

**ADR-P3 — every cross-tenant read is logged.** The console reads other people's data for a
living. `platform.access_logs` records every tenant-scoped read performed by an operator, and
impersonation is a first-class, time-boxed, banner-visible, always-audited object (§M10).

**ADR-P4 — the console is a separate route group with its own middleware branch, its own
layout, its own design tokens (neutral/vendor, never tenant-branded), and its own bundle.**
`src/app/(super)/` ✅ already exists and is unbranded ✅ — correct instinct, keep it.

**ADR-P5 — monitoring reads provider APIs, not the machine.** We are on Supabase + Vercel.
There is no server we can read `/proc` from. "CPU / Memory" therefore means *Supabase project
metrics via its Metrics API + `pg_stat_*` + Vercel Observability + our own synthetic probes*.
§M11 says exactly which number comes from where, because a dashboard that invents numbers is
worse than no dashboard.

**ADR-P6 — money is `numeric(14,2)` with an explicit `currency` on every monetary row**, and
tax is computed by a versioned rule set, never hardcoded. India (GST, CGST/SGST/IGST, place of
supply, HSN/SAC, TDS) is the launch market; the model is multi-jurisdiction from day one because
retrofitting tax is a rewrite.

**ADR-P7 — no destructive tenant action is synchronous.** Delete, purge, clone and transfer run
as `platform.jobs` with a preview, a confirmation, a delay window, and a cancel button.

## 0.3 Current state audit

| Capability | State | Evidence |
|---|---|---|
| `(super)` route group + unbranded shell | ✅ | `src/app/(super)/layout.tsx` |
| Super-admin guard | ✅ | `requireSuperAdmin()`, middleware branch |
| School list | 🟡 | `/schools` — list + create + activate/deactivate only |
| Provision tenant + first admin, with rollback | ✅ | `createSchoolWithAdmin` — service-role, compensating delete on failure |
| Suspend/activate | 🟡 | boolean `is_active`; no lifecycle states |
| Plans catalogue | 🟡 | `subscription_plans` (quotas + `modules` jsonb); no UI |
| Tenant subscription | 🟡 | `school_subscriptions` (status, cycle, trial/renewal dates, amount); no UI |
| Usage metering | 🟡 | `tenant_usage` (sms/email/push/storage/active_users, monthly); written by `record_usage()`; **nothing enforces it** |
| Subdomain | ✅ | unique index + reserved-host constraint |
| Everything else in Modules 1–15 | ⛔ | not started |

**Reality check:** the vendor console is ~3% built. The tables that exist are the right ones and
are well shaped; the work is 14 new migrations and ~40 screens.

## 0.4 Information architecture

```
admin.eduorbiq.com
├── Overview            M1   dashboard, health, quick actions
├── Tenants             M2   schools list · detail (12 tabs) · lifecycle jobs
├── Revenue
│   ├── Plans           M3   catalogue, features, quotas, coupons
│   ├── Subscriptions   M3   per-tenant plan state, upgrades, renewals
│   └── Billing         M4   invoices, payments, credit/debit notes, tax, dunning
├── Platform
│   ├── Domains         M5   subdomains, custom domains, SSL/DNS
│   ├── Licenses        M6   keys, seats, activation, feature lock
│   ├── Features        M7   flags, targeting, rollout, kill switches
│   └── Settings        M8   platform identity, providers, templates, maintenance
├── Operations
│   ├── Support         M9   tickets, SLA, KB
│   ├── Monitoring      M11  system health, jobs, queues, errors
│   └── Notifications   M13  broadcasts, templates, delivery logs
├── Insights
│   └── Reports         M12  revenue, growth, usage, activity
└── Governance
    ├── Audit           M10  every action, rollback, impersonation trail
    ├── Operators       M14  vendor users, roles, sessions, 2FA
    └── Security        M15  rate limits, IP allow-list, secrets, API keys
```

Nine top-level groups is one too many for a sidebar; the console uses **5 primary groups**
(Overview, Tenants, Revenue, Platform, Operations) with Insights and Governance as the last two,
collapsed by default. Command palette (⌘K) is the real navigation for daily operators.

## 0.5 Cross-cutting UI contract

Your "PREMIUM UI REQUIREMENTS" list applies to *every* module. Rather than repeat 30 bullets
fifteen times, it is specified once here as a contract every screen inherits. Per-module docs
only note **deviations and additions**.

### The standard list screen (`ConsoleListShell`)

```
┌ Breadcrumb: Platform / Tenants ──────────────────────────────── ⌘K search ─┐
│ Tenants                                            [Import] [Export] [+ New]│
│ 1,284 schools · 1,190 active · 62 trial · 32 suspended                      │
├─────────────────────────────────────────────────────────────────────────────┤
│ Saved views:  All ▸ | Trials ending | Past due | Enterprise | + Save view    │
│ [Search…]  [Status ▾] [Plan ▾] [Region ▾] [Created ▾]   ⚙ Columns  ⌗ Group  │
│ Active: status=trial ✕  plan=Pro ✕                          Clear all       │
├─────────────────────────────────────────────────────────────────────────────┤
│ ☐ │ School ▲      │ Plan   │ Status │ Students │ MRR   │ Renews  │ ⋯        │
│ ☑ │ DPS Vasant    │ Pro    │ ●Active│ 1,240    │ ₹24.8k│ 12 Sep  │ ⋯        │
│ … (virtualised, pinned first column, resizable, sortable, groupable)        │
├─────────────────────────────────────────────────────────────────────────────┤
│ 3 selected → [Suspend] [Change plan] [Send notice] [Export]   (bulk bar)     │
│ Rows 1–50 of 1,284    [25|50|100]              ◀ 1 2 3 … 26 ▶               │
└─────────────────────────────────────────────────────────────────────────────┘
```

Every list screen ships: breadcrumb · global ⌘K search · quick filter chips · advanced filter
sheet · saved views (personal + shared) · bulk actions with a floating bar · export (CSV/Excel/PDF)
· import where applicable · create button · stat cards above the table · column visibility,
resize, pin, sort, group · pagination with page-size · empty / loading / error states ·
confirmation dialogs on anything destructive · success toasts · audit drawer · responsive down to
1024px (the console is a desktop tool; below 1024 it degrades to a read-only card list) ·
light + dark · Framer Motion transitions ≤ 200 ms · full keyboard operation.

### Keyboard map (global)

| Key | Action |
|---|---|
| `⌘K` / `Ctrl K` | command palette — tenants, operators, invoices, tickets, settings, actions |
| `/` | focus the list search |
| `g` then `t/r/b/s/a` | go to Tenants / Revenue / Billing / Support / Audit |
| `n` | new (context-aware) |
| `f` | open filters · `v` saved views · `c` columns |
| `j` / `k` | row down / up · `Enter` open · `x` select · `⌘Enter` open in new tab |
| `⌘S` | save current form · `Esc` close dialog/drawer |
| `?` | shortcut cheat sheet |

### The standard detail screen (`ConsoleDetailShell`)

Header (entity name, status pill, key facts, primary action, `⋯` overflow) → tab bar with URL
sync → content → right-hand **audit drawer** toggled by `a`. Tabs never lazy-render their data
until selected.

### States

`EmptyState` (illustration + one-sentence explanation + primary action) · `LoadingState`
(skeletons matching the final layout — never a spinner) · `ErrorState` (what happened, incident
id, retry, copy-diagnostics) · `PermissionState` (this operator role cannot see this) ·
`DegradedState` (a provider API is down; shows stale data with a timestamp rather than nothing).

### Design tokens

The console uses the **vendor** palette, never tenant branding — an operator must always know
whose console they are in. Neutral slate surface, a single indigo accent, and a deliberately
distinct impersonation state: when impersonating, the entire chrome turns amber with a persistent
banner and a countdown.

## 0.6 Operator roles (used by every module's permission matrix)

| Role | Purpose |
|---|---|
| `owner` | full control including operator management and destructive tenant actions |
| `admin` | everything except operator management and permanent deletion |
| `billing` | plans, subscriptions, invoices, payments, credit notes, dunning, revenue reports |
| `support_l1` | tickets, read-only tenant view, impersonation with approval, no billing |
| `support_l2` | L1 + tenant configuration changes, feature flags per tenant, impersonation |
| `sre` | monitoring, jobs, queues, maintenance mode, no billing, no PII |
| `sales` | tenants read, plans read, trials, coupons, no PII beyond contact |
| `readonly` | audit/reporting access, no writes anywhere |

Enforced identically to the tenant RBAC engine: `platform.can(module, action)` in TypeScript
mirrored by `platform.can_do(module, action)` in SQL, with a contract test asserting they agree.

## 0.7 Module index

| # | Module | Doc | New tables | Depends on |
|---|---|---|---|---|
| M1 | Dashboard | [01](01-dashboard.md) | `platform.metric_snapshots` | M2, M4, M11 |
| M2 | Tenant management | [02](02-tenant-management.md) | `platform.tenant_lifecycle`, `platform.jobs`, `platform.tenant_notes`, `platform.access_logs` | — |
| M3 | Subscriptions | [03](03-subscriptions.md) | `platform.plan_features`, `platform.coupons`, `platform.subscription_events` | M2 |
| M4 | Billing | [04](04-billing.md) | `platform.invoices`, `invoice_lines`, `payments`, `credit_notes`, `tax_rules`, `dunning_runs` | M3 |
| M5 | Domains | [05](05-domains.md) | `platform.domains`, `domain_events` | M2 |
| M6 | Licenses | [06](06-licenses.md) | `platform.licenses`, `license_seats`, `license_activations` | M3 |
| M7 | Features | [07](07-features.md) | `platform.feature_flags`, `flag_rules`, `flag_evaluations` | M2 |
| M8 | Platform settings | [08](08-platform-settings.md) | `platform.settings`, `providers`, `templates` | — |
| M9 | Support desk | [09](09-support-desk.md) | `platform.tickets`, `ticket_messages`, `sla_policies`, `kb_articles` | M2, M14 |
| M10 | Audit | [10](10-audit-logs.md) | `platform.audit_logs`, `impersonations`, `rollbacks` | all |
| M11 | Monitoring | [11](11-system-monitoring.md) | `platform.health_checks`, `incidents`, `job_runs`, `error_events` | — |
| M12 | Reports | [12](12-reports.md) | `platform.report_defs`, `report_runs` | M1–M11 |
| M13 | Notifications | [13](13-notification-center.md) | `platform.broadcasts`, `broadcast_targets`, `outbox` | M8 |
| M14 | Operators | [14](14-user-management.md) | `platform.operators`, `operator_roles`, `sessions`, `login_history` | — |
| M15 | Security | [15](15-security.md) | `platform.api_keys`, `ip_rules`, `rate_limits`, `secrets` | M14 |
| — | Data model + delivery | [16](16-data-model-and-delivery.md) | consolidated ERD, migrations 0031–0045, acceptance gate | — |

## 0.8 Canonical folder structure (deliverable 20, shared)

Per-module trees appear in each doc; this is the whole console.

```
src/
├── app/(super)/
│   ├── layout.tsx                      ✅ unbranded shell → gains sidebar + ⌘K + impersonation banner
│   ├── page.tsx                        M1  overview
│   ├── tenants/
│   │   ├── page.tsx                    list (was /schools ✅ — redirect preserved)
│   │   ├── new/page.tsx                provisioning wizard
│   │   └── [tenantId]/
│   │       ├── layout.tsx              detail shell + tabs + audit drawer
│   │       ├── page.tsx                overview
│   │       ├── profile/ subscription/ usage/ users/ domains/ features/
│   │       ├── billing/ activity/ audit/ tickets/ notes/ danger/
│   ├── plans/            [planId]/     M3
│   ├── subscriptions/                  M3
│   ├── billing/
│   │   ├── invoices/     [invoiceId]/  M4
│   │   ├── payments/ credit-notes/ dunning/ tax/
│   ├── domains/                        M5
│   ├── licenses/         [licenseId]/  M6
│   ├── features/         [flagKey]/    M7
│   ├── settings/
│   │   ├── platform/ providers/ templates/ localisation/ maintenance/ api-keys/   M8
│   ├── support/
│   │   ├── tickets/      [ticketId]/   M9
│   │   ├── sla/ knowledge-base/
│   ├── monitoring/
│   │   ├── page.tsx health/ jobs/ queues/ errors/ incidents/                       M11
│   ├── reports/          [reportId]/ builder/ runs/                                M12
│   ├── notifications/    broadcasts/ templates/ delivery/                          M13
│   ├── audit/            [logId]/ impersonations/                                  M10
│   ├── operators/        [operatorId]/ roles/ sessions/                            M14
│   └── security/         rate-limits/ ip-rules/ secrets/                           M15
│
├── features/platform/
│   ├── tenants/ subscriptions/ billing/ domains/ licenses/ features/
│   ├── settings/ support/ audit/ monitoring/ reports/ notifications/
│   ├── operators/ security/ dashboard/
│   └── <each>/ { schema.ts, types.ts, queries.ts, actions.ts, constants.ts,
│                permissions.ts, widgets.ts, components/ }
│
├── components/console/                 console-specific shared UI
│   ├── console-list-shell.tsx  console-detail-shell.tsx  console-sidebar.tsx
│   ├── console-command.tsx     saved-views.tsx           filter-sheet.tsx
│   ├── bulk-action-bar.tsx     audit-drawer.tsx          impersonation-banner.tsx
│   ├── stat-strip.tsx          trend-chart.tsx           health-pill.tsx
│   ├── money.tsx               tenant-picker.tsx         operator-avatar.tsx
│   └── danger-action-dialog.tsx (typed confirmation + preview + delay)
│
├── lib/platform/
│   ├── auth.ts        requireOperator(), operator session, MFA gate
│   ├── permissions.ts platform.can() — mirrors platform.can_do()
│   ├── audit.ts       withPlatformAudit() wrapper
│   ├── impersonate.ts mint / end / verify
│   ├── metrics.ts     provider adapters (Supabase, Vercel, Stripe/Razorpay)
│   ├── billing/       tax.ts, invoice-number.ts, dunning.ts, pdf.ts
│   ├── jobs.ts        enqueue / claim / status for platform.jobs
│   └── flags.ts       flag evaluation + caching
│
├── services/platform/  razorpay.ts stripe.ts resend.ts msg91.ts cloudflare.ts
│                       vercel.ts supabase-admin.ts firebase.ts maps.ts
└── types/platform.ts

supabase/
├── migrations/0031_platform_schema.sql … 0046_platform_security.sql   (P1–P16, see doc 16)
├── functions/
│   ├── platform-metrics/      pulls provider metrics → metric_snapshots
│   ├── platform-billing/      invoice generation, dunning, retries
│   ├── platform-jobs/         tenant clone / delete / transfer workers
│   ├── platform-health/       synthetic probes
│   └── platform-broadcast/    fan-out to tenant outboxes
└── seed/platform/             roles, tax rules, plans, KB seed
```

## 0.9 How to read the module docs

Each of M1–M15 carries all 20 deliverables in a fixed order, numbered `§Mn.1` … `§Mn.20`. DDL is
runnable and follows the repo's house style (`create table if not exists` + explicit
`add column if not exists`, `drop policy if exists` before create, `touch_updated_at` triggers,
comments on non-obvious columns).

⚠️ Migration-drift rule (learned 2026-08-01): `create table if not exists` silently skips a table
that already exists in a different shape, so every migration pairs it with explicit
`alter table … add column if not exists` and creates indexes only after. `scripts/check-drift.mjs`
verifies before push.
