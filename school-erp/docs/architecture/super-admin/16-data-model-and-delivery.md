# M16 — Consolidated Data Model, Delivery Plan & Acceptance Gate

## 16.1 Schema map

```
public.*  (tenant plane — RLS keyed on school_id, reachable by tenant users)
  schools ✅ ─────────────────────────────────────────┐
  school_settings ✅  school_integrations ✅          │  the only tables both planes touch
  subscription_plans ✅  school_subscriptions ✅      │  (tenants read their own; platform writes)
  tenant_usage ✅                                     │
  profiles ✅  roles ✅  role_permissions ✅ …        │
                                                      │
platform.*  (control plane — no grant to `authenticated`, RLS requires an operator)
  ├ Identity      operators · operator_roles · role_permissions · sessions · login_history
  │               mfa_recovery_codes · auth_policy · access_reviews(+items)
  ├ Tenancy       tenant_groups · tenant_lifecycle · jobs · tenant_notes · access_logs
  ├ Commerce      plan_prices · plan_features · addons(+prices) · subscription_addons
  │               quota_overrides · coupons(+redemptions) · subscription_events
  ├ Billing       number_series · tax_rules · billing_accounts · invoices(+lines)
  │               payments · credit_notes(+lines) · refunds · dunning_policies(+runs)
  │               settlement_batches
  ├ Platform      domains(+events) · reserved_hosts · licenses(+seats,+activations)
  │               license_lock_policies · feature_flags(+rules,+overrides,+schedules,+evaluations)
  │               settings · providers · templates · locales · currencies · fx_rates
  │               maintenance_windows
  ├ Operations    tickets(+messages,+events) · sla_policies · ticket_categories
  │               canned_responses · kb_categories · kb_articles
  │               health_components · health_checks · job_runs · job_schedules
  │               error_groups · error_events · incidents(+updates) · alert_rules · alerts
  │               oncall_rota · tenant_health
  ├ Comms         audiences · broadcasts · outbox · suppressions
  │               operator_notifications · notification_preferences
  ├ Insight       metric_snapshots · dashboard_layouts · attention_items
  │               report_definitions · report_schedules · report_runs · report_bundles
  └ Governance    audit_logs · impersonations · rollback_handlers · rollbacks · audit_alerts
                  api_keys · api_key_usage · ip_rules · rate_limit_buckets
                  secret_rotations · investigations
```

**73 new tables**, all in `platform`, plus 8 columns added to `public.schools`, 12 to
`public.subscription_plans` and 11 to `public.school_subscriptions`.

## 16.2 The cross-plane contract

Only five `public` tables are written by the control plane. Everything else the console shows about
a tenant is either read-only or lives in `platform`.

| `public` table | Platform writes | Tenant reads | Rule |
|---|---|---|---|
| `schools` | status, lifecycle fields, subdomain, group, region, CSM, tags | own row | tenant may never write `status` |
| `subscription_plans` | full CRUD | catalogue (for the upgrade screen) ✅ | already super-admin-write ✅ |
| `school_subscriptions` | full CRUD | own row, read-only ✅ | already correct ✅ |
| `tenant_usage` | corrections only | own rows ✅ | written by `record_usage()` ✅ from the tenant side |
| `school_settings` | defaults at provisioning; feature entitlements | own row ✅ | platform sets entitlement, school sets preference (§M7.2) |

Everything flowing the other way — usage, counts, health — is **pulled by the platform's rollup
jobs**, never pushed by tenant code. The tenant app has no knowledge that a control plane exists,
apart from the license token (§M6) and the feature map (§M7), both of which it fetches through
`security definer` functions.

## 16.3 Migration plan

