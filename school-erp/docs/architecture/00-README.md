# Edu Orbiq ERP — Enterprise Foundation Blueprint

> **Status:** Design document. No code in this set is speculative — every "Built" claim is
> verified against `supabase/migrations/*.sql` and `src/**` as of **2026-08-01**.
> **Audience:** architects, backend, frontend, DB, QA, and the product owner.
> **Rule:** nothing in Phases 1–16 gets built until the Foundation acceptance gate (§16) is green.

---

## 0.1 What this document set is

The Foundation is the layer every future module (admissions, fees, exams, transport, HR,
library, LMS, analytics, mobile, AI) *sits on top of and is forbidden from re-inventing*.
If a module needs a table, a permission, a notification, an audit entry, an export or a
file upload, it uses the Foundation primitives defined here or the design is rejected in review.

| # | Document | Covers |
|---|----------|--------|
| 00 | **This file** | Executive summary, current-state audit, invariants, gap register, delivery order |
| 01 | [Project Architecture](01-project-architecture.md) | Folder structure, layering rules, dependency direction, naming |
| 02 | [Multi-Tenant Architecture](02-multi-tenancy.md) | Tenant / campus / branch / session, subdomain, custom domain, branding, subscription, backup |
| 03 | [Authentication](03-authentication.md) | Email, phone, OTP, Google, reset, 2FA, remember-device, sessions, login history |
| 04 | [RBAC](04-rbac.md) | Dynamic permission engine, 18 roles, matrix, groups, menu/API permission |
| 05 | [Global Settings](05-global-settings.md) | All 24 settings domains, storage model, resolution order, cache |
| 06 | [Dashboard Framework](06-dashboard-framework.md) | Widget registry, layout persistence, KPI engine, quick actions |
| 07 | [Design System](07-design-system.md) | Tokens, typography, colour, spacing, motion, every primitive |
| 08 | [Reusable Components](08-component-library.md) | 40+ components with props contracts and ownership |
| 09 | [Notification Engine](09-notification-engine.md) | Channels, templates, scheduling, retry, delivery logs |
| 10 | [Audit System](10-audit-system.md) | Audit log, activity timeline, soft delete, restore, version history |
| 11 | [Reports Framework](11-reports-framework.md) | PDF/Excel/CSV/print, saved reports, report builder |
| 12 | [Search Engine](12-search-engine.md) | Global search, advanced search, saved filters, suggestions |
| 13 | [File Management](13-file-management.md) | Buckets, signed URLs, versioning, preview, quota |
| 14 | [Performance](14-performance.md) | RSC strategy, caching layers, pagination, virtualisation, optimistic UI |
| 15 | [Security](15-security.md) | JWT, RLS, rate limit, CSRF, XSS, encryption, secrets, threat model |
| 16 | [Delivery Plan & Acceptance](16-delivery-plan.md) | Migration order 0017→0030, acceptance gate, phase mapping |

Every module document follows the same 17-part deliverable template demanded by the brief:
Business Requirements · User Flow · Database Tables · Relations · Indexes · API Design ·
UI Layout · Component Breakdown · Validation · Permissions · Notifications · Automation ·
Audit Logs · Edge Cases · Error Handling · Acceptance Criteria · Future Enhancements.

---

## 0.2 Product framing

**Edu Orbiq ERP** is a multi-tenant SaaS for K-12 school groups. The buyer is a *trust or
group* that runs 1–40 schools; the daily users are 8–2,000 staff per tenant plus parents and
students. It is sold per-student per-year with plan tiers, so **metering and quota are
first-class**, not an afterthought.

Three design consequences that drive everything else:

1. **A tenant is never a filter — it is a boundary.** Isolation is enforced in the database
   (RLS), not in application code. Application checks exist only to produce good error
   messages and clean redirects.
2. **Schools configure, they do not customise.** Every school-specific behaviour is a row in
   a settings table or a JSONB key, never a code branch. Zero per-tenant forks.
