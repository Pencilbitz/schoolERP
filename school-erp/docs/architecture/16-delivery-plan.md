# 16 — Delivery Plan, Acceptance Gate & Phase Mapping

## 16.1 What "Foundation complete" means

The Foundation is done when a new module can be built **without inventing anything**: it declares
its pages, gets permissions, tables, RLS, audit, notifications, files, exports, search and
dashboard widgets from primitives that already exist and are already tested.

Concretely, the gate is the union of the acceptance criteria in §01–§15. This document turns
those into an ordered plan.

## 16.2 Migration plan

Each row is one migration plus its application code, shipped as one PR. Order is dependency-driven,
not preference-driven.

| # | Migration | Contents | Depends on | Doc |
|---|---|---|---|---|
| F1 | `0017_soft_delete.sql` | `deleted_at`/`deleted_by` on all business tables · partial unique indexes rebuilt to exclude deleted · `soft_delete()`/`restore_record()` with a table whitelist · RLS `and deleted_at is null` · recycle-bin policy | — | §10 |
| F2 | `0018_permission_scope.sql` | `can_create`/`can_delete`/`scope` on `role_permissions` · `role_scope_bindings` · `permission_scope()`, `scoped_section_ids()`, `scoped_student_ids()` · `role_templates` + items + 18 seeded roles · scope predicates added to student/staff/attendance policies | F1 | §04 |
| F3 | `0019_audit_versions.sql` | `record_versions` · audit immutability trigger · `withAudit` wired into `crud.ts`/`guardedAction` · `AuditTimeline` component | F1 | §10 |
| F4 | `0020_files.sql` | `file_folders`, `file_objects`, `file_access_logs` · 6 buckets + storage policies · quota trigger · `requestUpload`/`confirmUpload`/`getFileUrl` · `FileUploader` | F1, F2 | §13 |
| F5 | `0021_outbox.sql` | `notification_events`, `message_templates`, `message_outbox`, `message_deliveries`, `notification_preferences`, `message_campaigns` · `message-worker` Edge Function · email/SMS/push adapters · template editor | F2 | §09 |
| F6 | `0022_auth_hardening.sql` | `auth_policies`, `auth_attempts`, `mfa_recovery_codes`, `password_history` · `sessions_valid_from` · OTP + Google + TOTP flows · security settings screen | F5 (emails) | §03 |
| F7 | `0023_reports.sql` | `report_definitions`, `saved_reports`, `report_runs` · dataset registry · CSV/XLSX/PDF renderers · `report-render` Edge Function · `ExportButton` | F2, F4 | §11 |
| F8 | `0024_search_prefs.sql` | `saved_filters`, `recent_searches` · scope predicates added to `global_search` · `FilterPanel` · advanced search | F2 | §12 |
| F9 | `0025_dashboard.sql` | `dashboard_layouts`, `quick_actions`, `tasks`, `kpi_snapshots` · widget registry · 18 foundation widgets | F2 | §06 |
| F10 | `0026_quota_enforcement.sql` | `assert_quota()` · triggers on students/staff · storage and message credit checks · quota UI | F4, F5 | §02 |
| F11 | `0027_domains.sql` | `campuses` · `branches.campus_id` · `school_domains` · `tenant_backups` · `schools.status` lifecycle · `school_by_host()` · `provision_tenant()` · backup Edge Function | — | §02 |
| F12 | `0028_settings_registry.sql` | `setting_values` · `setting()` resolver · settings registry + generated screens · feature-toggle resolver and guards | F11 | §05 |
| F13 | `0029_rate_limit.sql` | `rate_limit_buckets` · `consume_rate_limit()` · middleware + action limiter · CSP headers · secret encryption via Vault | F6 | §15 |
| F14 | `0030_api_tokens.sql` | `api_tokens` · `api/v1` surface with role-bound JWTs · mobile BFF contracts | F2, F13 | §04.9 |