| # | Migration | Contents | Depends on | Doc |
|---|---|---|---|---|
| P1 | `0031_platform_schema.sql` | `create schema platform` · grants revoked from `anon`/`authenticated` · `platform_operator` and `platform_worker` roles · `is_operator()`, `is_worker()`, `can_do()`, `require_step_up()` · `operators` seeded from existing `profiles.role='super_admin'` · RLS template applied | — | §M14, §M15 |
| P2 | `0032_platform_metrics.sql` | `metric_snapshots`, `dashboard_layouts`, `attention_items`, `rollup_metrics()` | P1 | §M1 |
| P3 | `0033_platform_tenants.sql` | `schools` lifecycle columns + sync trigger · `tenant_groups`, `tenant_lifecycle`, `jobs`, `tenant_notes`, `access_logs` · `provision_tenant()` | P1 | §M2 |
| P4 | `0034_platform_subscriptions.sql` | plan/price/feature/addon/coupon tables · `subscription_events` · `effective_quota()`, `compute_mrr()`, `proration()` | P3 | §M3 |
| P5 | `0035_platform_billing.sql` | `number_series` + `next_document_number()` · tax rules · billing accounts · invoices/lines/payments/credit notes/refunds · dunning · settlements · immutability triggers | P4 | §M4 |
| P6 | `0036_platform_domains.sql` | `domains`, `domain_events`, `reserved_hosts`, `resolve_host()` | P3 | §M5 |
| P7 | `0037_platform_licenses.sql` | `licenses`, `license_seats`, `license_activations`, lock policies, `mint_license_token()`, `assign_seat()` | P4 | §M6 |
| P8 | `0038_platform_features.sql` | flags, rules, overrides, schedules, evaluations · `evaluate_flag()`, `tenant_features()` | P3 | §M7 |
| P9 | `0039_platform_settings.sql` | `settings`, `providers` (+Vault wiring), `templates`, `locales`, `currencies`, `fx_rates`, `maintenance_windows` | P1 | §M8 |
| P10 | `0040_platform_support.sql` | tickets, messages, events, SLA policies, categories, canned responses, KB · `compute_sla_due()` | P1, P3 | §M9 |
| P11 | `0041_platform_audit.sql` | `audit_logs` (partitioned, immutable, hash-chained) · `impersonations` · rollback tables · `audit_alerts` | P1 | §M10 |
| P12 | `0042_platform_monitoring.sql` | health, job runs/schedules, error groups/events, incidents, alerts, on-call, tenant health | P1 | §M11 |
| P13 | `0043_platform_reports.sql` | report definitions, schedules, runs, bundles | P2–P12 | §M12 |
| P14 | `0044_platform_notifications.sql` | audiences, broadcasts, outbox, suppressions, operator notifications | P9 | §M13 |
| P15 | `0045_platform_operators.sql` | full operator tables (the P1 seed is minimal), roles matrix, sessions, MFA, access reviews | P1 | §M14 |
| P16 | `0046_platform_security.sql` | api keys + usage, ip rules, rate limits, secret rotations, investigations | P15 | §M15 |

**Ordering rationale:** P1 must land first because every other table's RLS references
`platform.is_operator()`. P15 comes late deliberately — P1 seeds a minimal `operators` table so the
schema is usable, and P15 adds the full identity feature set once there is something to protect.

### Migration hygiene

Same rule as the tenant foundation, and it bit this repo on 2026-08-01: `create table if not
exists` silently skips a table that already exists in an older shape, so a replay creates missing
tables but never adds missing columns, then dies on the first `create index` touching one. Every
migration here therefore pairs `create table if not exists` with explicit
`alter table … add column if not exists`, creates indexes only after the alters, and is verified
by `scripts/check-drift.mjs` before push. Docker is unavailable on this machine, so drift is probed
through PostgREST (`?select=<col>&limit=0`) rather than `supabase db diff`.

## 16.4 Consolidated permission matrix

Module × action × role. `✓` full · `▲` conditional (see the module doc) · `—` none.
Every cell is enforced in four places: middleware, route guard, action guard, RLS.