3. **Everything a user does to a record is reconstructable.** Audit is written by the same
   server action that performs the mutation, in the same transaction path — not by a
   best-effort listener.

### Naming
The repo is `school-erp`; the product is **Edu Orbiq ERP**. Product name lives in
`school_settings.branding` (per-tenant white-label) and in a single
`src/lib/brand.ts` constant for the vendor-facing chrome. Do not hardcode either.

---

## 0.3 Current-state audit (verified 2026-08-01)

63 tables across 16 migrations. Legend: ✅ built · 🟡 partial · ⛔ missing.

### Tenancy & settings
| Capability | State | Evidence / gap |
|---|---|---|
| Tenant root (`schools`) | ✅ | `0001_foundation.sql` |
| Subdomain + reserved-host constraint | ✅ | `0010`, unique on `lower(subdomain)` |
| Custom domain | ⛔ | No `school_domains` table; no verification flow |
| Campus / branch | 🟡 | `branches` exists (`0003`) but is not a tenancy axis — not on RLS path, not in session |
| Academic year / session | ✅ | `academic_sessions`, `terms` |
| Timezone / locale / currency / week start | ✅ | `school_settings` (`0010`) |
| Theme + branding JSONB | ✅ | `school_settings.theme`, `.branding` |
| Feature toggles | 🟡 | `school_settings.features` column exists; **no resolver, no guard, no UI** |
| SMTP / SMS / gateway / WhatsApp creds | ✅ | `school_integrations` + redacted `school_integration_status` view |
| Secrets encrypted at rest | ⛔ | `secrets jsonb` is plaintext, protected only by RLS — see §15 |
| Subscription plans + tenant plan | ✅ | `subscription_plans`, `school_subscriptions` |
| Usage metering | ✅ | `tenant_usage`, `record_usage()`, `usage_remaining()` |
| Quota **enforcement** | ⛔ | Nothing calls `usage_remaining()` before a write |
| Tenant backup / export | ⛔ | Not designed |

### Authentication
| Capability | State | Evidence / gap |
|---|---|---|
| Email + password | ✅ | `(auth)/login`, `features/auth/actions.ts` |
| Forgot / reset password | ✅ | `(auth)/forgot-password`, `/reset-password` |
| Middleware session refresh + route contract | ✅ | `src/lib/supabase/middleware.ts` |
| Login history | ✅ | `login_history` + `record_login()` (`0011`) |
| Device registry | ✅ | `user_devices` + `touch_device()`, `revoke_device()` |
| Phone / OTP login | ⛔ | No provider config, no flow |
| Google OAuth | ⛔ | No callback route, no provider linking |
| 2FA (TOTP) | ⛔ | Supabase MFA unused; no enrolment UI |
| Remember device (skip 2FA) | ⛔ | Depends on 2FA |
| Active session list + remote sign-out | 🟡 | Devices listed; no `auth.sessions` revoke path |
| Password policy / lockout | ⛔ | No attempt counter, no lockout |

### RBAC
| Capability | State | Evidence / gap |
|---|---|---|
| Roles per tenant | ✅ | `roles`, `role_permissions` |
| 5 actions: view/edit/approve/export/print | ✅ | `0014`, mirrored in `src/lib/auth/permissions.ts` |
| DB gate `can_do()` mirroring app `can()` | ✅ | `0014_rbac.sql` |
| Permission groups (templates) | ✅ | `permission_groups`, `apply_permission_group()` |
| Menu permission | ✅ | `PRIMARY_NAV` items carry `page` |
| 22 page keys | 🟡 | Covers built modules only; needs ~60 for the full ERP |
| Role catalogue (18 named roles) | ⛔ | Only coarse `profiles.role` (6 values) + free-form tenant roles |
| Scope/data-level rules (own class, own children) | ⛔ | No row-scoping dimension at all — **highest-risk gap** |
| API permission (service tokens) | ⛔ | Not designed |
| `delete` as a distinct action | ⛔ | Folded into `edit` |