Parallelisation: F11/F12 (tenancy & settings) are independent of F1–F10 and can run on a second
track. F13's CSP and header work can land immediately. Everything else is serial on F1–F2.

### Migration hygiene (learned the hard way, 2026-08-01)

`create table if not exists` silently skips a table that exists in an older shape, so a replay
creates missing tables but never adds missing columns — and then dies on the first `create index`
touching a column that was never added. Every migration from `0017` onward therefore:

1. Declares tables with `create table if not exists`, **and**
2. Follows each with explicit `alter table … add column if not exists` for every column, **and**
3. Creates indexes only after the alters, **and**
4. Is verified by `scripts/check-drift.mjs` against the live schema before push.

```js
// scripts/check-drift.mjs — probes PostgREST for each expected column.
// GET /rest/v1/<table>?select=<col>&limit=0 → 200 = present, 400 = missing.
// Works without Docker or a DB password (Docker is not installed on this machine,
// so `supabase start` and `db diff` are unavailable).
```

## 16.3 Guard scripts (run in CI on every PR)

| Script | Asserts |
|---|---|
| `check-invariants.mjs` | I1–I12 from §00.4: `school_id` on every tenant table, `numeric(12,2)` money, `timestamptz`, RLS enabled, index on every FK |
| `check-rls.mjs` | every `public` table has RLS + `force`, ≥1 policy per operation, `with check` on all write policies, every `security definer` function sets `search_path` |
| `check-drift.mjs` | live schema matches the migration set |
| `check-permissions.mjs` | app `can()` ≡ DB `can_do()` for every page × action; every `PageKey` appears in `PERMISSION_MODULES`; every nav item's `page` exists |
| `check-bundles.mjs` | per-route-group JS budgets (§14.6) |
| `tenant-leak.test.ts` | tenant A sees 0 rows of tenant B in every table |
| `scope.test.ts` | teacher/parent/student scope predicates hold at the SQL level |

## 16.4 Foundation acceptance gate

Ship-blocking. Grouped by the brief's own sections.

**Multi-tenancy** — [ ] leak test green on every table · [ ] `provision_tenant()` atomic ·
[ ] host resolution for subdomain + custom domain · [ ] session frame explicit in every
session-scoped query · [ ] quota enforced in the database · [ ] suspension makes the app read-only ·
[ ] nightly backup restorable.

**Authentication** — [ ] six methods through one post-auth pipeline · [ ] lockout works and is
un-enumerable · [ ] trusted device skips MFA and dies on password change · [ ] sign-out-everywhere
is immediate · [ ] login history complete with reasons.

**RBAC** — [ ] `can()` ≡ `can_do()` contract test · [ ] scope proven at RLS level for teacher and
parent · [ ] matrix saves 62×7 with a diff and an audit row · [ ] no privilege escalation ·
[ ] 18 templates instantiate · [ ] API tokens run under RLS.

**Settings** — [ ] one query per request · [ ] registry complete (default + schema + label) ·
[ ] inheritance branch→campus→school→default · [ ] secrets never leave the server ·
[ ] feature toggle gates nav, route, action and API.

**Dashboard** — [ ] widget added by touching one feature file · [ ] unpermitted widgets never
fetched · [ ] one failure doesn't break the board · [ ] budgets met on a 5,000-student tenant.

**Design system & components** — [ ] zero raw hex outside tokens · [ ] any brand hue passes AA ·
[ ] 40 primitives with light/dark/compact coverage · [ ] every list uses `DataTable` · [ ] every
delete uses `DeleteDialog` · [ ] axe-core clean on the top 10 screens.

**Notifications** — [ ] `notify()` is the only send path · [ ] worker loses nothing on kill ·
[ ] 5,000-recipient campaign without latency impact · [ ] retry backoff observable · [ ] webhooks
idempotent · [ ] opt-out honoured for non-critical only.

**Audit** — [ ] every generated mutation audits · [ ] audit immutable even for admins ·
[ ] soft delete + restore round-trips · [ ] per-record history with field diffs · [ ] audit
failure doesn't fail business writes.