| Module | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| M1 Dashboard | ✓ | ✓ | ▲ revenue | ▲ support | ▲ support | ▲ health | ▲ pipeline | ✓ view |
| M2 Tenants | ✓ | ✓ | ▲ billing fields | ▲ read, PII w/ reason | ✓ | ▲ read | ▲ create/read | ✓ view |
| M3 Subscriptions | ✓ | ✓ | ✓ | — | — | — | ▲ upgrades | ✓ view |
| M4 Billing | ✓ | ▲ | ✓ | — | ▲ read | — | — | ✓ view |
| M5 Domains | ✓ | ✓ | — | ▲ read | ✓ | ✓ | — | ✓ view |
| M6 Licenses | ✓ | ✓ | ✓ | ▲ read | ▲ read | — | ▲ issue small | ✓ view |
| M7 Features | ✓ | ✓ | — | ▲ read | ▲ per-tenant | ▲ kill switch | ▲ demo grants | ✓ view |
| M8 Settings | ✓ | ✓ | ▲ payment | — | ▲ templates | ✓ | — | ✓ view |
| M9 Support | ✓ | ✓ | ▲ billing tickets | ✓ | ✓ | ▲ technical | ▲ own | ✓ view |
| M10 Audit | ✓ | ✓ | ▲ own | ▲ own | ▲ own | ▲ ops | ▲ own | ✓ view |
| M11 Monitoring | ✓ | ✓ | — | ▲ status | ✓ | ✓ | — | ✓ view |
| M12 Reports | ✓ | ✓ | ▲ revenue | ▲ support | ✓ | ▲ reliability | ▲ pipeline | ✓ view |
| M13 Notifications | ✓ | ✓ | ▲ billing | ▲ read | ✓ | ✓ | ▲ marketing | ✓ view |
| M14 Operators | ✓ | ▲ below admin | — | — | — | — | — | ✓ view |
| M15 Security | ✓ | ✓ | — | — | — | ✓ | — | ✓ view |

## 16.5 Cross-module event flow

The dependencies that must not be broken:

```
Tenant provisioned (M2)
  → subscription created (M3) → subscription_event → MRR recomputed (M1)
  → billing account + first invoice (M4)
  → subdomain registered + certificate (M5)
  → license issued if enterprise (M6)
  → feature entitlements resolved (M7)
  → welcome broadcast (M13)
  → audit entry (M10)

Invoice overdue (M4)
  → dunning advances → tenant status past_due → suspended (M2)
  → attention item (M1) → notification (M13) → possibly a ticket (M9)

Payment received (M4)
  → invoice paid → dunning recovered → tenant reactivated (M2)
  → subscription active (M3) → MRR event (M1) → receipt (M13)

Plan changed (M3)
  → proration invoice (M4) → entitlements recomputed (M7)
  → quotas updated (M3) → tenant notified (M13) → audit (M10)

Incident declared (M11)
  → affected tenants computed → targeted broadcast (M13)
  → status page update → tickets auto-linked (M9) → post-mortem task

Operator acts anywhere
  → withPlatformAudit (M10) → anomaly rules (M15) → alerts (M11/M13)
```

Every arrow above is a tested integration, not a hope. The acceptance gate (§16.7) exercises each
chain end to end.

## 16.6 Delivery phases

Six shippable increments. Each ends with a console that is genuinely usable for the work it covers.

| Phase | Scope | Migrations | Outcome |
|---|---|---|---|
| **SA-1 Foundation** | `platform` schema, operators, roles, MFA, sessions, audit wrapper, console shell (sidebar, ⌘K, list/detail shells, states) | P1, P11, P15 | Vendor staff sign in with MFA; every action is audited. Nothing else works yet, but the security spine exists. |
| **SA-2 Tenant control** | Tenant list + detail (12 tabs), provisioning wizard, lifecycle, jobs, notes, access logs, impersonation | P3 | Onboarding and support can operate. Replaces the current `/schools` page. |
| **SA-3 Commerce** | Plans, prices, features, quotas, coupons, subscriptions, proration, MRR events, invoices, payments, tax, dunning, credit notes | P4, P5 | The business can bill. The largest and riskiest phase — do not compress it. |
| **SA-4 Platform ops** | Domains, licenses, feature flags, platform settings, providers, maintenance mode | P6, P7, P8, P9 | White-label go-live, progressive delivery, provider failover. |
| **SA-5 Operations** | Support desk, SLA, KB, monitoring, incidents, alerts, on-call, broadcasts, delivery log | P10, P12, P14 | The vendor can run and support the platform properly. |
| **SA-6 Insight & hardening** | Dashboard widgets, metric rollups, report library and builder, schedules, API keys, rate limits, IP rules, containment | P2, P13, P16 | Board-level visibility and the full security posture. |