### Cross-cutting
| Capability | State | Evidence / gap |
|---|---|---|
| Audit log + activity log | ✅ | `audit_logs`, `activity_logs`, `log_audit()`, `log_activity()` |
| Audit written on every mutation | 🟡 | Helper exists (`src/lib/audit.ts`); not wired into `crud.ts` factory |
| Soft delete / restore / version history | ⛔ | No `deleted_at` convention; `action='restore'` accepted but unreachable |
| In-app notifications + bell | ✅ | `notifications`, `notify_users()`, `notify_role()`, `notification-bell.tsx` |
| Email / SMS / push **delivery** | ⛔ | No outbox, no worker, no templates, no logs. FCM config only |
| Global search | ✅ | `global_search()` RPC, trigram indexes, `global-search.tsx` |
| Saved filters / recent / suggestions | ⛔ | Not designed |
| Reports / export | ⛔ | `export` permission exists but nothing implements it |
| File management | ⛔ | No buckets, no uploader, no signed-URL helper |
| Dashboard widget framework | ⛔ | `dashboard/page.tsx` is hand-built |
| DataTable / shared UI kit | 🟡 | `data-table.tsx`, `record-manager.tsx`, `form-fields.tsx`, `states.tsx` exist; no FilterPanel, ImportWizard, FileUploader, AuditTimeline |
| Rate limiting | ⛔ | None |
| Design tokens as a system | 🟡 | Tailwind v4 + shadcn defaults; no documented token contract |

**Headline:** the *tenant, permission, audit, notification and search* skeletons are real and
good. What is missing is (a) **data-level scoping**, (b) **outbound delivery**, (c) **files**,
(d) **reports/export**, (e) **soft delete + versioning**, (f) **quota enforcement**,
(g) **auth breadth (OTP/OAuth/2FA)**, (h) **secret encryption**, (i) **rate limiting**.
Those nine items *are* the remaining Foundation scope.

---

## 0.4 Non-negotiable invariants

These are review gates. A PR that violates one does not merge.

| # | Invariant | Enforced by |
|---|---|---|
| I1 | Every tenant table has `school_id uuid not null references schools(id) on delete cascade` | `scripts/check-invariants.mjs` (§16) |
| I2 | Every tenant table has RLS enabled and at least one policy | invariant script |
| I3 | `school_id` is **never** accepted from a client payload — it comes from `getSession()` | code review + Zod schemas omit it |
| I4 | Every mutation goes through a server action wrapped by `guardedAction`/`crud.ts` | lint rule: no direct `supabase.from().insert()` in components |
| I5 | Every write-mutation emits an audit row | `withAudit` wrapper (§10) |
| I6 | App-side `can()` and DB-side `can_do()` agree on every page/action | contract test (§16) |
| I7 | Money is `numeric(12,2)`, never float | invariant script |
| I8 | Timestamps are `timestamptz`; dates that are calendar-only are `date` | invariant script |
| I9 | No secret is readable by a non-admin role, ever | RLS on `school_integrations` + `pgsodium`/Vault (§15) |
| I10 | Every list endpoint is paginated; no unbounded `select *` on a tenant table | code review |
| I11 | RLS helper functions are called as `(select fn())` so Postgres hoists them to an InitPlan | already the convention in `0001` |
| I12 | Destructive UI actions require typed confirmation (`ConfirmDialog` with `requirePhrase`) | component contract |

---

## 0.5 Architectural decisions (ADR summary)