**Reports** — [ ] every list exports what's on screen · [ ] scope-filtered exports · [ ] 50k rows
async with signed URL · [ ] tenant letterhead on PDF · [ ] scheduled report delivered ·
[ ] builder cannot escape permissions.

**Search** — [ ] < 150 ms p95 at 10k students · [ ] scope-filtered · [ ] typo tolerance ·
[ ] saved filters shareable · [ ] fully keyboard operable.

**Files** — [ ] nothing reachable without a signed permission-checked URL · [ ] cross-tenant path
access impossible · [ ] resumable upload · [ ] quota enforced pre-write · [ ] versioning ·
[ ] confidential downloads logged.

**Performance** — [ ] Lighthouse budgets met on 4 key routes · [ ] bundle budgets enforced ·
[ ] `explain analyze` baselines with no seq scans on tenant tables · [ ] cache keys always carry
the tenant.

**Security** — [ ] RLS + `with check` everywhere · [ ] service key in 4 modules, 0 bundles ·
[ ] secrets encrypted at rest · [ ] CSP enforced · [ ] rate limits on every surface ·
[ ] XSS inert in app, PDF and email · [ ] webhook signatures verified.

## 16.5 Mapping to the 16-phase product roadmap

The Foundation is Phase 0. What each later phase inherits, and what it must add:

| Phase | Module | Inherits from Foundation | Adds |
|---|---|---|---|
| 1 | School setup | tenancy, settings, academics tables ✅ | remaining masters (already largely built: subjects ✅, timetable ✅, houses ✅, streams ✅, holidays ✅) |
| 2 | Admission | pipeline ✅, forms ✅, files, notifications, reports | admission tests, merit lists |
| 3 | SIS | files, audit, scope, search | `guardian_students` (scope depends on it), health, discipline, alumni |
| 4 | Attendance | scope, notifications, dashboard widgets | biometric/RFID ingest, period attendance |
| 5 | Fees | fee tables ✅, reports, notifications, payments | gateway reconciliation, dues ageing, refunds |
| 6 | Exams | scope, reports (PDF templates), audit | marks entry, grade scales, report cards |
| 7 | Communication | the whole notification engine | notice board, campaign analytics |
| 8 | Transport | files, notifications, settings | routes, GPS, stop-level fees |
| 9 | HR & Payroll | staff ✅, files, audit, reports | leave, payroll runs, statutory returns |
| 10 | Library | search, files, fines (fee engine) | catalogue, circulation |
| 11 | Store & canteen | files, reports, quotas | inventory, purchase, wallet |
| 12 | LMS | files, notifications, search | courses, assignments, live classes |
| 13 | Analytics | KPI snapshots, report builder, dashboard framework | cross-module warehouse views |
| 14 | Mobile APIs | `api_tokens` + `api/v1` (F14), RLS, notifications (push) | BFF endpoints, offline sync |
| 15 | AI | AI settings, audit, consent model | remark generation, timetable optimisation, default prediction |
| 16 | SaaS panel | `(super)` console ✅, plans ✅, usage ✅, backups | billing, invoicing, churn analytics, impersonation |

**The dependency that matters most:** Phase 3's `guardian_students` is required by the Foundation's
scope engine (F2). Its column contract is therefore fixed in §04.6 now, and Phase 3 must not
change it.

## 16.6 Effort estimate