Dashboard (M1) is deliberately **last**: it is a consumer of every other module, and building it
first produces a screen full of placeholder numbers that nobody trusts.

### Effort estimate

| Phase | Estimate (1 senior full-stack engineer) |
|---|---|
| SA-1 Foundation | 12–15 days |
| SA-2 Tenant control | 15–18 days |
| SA-3 Commerce | 30–35 days |
| SA-4 Platform ops | 20–24 days |
| SA-5 Operations | 25–30 days |
| SA-6 Insight & hardening | 18–22 days |
| Console design system (shells, tables, matrix, builders) | 12–15 days |
| Guard scripts, contract tests, integration chains | 8–10 days |
| **Total** | **140–169 working days** — ~28–34 weeks solo, ~15–18 weeks with two engineers, ~11–13 weeks with three on SA-3/SA-4/SA-5 in parallel after SA-1 and SA-2 land. |

This is a second product, not a screen. Sizing it honestly up front is the difference between
shipping it and abandoning it half-built.

## 16.7 Acceptance gate

Ship-blocking. Grouped by risk rather than by module, because that is how it will actually fail.

**Isolation (the one that ends the company if it breaks)**
- [ ] A tenant-authenticated session cannot read any `platform.*` table via PostgREST, an RPC, or a crafted query — tested as an ordinary user, a school admin, and a tenant API token.
- [ ] `authenticated` has no `usage` grant on the `platform` schema.
- [ ] Every `platform.*` table has RLS **enabled and forced**, a policy per operation, and `with check` on writes — asserted in CI.
- [ ] Every `security definer` function sets `search_path` — asserted in CI.
- [ ] The tenant leak test (foundation §02) still passes for all `public.*` tables after the platform migrations.

**Money**
- [ ] Invoice numbers are gapless per series per financial year under 50 concurrent issuers.
- [ ] An issued invoice cannot be modified by any path; corrections require a credit note.
- [ ] GST computes correctly for intra-state, inter-state and export, against hand-worked examples.
- [ ] Proration matches hand calculation to the paisa for upgrade, downgrade and cycle change, including across month boundaries and leap years.
- [ ] MRR from `subscription_events` equals MRR from active subscriptions, nightly, exactly.
- [ ] Dashboard revenue reconciles to the ledger to the paisa.
- [ ] A duplicated gateway webhook creates exactly one payment.
- [ ] Refunds above the operator's limit require a second approver.

**Destruction**
- [ ] Tenant deletion is delayed, previewed, cancellable, and requires the typed tenant code.
- [ ] Purge requires `owner` plus a second approver, and is blocked while unpaid invoices exist.
- [ ] Purging a tenant leaves its invoices and audit history intact and readable.
- [ ] Every bulk action over 100 tenants runs as a cancellable job with per-row results.

**Access**
- [ ] MFA is mandatory; high-assurance actions require fresh MFA within 15 minutes.
- [ ] `platform.can_do()` ≡ TypeScript `can()` for every module × action × role (contract test).
- [ ] No operator can grant a permission they do not hold.
- [ ] The last owner cannot be removed by any path.
- [ ] `containOperator` revokes sessions, keys and impersonations within one request cycle.
- [ ] Impersonation requires a reason, expires automatically, shows an undismissable banner in the tenant app, and every action inside carries its id.

**Truth**
- [ ] Every audit entry records actor, IP, UA, device, geo and a field-level diff; the hash chain verifies over 1M rows and detects an altered row.
- [ ] No audit row can be updated or deleted by any role.
- [ ] Every cross-tenant read is in `access_logs` with a reason for PII surfaces.
- [ ] Monitoring shows `unknown` rather than a fabricated number for anything we cannot measure; stopping the collector turns tiles `unknown`, not stale-green.
- [ ] Killing the metrics rollup shows a stale banner on the dashboard rather than zeros.