| ID | Decision | Rationale | Rejected alternative |
|---|---|---|---|
| ADR-01 | **Shared schema, `school_id` + RLS** | 1 migration set, cheap tenant creation, Supabase-native | Schema-per-tenant (migration fan-out, connection bloat); DB-per-tenant (cost) |
| ADR-02 | **Server Actions as the only write path** | One place for authz + validation + audit; no REST surface to secure twice | tRPC / route handlers per entity |
| ADR-03 | **RSC for reads, TanStack Query only for interactive islands** | Avoids double-fetching; keeps tenant filtering server-side | Full client-side data layer |
| ADR-04 | **Permission model = page × action, plus a scope dimension** | Matches the reference ERP's mental model; scope adds the missing row-level axis | Full ABAC policy engine (too slow to author, hard to explain to a principal) |
| ADR-05 | **Outbound messaging via a DB outbox + Edge Function worker** | Survives restarts, gives retry/backoff and a delivery log for free | Fire-and-forget in the request path |
| ADR-06 | **Soft delete via `deleted_at` + partial indexes, not a bin table** | Restore is trivial; FKs stay valid | Separate `*_deleted` tables |
| ADR-07 | **Settings = typed rows for hot keys, JSONB for long tails** | Hot keys get constraints and indexes; long tails need no migration | All-JSONB (no constraints) / all-columns (migration churn) |
| ADR-08 | **Branch is an org unit, not a tenancy axis** | Keeps RLS to one predicate; branch is a scope filter on top | Branch as second RLS key (doubles policy complexity) |
| ADR-09 | **Reports render server-side in an Edge Function** | Consistent PDF output, no client font/layout drift, works for scheduled reports | Client-side jsPDF |
| ADR-10 | **Search = Postgres trigram now, external index later** | 63 tables of tenant data; pg_trgm handles <5M rows/tenant comfortably | Meilisearch/Typesense from day one |

---

## 0.6 Delivery order for the remaining Foundation

Phase 0 completion, in dependency order. Each row is one migration + one PR.

| Step | Migration | Scope | Blocks |
|---|---|---|---|
| F1 | `0017_soft_delete.sql` | `deleted_at` convention, partial unique indexes, `restore_record()`, RLS excludes deleted | Audit restore, everything downstream |
| F2 | `0018_permission_scope.sql` | `role_permissions.scope`, `permission_scope()`, subject/class/child bindings | Teacher & parent portals (Phase 3+) |
| F3 | `0019_audit_versions.sql` | `record_versions`, `withAudit` wiring, `AuditTimeline` | Compliance |
| F4 | `0020_files.sql` | `file_objects`, `file_versions`, buckets, signed-URL RPC, quota trigger | Admissions docs, student photos, LMS |
| F5 | `0021_outbox.sql` | `message_templates`, `message_outbox`, `message_deliveries`, worker | Fees reminders, exam results |
| F6 | `0022_auth_hardening.sql` | login attempts, lockout, trusted devices, 2FA enrolment mirror | Security sign-off |
| F7 | `0023_reports.sql` | `report_definitions`, `saved_reports`, `report_runs` | Analytics (Phase 13) |
| F8 | `0024_search_prefs.sql` | `saved_filters`, `recent_searches` | UX polish |
| F9 | `0025_dashboard.sql` | `dashboard_layouts`, widget registry | Role dashboards |
| F10 | `0026_quota_enforcement.sql` | `assert_quota()` triggers on students/staff/storage/SMS | Billing integrity |
| F11 | `0027_domains.sql` | `school_domains` + verification | White-label go-live |
| F12 | `0028_rate_limit.sql` | `rate_limit_buckets` + `consume_rate_limit()` | Public endpoints |

Ship F1–F3 first: they retroactively change how every existing table behaves, and doing them
after Phase 1–5 data exists means a data migration instead of a schema migration.

---

## 0.7 How to read the module docs

Each doc's **Database Tables** section gives runnable DDL in the house style already used by
`0010`–`0015`: `create table if not exists`, `drop policy if exists` before `create policy`,
`touch_updated_at` triggers, comments on non-obvious columns.

⚠️ **Migration drift warning (learned 2026-08-01):** `create table if not exists` silently
skips a table that already exists in an older shape, so a replay creates missing tables but
never adds missing columns and then dies on the first `create index` touching one. Every new
migration in this plan therefore pairs each `create table if not exists` with explicit
`alter table … add column if not exists` statements for columns added after the table's first
release. See §16 for the drift-check script.