| Step | Scope | Estimate (1 senior full-stack engineer) |
|---|---|---|
| F1 soft delete | 63 tables, index rebuilds, RLS edits | 3–4 days |
| F2 permission scope | schema + 18 templates + scope fns + policy edits + matrix UI | 6–8 days |
| F3 audit + versions | wrapper, timeline, immutability | 3–4 days |
| F4 files | buckets, policies, upload pipeline, manager UI | 6–8 days |
| F5 notifications | outbox, worker, 3 adapters, templates, campaigns | 8–10 days |
| F6 auth hardening | OTP, OAuth, TOTP, lockout, policy UI | 6–8 days |
| F7 reports | datasets, 3 renderers, builder, scheduler | 8–10 days |
| F8 search prefs | saved filters, advanced search, scope fix | 3–4 days |
| F9 dashboard | registry, layout, 18 widgets | 5–6 days |
| F10 quota | triggers, UI, error mapping | 2 days |
| F11 tenancy | campuses, domains, backups, provisioning | 5–6 days |
| F12 settings registry | resolver, generated screens, toggles | 5–6 days |
| F13 security | rate limit, CSP, secret encryption | 3–4 days |
| F14 API tokens | token auth, `api/v1` | 3–4 days |
| Design system completion | 13 primitives + tokens + a11y pass | 6–8 days |
| Guard scripts + tests | 7 scripts, leak/scope tests, CI | 4–5 days |
| **Total** | | **~76–95 working days** (15–19 weeks solo; 8–10 weeks with two engineers on the parallel tracks) |

## 16.7 Risk register

| Risk | Impact | Mitigation |
|---|---|---|
| Scope engine lands after Phases 3–5 have data | retrofitting row filters onto live data is error-prone and may expose data in the interim | F2 is second in the queue, ahead of everything except soft delete |
| RLS performance degrades with scope subqueries | slow lists on large tenants | `(select fn())` hoisting ✅, `explain analyze` baselines, materialised scope table above 20k students |
| Migration drift on the linked project | failed pushes, opaque errors | `check-drift.mjs` before every push; documented in §16.2 |
| 62-page permission matrix becomes unusable | admins mis-grant access | search, bulk toggles, groups, diff-before-save, effective-permission inspector |
| SMS/email cost overrun for a tenant | billing dispute | quota enforcement (F10), cost preview before send, credit alerts |
| Secrets remain plaintext | credential theft via a single RLS mistake | F13 encrypts; until then, `school_integrations` is admin-only ✅ and audited |
| Feature scope creep inside the Foundation | Phase 1 never starts | the gate in §16.4 is the definition of done; anything not on it is a later phase |

## 16.8 Deliverables index

Confirming the brief's 17-point template is covered for every section:

| Section | BR | Flow | Tables | Rel. | Idx | API | UI | Comp. | Valid. | Perm. | Notif. | Auto. | Audit | Edge | Err. | AC | Future |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 01 Architecture | ✓ | — | — | — | — | ✓ | — | ✓ | — | — | — | — | — | — | ✓ | ✓ | ✓ |
| 02 Multi-tenancy | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 03 Authentication | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 04 RBAC | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 05 Settings | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 06 Dashboard | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 07 Design system | ✓ | — | — | — | — | — | ✓ | ✓ | — | — | — | — | — | — | — | ✓ | ✓ |
| 08 Components | ✓ | — | — | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | ✓ | ✓ | ✓ |
| 09 Notifications | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 10 Audit | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 11 Reports | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 12 Search | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | — | ✓ | ✓ | ✓ | ✓ |
| 13 Files | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| 14 Performance | ✓ | — | — | — | ✓ | ✓ | — | — | — | — | — | ✓ | — | ✓ | — | ✓ | ✓ |
| 15 Security | ✓ | — | ✓ | — | ✓ | ✓ | — | — | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

Dashes mark dimensions that do not apply to a cross-cutting concern (a design system has no
database tables; performance has no user flow). Everything applicable is covered.

## 16.9 Immediate next actions

1. Review and sign off this blueprint — particularly ADR-04 (scope enum over ABAC), ADR-05
   (outbox), ADR-08 (branch is not a tenancy axis) and the 18-role catalogue, since they are
   expensive to reverse later.
2. Land the guard scripts (§16.3) **first** — they will immediately flag existing violations in
   the 63 tables already shipped, and that list is the real starting backlog.
3. Start F1 (`0017_soft_delete.sql`), because every later migration's indexes and policies depend
   on the `deleted_at` convention.