**Scale & resilience**
- [ ] Tenant list renders 5,000 rows with filters, grouping and sorting in < 400 ms server time.
- [ ] A 500,000-recipient broadcast and a 500,000-row export both complete without affecting console or tenant-app latency.
- [ ] Killing any worker mid-batch loses zero messages, jobs or runs; claimed rows return within 10 minutes.
- [ ] Provider failover (email, SMS) loses no messages.
- [ ] Console p95 TTFB < 400 ms and LCP < 1.5 s on the seeded 5,000-tenant dataset.

**Operability**
- [ ] Every cross-module chain in §16.5 is exercised end to end by an integration test.
- [ ] Maintenance mode makes the platform read-only within one request cycle and lifts automatically.
- [ ] The dead-man switch detects a cron job that never starts.
- [ ] An unacknowledged alert escalates.

## 16.8 Guard scripts (CI, every PR)

| Script | Asserts |
|---|---|
| `check-platform-rls.mjs` | RLS enabled + forced, policy per operation, `with check` on writes, for every `platform.*` table |
| `check-platform-grants.mjs` | `anon`/`authenticated` hold no privileges on `platform` |
| `check-search-path.mjs` | every `security definer` function pins `search_path` |
| `check-permissions.mjs` | `can()` ≡ `can_do()` across modules × actions × roles; every route has a guard |
| `check-audit-coverage.mjs` | every registered console action is wrapped by `withPlatformAudit` |
| `check-money.mjs` | every monetary column is `numeric(14,2)` with a sibling `currency`; no floats |
| `check-drift.mjs` | live schema matches the migration set (PostgREST column probing) |
| `check-bundle-secrets.mjs` | no service-role key or secret pattern in any client bundle |
| `check-invariants.mjs` | FK indexes, `timestamptz`, immutability triggers present |
| `platform-isolation.test.ts` | the tenant-cannot-reach-platform suite |
| `billing-reconciliation.test.ts` | ledger ↔ report ↔ dashboard agreement |

## 16.9 Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Platform tables built in `public` "for now" | a single RLS mistake exposes billing and every tenant | P1 lands first and creates the schema before any other platform table exists |
| Billing built without the immutability and numbering rules | statutory non-compliance, unauditable ledger, disputes | SA-3 is not compressed; the money acceptance criteria are ship-blocking |
| Impersonation shipped without the banner and audit | loss of customer trust, contractual breach | banner and audit are part of the same PR as the token minting; no partial delivery |
| Monitoring shows invented numbers | operators act on fiction during an incident | ADR-P5; `unknown` is a first-class state; the acceptance gate tests it explicitly |
| Console built as "one more page" in the tenant app | permission and branding confusion, shared bundle | separate route group, separate shell, separate design tokens, separate middleware branch |
| Dashboard built first | placeholder metrics nobody trusts, rework | M1 is scheduled last, deliberately |
| Operator identity conflated with tenant `profiles` | privilege confusion, RLS ambiguity | ADR-P2; identity spaces are disjoint and validated at invite |
| Scope creep into tenant modules | the console never finishes | anything a principal would use is out of scope, by definition |
| 73 tables reviewed as one PR | nothing gets reviewed properly | one migration per PR, in the P1–P16 order |

## 16.10 Immediate next actions

1. **Sign off the four architectural decisions that are expensive to reverse:** ADR-P1 (separate
   `platform` schema), ADR-P2 (operators are not `profiles`), ADR-P5 (monitoring measures only what
   is measurable), ADR-P7 (no synchronous destructive action).
2. **Land the guard scripts first** (§16.8). Several will immediately flag issues in the existing
   `public` schema — that list is the real starting backlog, and the scripts must exist before
   73 tables are added, not after.
3. **Build SA-1.** The `platform` schema, operators with MFA, the audit wrapper, and the console
   shell. Everything else depends on it, and it is the phase that makes the rest safe to build.
4. **Migrate the existing super admin.** The current `profiles.role='super_admin'` account becomes
   a `platform.operators` row with `role='owner'` in P1, and `/schools` redirects to `/tenants`.
