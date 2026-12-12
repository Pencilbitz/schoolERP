# 18 — Consolidated Data Model & Delivery Plan

> This document is the build order. Documents 01–17 specify *what* each module is; this one says what
> the database looks like when they are all present, what order the migrations run in, what the
> permission matrix actually contains, what CI must enforce, and what "done" means.
>
> It supersedes `16-delivery-plan.md` F2 for the identity slice.

---

## 18.1 Purpose and reading order

| If you are… | Read |
|---|---|
| Deciding whether to fund this | §18.7 effort · §18.10 risks · §18.11 acceptance gate |
| Writing the first migration | §18.2 conventions · §18.4 I1 · §18.9 cutover |
| Implementing a module | its own document, then §18.3 for the tables it touches |
| Reviewing a PR | §18.6 CI guards · §18.2 the common column contract |
| Auditing the result | §18.5 permission matrix · §18.11 acceptance gate |

---

## 18.2 Schema conventions

**Two schemas.** `public` keeps business data (students, staff, fees, attendance). `iam` holds
identity infrastructure: resources, grants, sessions, audit, org tree. The split is not cosmetic —
it lets `iam` be granted, revoked, backed up and reasoned about as a unit, and it makes
`search_path` mistakes visible rather than silent.

**What goes where.** A table goes in `iam` if the permission engine reads it to make a decision, or
if it exists only to record who did what. A table goes in `public` if it is a thing a school has.
`staff` therefore stays in `public` (it is an HR record) while `iam.effective_permissions` does not.
Where a module document declares `public.hr_*` or `public.employee_*` tables (M9, M11, M12, M13),
that is deliberate: shifts and documents are HR data, not identity infrastructure.

**Every tenant table carries:**

```sql
school_id    uuid not null references public.schools(id) on delete cascade,
created_at   timestamptz not null default now(),
created_by   uuid references public.profiles(id),
updated_at   timestamptz not null default now(),
updated_by   uuid references public.profiles(id),
deleted_at   timestamptz,                      -- F1 soft delete
deleted_by   uuid references public.profiles(id)
```

with `updated_at` maintained by a shared trigger, never by the application.

**Naming.** `snake_case`; tables plural; join tables `a_b`; boolean columns read as assertions
(`is_active`, `requires_reason`); timestamps `*_at`; dates `*_on`; foreign keys `*_id`; enums are
`text` + `check` rather than Postgres enum types, because adding a value to a PG enum inside a
transaction that also uses it is a known operational trap and dropping one is impossible.

**Every function** is `security definer` with `set search_path = ''` and fully-qualified names. Every
RLS policy wraps function calls in `(select …)` so Postgres hoists them into a once-per-query
InitPlan rather than evaluating per row.

**Effective dating.** Anything with history uses `(valid_from, valid_to)` with `valid_to` null for
open, plus an exclusion constraint preventing overlap:

```sql
constraint no_overlap exclude using gist (
  staff_id with =,
  daterange(effective_from, effective_to, '[)') with &&
)
```

Five tables use this shape: `staff_placements`, `iam.role_assignments`, `iam.org_unit_history`,
`hr_shift_assignments`, `iam.multi_school_access`. Getting it right once and copying is the point.

---

## 18.3 Consolidated table inventory

**94 tables**: 12 extended, 82 new. Counted here because "a few new tables" is how a six-month
project gets estimated at six weeks.

### 18.3.1 Extended existing tables

| Table | Module | Change |
|---|---|---|
| `public.staff` | M1 | +24 columns incl. `profile_id` (ADR-I4), `org_unit_id`, `lifecycle_status`, `reports_to_id`, `grade_id`, `search_tsv`, soft delete |
| `public.profiles` | M2 | +21 columns incl. `account_status`, `username`, `permission_version` (ADR-I9), lockout fields, `merged_into_id` |
| `public.roles` | M3 | → `iam.roles`; +`code`, `kind`, `category`, `priority`, `max_holders`, `template_id` |
| `public.departments` | M11 | → `iam.org_units` (`type='department'`) |
| `public.designations` | M11 | +`grade_id`, `level`, `headcount_cap`, `default_role_id` |
| `public.audit_logs` | M15 | → `iam.audit_log`, partitioned, hash-chained |
| `public.activity_logs` | M15 | → `iam.audit_read_log` where read-related |
| `public.login_history` | M6 | → `iam.auth_attempts` |
| `public.user_devices` | M7 | → `iam.trusted_devices` |
| `public.students` | M4 | +scope columns (`branch_id` already present; +`assigned_teacher_id`) |
| `public.classes`, `public.sections` | M4 | +`org_unit_id` for scope resolution |
| `public.school_integrations` | M8 | `secrets` → encrypted (`pgsodium`/Vault); plaintext today |

### 18.3.2 New tables by module

| Module | Tables | Count |
|---|---|---|
| **M1 Employee** | `staff_service_periods` `staff_placements` `staff_status_history` `staff_addresses` `staff_emergency_contacts` `staff_qualifications` `staff_experiences` `staff_skills` `hr_skills` `staff_tags` `hr_tags` `staff_notes` `staff_assets` `hr_grades` `hr_employment_types` `staff_import_batches` `staff_import_rows` | 17 |
| **M2 Users** | `iam.invitations` `iam.user_aliases` `iam.account_events` `iam.impersonations` `iam.user_import_batches` `iam.user_import_rows` `iam.merge_requests` | 7 |
| **M3 Roles** | `iam.roles` `iam.role_templates` `iam.role_template_grants` `iam.role_assignments` `iam.delegations` `iam.role_change_log` | 6 |
| **M4 Permissions** | `iam.resources` `iam.role_grants` `iam.user_grants` `iam.scope_bindings` `iam.effective_permissions` `iam.permission_compile_queue` `iam.sod_rules` `iam.multi_school_access` | 8 |
| **M5/M11 Org** | `iam.org_units` `iam.org_closure` `iam.org_unit_history` `iam.org_type_rules` `iam.org_restructure_batches` `public.org_unit_settings` `public.org_unit_drift_log` `public.staff_allocations` | 8 |
| **M6 Auth** | `iam.auth_policies` `iam.auth_attempts` `iam.otp_challenges` `iam.oauth_identities` `iam.mfa_factors` `iam.recovery_codes` `iam.password_history` `iam.password_reset_tokens` | 8 |
| **M7 Sessions** | `iam.sessions` `iam.session_events` `iam.trusted_devices` `iam.revocation_queue` | 4 |
| **M8 Security** | `iam.tenant_security_settings` `iam.ip_rules` `iam.rate_limit_rules` `iam.rate_limit_buckets` `iam.blocks` `iam.risk_signals` `iam.security_alerts` `iam.rollbacks` | 8 |
| **M9 Documents** | `document_types` `employee_documents` `employee_document_versions` `document_access_logs` `document_bulk_batches` | 5 |
| **M10 Approvals** | `iam.approval_rules` `iam.approval_rule_steps` `iam.approval_steps` `iam.approval_step_approvers` `iam.approval_requests` `iam.approval_events` `iam.approval_working_hours` `public.leave_types` | 8 |
| **M12 Shifts** | `hr_shifts` `hr_shift_breaks` `hr_shift_assignments` `hr_rotation_cycles` `hr_rotation_steps` `hr_roster_days` `hr_roster_exceptions` `hr_late_rules` `hr_overtime_rules` `holidays` `holiday_calendars` `holiday_calendar_units` | 12 |
| **M13 Devices** | `devices` `device_enrolments` `device_events` `device_sync_logs` `biometric_consents` `staff_credentials` | 6 |
| **M14 Notifications** | `iam.notification_events` `iam.notification_policy` `iam.notification_recipients_resolved` `iam.notification_suppressions` | 4 |
| **M15 Audit** | `iam.audit_events` `iam.audit_log` `iam.audit_sequence` `iam.audit_anchors` `iam.audit_read_log` `iam.audit_retention` `iam.audit_holds` `iam.audit_exports` `iam.audit_chain_checks` | 9 |
| **M16 Reports** | `iam.report_settings` `iam.report_runs` `iam.report_snapshots` `iam.report_views` `iam.report_schedules` `iam.access_reviews` `iam.access_review_items` | 7 |
| **M17 Dashboard** | `iam.dashboard_widget_settings` `iam.dashboard_role_layouts` `iam.dashboard_user_layouts` `iam.dashboard_dismissals` `iam.dashboard_metrics` | 5 |

### 18.3.3 The spine — six tables everything else hangs off

```
                      ┌──────────────────┐
                      │  public.schools  │  tenancy root (RLS key)
                      └────────┬─────────┘
             ┌─────────────────┼──────────────────┐
             ▼                 ▼                  ▼
   ┌──────────────────┐ ┌─────────────┐ ┌──────────────────┐
   │  iam.org_units   │ │public.staff │ │ public.profiles  │
   │  + org_closure   │◄┤ (HR record) ├─┤   (identity)     │
   │  trust▸school▸   │ │ profile_id  │ │ permission_ver   │
   │  campus▸branch▸  │ └──────┬──────┘ └────────┬─────────┘
   │  dept▸sub_dept   │        │                 │
   └────────┬─────────┘        │                 │
            │                  │        ┌────────▼──────────┐
            │                  │        │iam.role_assignments│
            │                  │        └────────┬──────────┘
            │                  │                 │
            │            ┌─────▼────────┐   ┌────▼──────┐
            └───────────►│iam.scope_    │   │ iam.roles │
                         │  bindings    │   └────┬──────┘
                         └──────────────┘        │
                                            ┌────▼───────────┐
   ┌──────────────┐                         │iam.role_grants │
   │iam.resources │◄────────────────────────┤  + user_grants │
   │ dotted tree  │                         └────┬───────────┘
   └──────────────┘                              │
                                     ┌───────────▼──────────────┐
                                     │iam.effective_permissions │ compiled (ADR-I6)
                                     │  read by every RLS policy│
                                     └──────────────────────────┘
```

Everything else in the 94 either feeds this, records what happened to it, or renders it.

---

## 18.4 Migrations I1 – I12

Twelve migrations, files `0017`–`0028`. Each is independently deployable, each has a stated rollback,
and none of I1–I5 changes application behaviour — that is what makes the cutover survivable.

| # | File | Contains | Depends on | Reversible |
|---|---|---|---|---|
| **I1** | `0017_iam_schema.sql` | `create schema iam`; shared triggers (`set_updated_at`, `deny_mutation`); `iam.resources` + seed of the full tree; the 12-action check; scope enum; `iam.current_school_id()`, `iam.scoped_org_units()`; grants and default privileges | — | ✅ drop schema |
| **I2** | `0018_iam_roles.sql` | `iam.roles` from `public.roles` (+view); `role_templates`; `role_grants`; **expand `role_permissions` → `role_grants`** against `module.page` nodes; `role_change_log` | I1 | ✅ view restores reads |
| **I3** | `0019_iam_compile.sql` | `role_assignments`; `user_grants`; `scope_bindings`; `effective_permissions`; `permission_compile_queue`; `iam.can()`; compile triggers; `permission_version` on `profiles`; **contract test fixture** | I2 | ⚠️ one-way for `profiles.permission_version` (additive, harmless) |
| **I4** | `0020_iam_scope.sql` | Scope columns on business tables (`students.assigned_teacher_id`, `classes.org_unit_id`, …); backfill from existing relationships; indexes | I3 | ✅ columns nullable |
| **I5** | `0021_iam_rls.sql` | Rewrite every existing RLS policy to `iam.can(resource, action, row)`; keep old predicates as `or` for one release behind a feature flag | I4 | ✅ flag flip |
| **I6** | `0022_iam_org.sql` | `org_units` + `org_closure` + `ltree` path + history; **migrate `departments`**; `org_type_rules`; move triggers; drift log; `staff_allocations` | I1 | ⚠️ departments view left behind |
| **I7** | `0023_hr_employee.sql` | `staff` extension incl. `profile_id`; **backfill `profile_id` by matching email, reporting unmatched**; the 17 M1 child tables; `hr_grades`; designation extension | I6 | ⚠️ backfill is data; re-runnable idempotently |
| **I8** | `0024_iam_identity.sql` | `profiles` extension; `invitations`; `user_aliases`; `account_events`; `impersonations`; `merge_requests`; import tables; `profiles.role` becomes trigger-derived | I3, I7 | ⚠️ |
| **I9** | `0025_iam_auth.sql` | `auth_policies`; `auth_attempts` (from `login_history`); `otp_challenges`; `oauth_identities`; `mfa_factors`; `recovery_codes`; `password_history`; `password_reset_tokens`; `sessions`; `session_events`; `trusted_devices`; `revocation_queue` | I8 | ⚠️ |
| **I10** | `0026_iam_security.sql` | `tenant_security_settings`; `ip_rules`; rate limit tables; `blocks`; `risk_signals`; `security_alerts`; `rollbacks`; **encrypt `school_integrations.secrets`** | I9 | ⚠️ encryption is one-way |
| **I11** | `0027_iam_audit.sql` | `audit_events` registry + seed; **partitioned `audit_log`** + 3 months of partitions; `audit_sequence`; `audit_anchors`; `audit_read_log`; retention/holds/exports; `iam.write_audit()`; immutability triggers and revokes; **migrate `public.audit_logs`** into the first partition | I1 | ⛔ one-way (by design — you cannot un-seal an audit chain) |
| **I12** | `0028_iam_operate.sql` | Approvals (8); shifts (12); devices (6); documents (5); notifications (4); reports (7); dashboard (5); `pg_cron` jobs | I11 | ✅ mostly additive |

**Dependency graph:**

```
I1 ─┬─> I2 ─> I3 ─> I4 ─> I5
    ├─> I6 ─> I7 ──────────┐
    └─> I11 ─> I12         │
                 I3 + I7 ─> I8 ─> I9 ─> I10
```

I1, I6 and I11 can run the same day. I5 is the only one that changes what users can see, and it is
gated behind a flag so the flip is a config change, not a deploy.

**The three migrations that will hurt**, stated plainly:

1. **I3's compile trigger.** Every write to a role, grant, assignment or binding enqueues a recompile.
   Get the trigger set wrong and either permissions go stale (silent, dangerous) or every role edit
   locks the tenant (loud, survivable). Build it loud: recompile synchronously in I-1, move to the
   queue only once the contract test is green.
2. **I7's `profile_id` backfill.** Existing `staff` rows join to `profiles` by a *synthesized email
   convention*. Some will not match: duplicates, changed emails, staff who never had a login. The
   migration must **report** unmatched rows into `staff_import_rows` for human resolution, never
   guess. Expect 5–15% unmatched in a real tenant.
3. **I11's audit migration.** Existing `audit_logs` rows have no sequence and no hash. They are
   imported into a `legacy` partition with `seq` assigned in `created_at` order and
   `prev_hash = null` for the first, and the chain **starts** at the migration boundary with an
   anchor recording that everything before it is unverifiable. Pretending old rows are chained would
   be a lie told by the integrity report.

---

## 18.5 The permission model, concretely

### 18.5.1 The 12 actions

`view` · `create` · `edit` · `delete` · `approve` · `reject` · `export` · `import` · `print` ·
`share` · `configure` · `invoke`

No thirteenth is added without an ADR. "Download" is `export`; "publish" is `configure`; "run" is
`invoke`; "assign" is `edit` on the assignment resource.

### 18.5.2 The resource tree (IAM slice)

```
iam
├── employees                      M1
│   ├── list · detail · create · lifecycle · import · export
│   ├── fields.{salary, identity_number, bank, medical, address, contact}
│   └── actions.{terminate, rehire, confirm, transfer}
├── users                          M2
│   ├── list · detail · invite · lifecycle · merge · impersonate
│   └── fields.{email, phone, last_login}
├── roles                          M3
│   ├── list · detail · create · assign · delegate · template
├── permissions                    M4
│   ├── matrix · grant · revoke · scope · simulate · sod
├── org                            M5/M11
│   ├── tree · unit · move · merge · head · settings · designation · grade
├── auth                           M6
│   ├── policy · mfa · oauth · password_policy · reset
├── sessions                       M7
│   ├── list · terminate · devices · impersonation
├── security                       M8
│   ├── settings · ip_rules · rate_limits · blocks · alerts · rollback · break_glass
├── documents                      M9
│   ├── list · upload · verify · download · types · bulk
├── approvals                      M10
│   ├── rules · requests · delegate · matrix
├── shifts                         M12
│   ├── patterns · assignments · roster · rotation · holidays
├── devices                        M13
│   ├── registry · enrolment · credentials · consent · sync
├── notifications                  M14
│   ├── policy · templates · suppressions
├── audit                          M15
│   ├── read · read_access · verify · export · configure · hold · revert
├── reports                        M16
│   ├── read · workforce · organisation · access_review · security
│   ├── compliance · statutory · configuration · schedule · configure
└── dashboard                      M17
    ├── view · configure · publish_layout
```

Plus the parallel non-IAM roots that already exist and are migrated in I2:
`students`, `admission`, `attendance`, `fees`, `academics`, `communication`, `settings`, `nav.*`,
`api.v1.*`.

**Wildcards.** `iam.employees.*` grants the subtree; `deny iam.employees.fields.salary` carves one
hole. That pair is the whole reason the tree exists.

### 18.5.3 Scope values

`all` · `trust` · `school` · `campus` · `branch` · `department` · `class` · `assigned` · `own` · `none`

Ordered narrowest-last for tie-breaking; `none` is only ever produced by a `deny`.

### 18.5.4 Role catalogue — the IAM columns

Eighteen roles ship as templates. The full matrix is 18 roles × ~120 IAM resources × 12 actions and
lives in `iam.role_template_grants` as data, not in this document as a table nobody can read. What
follows is the *shape* — the summary a reviewer can actually check:

| Role | Priority | Employees | Users | Roles | Permissions | Org | Security | Audit | Default scope |
|---|:--:|---|---|---|---|---|---|---|---|
| Super Admin | 0 | all | all | all | all | all | all | all | `all` (platform) |
| School Admin | 10 | all | all | all | all | all | all | all | `school` |
| Principal | 20 | view/edit/approve | view/lifecycle | view/assign | view/simulate | view/edit | view/alerts | read/export | `school` |
| Vice Principal | 25 | view/edit | view | view | view | view | — | read | `school` |
| HR Manager | 30 | all | invite/lifecycle | view/assign | view | view/edit | — | read | `school` |
| HR Officer | 35 | view/create/edit | invite | view | — | view | — | — | `school` |
| Head of Dept | 40 | view/edit | view | view | — | view | — | read | `department` |
| Exam Coordinator | 45 | view | — | — | — | view | — | — | `school` |
| Accountant | 45 | view (no salary) | — | — | — | view | — | — | `school` |
| Librarian | 50 | view | — | — | — | view | — | — | `school` |
| Teacher | 60 | view (self+dept) | — | — | — | view | — | own | `assigned` |
| Assistant Teacher | 65 | view (self) | — | — | — | view | — | own | `assigned` |
| Lab Assistant | 70 | view (self) | — | — | — | view | — | own | `own` |
| Office Staff | 70 | view (self) | — | — | — | view | — | own | `own` |
| Transport Incharge | 70 | view (self) | — | — | — | view | — | own | `own` |
| Support Staff | 80 | view (self) | — | — | — | — | — | own | `own` |
| Student | 90 | — | — | — | — | — | — | own | `own` |
| Guardian | 90 | — | — | — | — | — | — | own | `assigned` |

Read the last column carefully: **`own` is the default for eight of eighteen roles**, and today the
system has no row-level scope at all. That single column is the largest behavioural change in the
phase, and it is why I-2 is sequenced before I-3.

### 18.5.5 The canonical RLS policy

Every scoped table gets exactly this shape. Copy it; do not improvise:

```sql
create policy students_read on public.students
  for select using (
    school_id = (select iam.current_school_id())
    and (select iam.can('students.list', 'view'))
    and (
      (select iam.scope_of('students.list','view')) = 'all'
      or ((select iam.scope_of('students.list','view')) = 'branch'
          and branch_id = any ((select iam.scoped_branches())))
      or ((select iam.scope_of('students.list','view')) = 'class'
          and class_id  = any ((select iam.scoped_classes())))
      or ((select iam.scope_of('students.list','view')) = 'assigned'
          and assigned_teacher_id = (select auth.uid()))
      or ((select iam.scope_of('students.list','view')) = 'own'
          and owner_id = (select auth.uid()))
    )
  );
```

`scope_of()` and the `scoped_*()` array functions all read the compiled snapshot, so this policy is
four index lookups regardless of how baroque the grant set is. Without ADR-I6's compilation, the same
policy would resolve a tree walk per row.

---

## 18.6 CI guards

Six checks. Each exists because something specific went wrong or would go wrong silently.

**G1 — Authenticated route smoke test.** *(The one that would have caught both live crashes.)*

```
scripts/ci/smoke-authenticated.ts
  for each role fixture (super_admin, school_admin, principal, teacher):
    sign in via supabase-js → build the session cookie with @supabase/ssr createChunks
    for each route in the app router manifest:
      expect 200, 403 or 404 — never 500
      assert no "client-reference" or "not a Zod schema" in the response body
```

`tsc`, `next build` and `eslint` were all green while every `/console/*` route returned 500 and the
roles dialog threw on open. Both bugs were values crossing a `'use server'` / `'use client'`
boundary — a runtime-only failure class, reachable only behind auth. Nothing but an authenticated
request finds them.

**G2 — Module boundary lint.** Fail if a `'use server'` file exports a non-async binding, or if a
server component imports a value (not a type) from a `'use client'` module. This is G1's failure
class caught statically where it can be.

**G3 — Resource registry check.** Every `can()` / `requirePage()` / `guardedAction()` call site's
resource string must exist in the `iam.resources` seed. An unregistered path is a permission that
can never be granted, which reads at runtime as "the feature is broken for everyone but admins".

**G4 — Audit coverage check.** Every exported server action that writes must be wrapped in
`withAudit()` with a registered event key. Fails on both directions: an unaudited write, and a
registered event nothing emits.

**G5 — DB/TS contract test.** Generate a matrix of (role, resource, action, scope, row) tuples;
assert `iam.can()` in Postgres and `can()` in TypeScript agree on every one. ADR-I7 says the database
is the authority; this is what stops the mirror drifting.

**G6 — RLS presence test.** Every table in `public` and `iam` has RLS enabled and at least one
policy; every new table in a migration is asserted against an allowlist. A table shipped without RLS
in a shared-schema multi-tenant product is a cross-tenant leak, and it is the single easiest mistake
to make.

**G7 — Index-dependency check** (M16 §27.10). A report definition names the indexes it needs; CI
asserts they exist. Prevents a later migration silently turning a 200 ms report into a 40 s one.

---

## 18.7 Effort

One senior full-stack engineer, including schema, RLS, server actions, UI, tests and docs.

| Phase | Days | Largest line items |
|---|---:|---|
| **I-1 Spine** | 14–18 | Resource tree seed (3) · compile engine + triggers (5) · contract test G5 (3) |
| **I-2 Scope** | 16–20 | Scope columns + backfill (4) · **rewriting every RLS policy (6)** · role catalogue (3) · matrix UI (4) |
| **I-3 Employee** | 20–26 | Employee master + 17 child tables (7) · lifecycle state machine (3) · documents + storage (5) · org/designation/grade (4) · import (3) |
| **I-4 Identity** | 18–22 | Invitations (3) · lifecycle/merge (4) · password policy + history (3) · MFA/TOTP/OTP (5) · **session termination that actually terminates (3)** |
| **I-5 Guard** | 14–18 | IP rules (2) · rate limiting (3) · brute force + captcha (3) · risk signals (3) · alerts (2) · rollback (3) |
| **I-6 Operate** | 14–20 | Approvals engine (5) · shifts (3) · devices (2) · reports engine (4) · dashboard (3) |
| **Total** | **96–124** | ≈ 5–6 calendar months at a sustainable pace |

**The two line items most likely to be underestimated**, and why:

1. **I-2's RLS rewrite (6 days budgeted, plausibly 10).** It is not writing policies — it is
   discovering, for each of ~40 tables, which column scope resolves against, and being wrong about
   two of them. The failure mode is not a crash; it is a teacher seeing one class too many, found
   three weeks later.
2. **I-4's session termination (3 days budgeted, plausibly 6).** "Terminate session" is currently a
   no-op: the row is marked but Supabase's JWT stays valid until expiry. Making it real means a
   revocation list checked in middleware, `permission_version` propagation (ADR-I9), and deciding
   what happens to an in-flight request. It is a small feature with a large correctness surface.

**Excluded from the estimate:** the three foundation gaps (§18.8), which are prerequisites, not part
of this phase.

---

## 18.8 Foundation dependencies

Three things this phase depends on that **do not exist**, with what breaks without them:

| ID | Missing | Blocks | Estimate |
|---|---|---|---|
| **F1** | Soft delete convention (`deleted_at` + filtered policies) | M2 archive/restore assumes it; M1 lifecycle assumes it | 3–4 d |
| **F4** | File storage (Supabase Storage buckets, signed URLs, virus scan, quota) | **M9 entirely**; M15 exports; M16 exports; M1 photo/signature | 6–8 d |
| **F5** | Outbound delivery (email/SMS/push provider, templates, DLT registration) | **M14 entirely**; every "we email the user" in M1–M13; M16 scheduled delivery | 8–12 d |

**These are hard blocks, not soft ones.** M9 (Employee Documents) cannot ship without F4 — there is
nowhere to put a file. M14 cannot ship without F5 — in-app notifications work, but "your password was
changed" never reaches anyone who is not looking at the app, which is precisely the person who needs
it. F5 additionally requires **DLT sender and template registration** with Indian carriers, which is
a multi-week external process with a lead time no amount of engineering compresses. Start it on day
one of I-1, not on the day M14 is scheduled.

Recommended sequencing: F1 inside I-1 (it is small and everything wants it); **F5 registration
initiated at project start**; F4 before I-3; F5 implementation before I-6.

---

## 18.9 Cutover and rollback

**The principle:** no deploy in this phase changes what a user can see, except I-5's flag flip.

| Step | Action | Rollback |
|---|---|---|
| 1 | Deploy I1–I3. Compile runs; `iam.can()` exists but nothing calls it | Drop `iam` schema |
| 2 | **Shadow mode**: every existing permission check calls both the old path and `iam.can()`, uses the old answer, logs disagreements | Turn off logging |
| 3 | Run shadow for one week. Target: **zero** disagreements on a full week of real traffic | — |
| 4 | Deploy I4–I5 with `iam_rls_enabled = false` | No-op |
| 5 | Flip the flag per tenant, smallest first | Flip back — the old predicates are still in the policy as an `or` |
| 6 | After two weeks at 100%, remove the old predicates in a follow-up migration | Not reversible; by then it is proven |

**Shadow mode is the whole safety story.** A permission system cutover cannot be tested into
confidence with fixtures, because the interesting cases are the ones nobody thought to write a
fixture for. A week of real traffic answering both ways, with every disagreement logged, is the only
evidence that means anything. Budget 3 days inside I-1 for building it; it is not in the phase table
above and it should be.

**Non-reversible steps, listed so nobody is surprised:** I10's secret encryption, I11's audit chain
start, and step 6. Everything else can be walked back.

---

## 18.10 Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|:--:|:--:|---|
| R1 | Scope backfill maps a table to the wrong column; users see too much | Med | **Critical** | Shadow mode; per-table review with a named owner; G6 |
| R2 | Compiled permissions go stale; a revocation does not take effect | Med | **Critical** | Synchronous compile in I-1; `permission_version` in the session (ADR-I9); staleness alert |
| R3 | `profile_id` backfill mismatches; an employee is linked to the wrong login | Med | **Critical** | Never guess — report unmatched for human resolution; unique constraint; reconciliation report |
| R4 | F5 (DLT registration) not started early; M14 slips a month | **High** | High | Start registration in week 1 |
| R5 | The RLS rewrite regresses performance on large tables | Med | High | `(select …)` InitPlan pattern; compiled snapshot; p95 gate in the acceptance criteria |
| R6 | 94 tables is more than the team expected; scope is cut mid-phase | Med | High | Phase boundaries are usable products; cut a *phase*, never half a phase |
| R7 | Audit's transactional write (M15 FR-3) causes mutation failures under load | Low | Med | Load test I-1; the insert is a plain append to an unindexed-on-write path |
| R8 | Two role systems (`profiles.role` + assignments) coexist longer than one release | **High** | Med | Trigger-derived column; drop scheduled in I-4 with a CI check that nothing reads it |
| R9 | Break-glass impersonation is used routinely instead of exceptionally | Med | High | Time-boxed, reason-required, tenant-notified (ADR-I12); monthly usage report |
| R10 | Behind-auth 500s ship again | Med | Med | G1 |

R1, R2 and R3 are the three that can produce a *silent* wrong answer about who may see what. They
get the review time.

---

## 18.11 Acceptance gate

The phase is done when every one of these is demonstrably true. Not "implemented" — demonstrated,
with the test named.

**Correctness**
- [ ] A teacher's student list contains only their assigned classes. *(The headline defect. `rls_scope_teacher.test.sql`)*
- [ ] `iam.can()` and `can()` agree on a 10,000-tuple generated matrix. *(G5)*
- [ ] Shadow mode records zero disagreements over a full week of production traffic.
- [ ] Every table in `public` and `iam` has RLS enabled with ≥ 1 policy. *(G6)*
- [ ] Every `can()` call site references a registered resource. *(G3)*
- [ ] Every write action is audited with a registered event. *(G4)*
- [ ] Every gated route returns 200/403/404 — never 500 — for four role fixtures. *(G1)*

**Identity**
- [ ] An employee with no login exists; a login with no employee record exists; both are valid.
- [ ] `staff.profile_id` is unique, and every unmatched backfill row is listed for resolution.
- [ ] Terminating a session ends it within 60 seconds, verified by a request that then fails.
- [ ] Revoking a permission takes effect within 60 seconds without re-login. *(ADR-I9)*
- [ ] A delegation expires by itself at `valid_to` with no job intervention.
- [ ] An explicit `deny` beats an `allow` from any other subject, at every tree depth.
- [ ] `signIn()` resolves a tenant for a user whose school code is not typed — the lockout is fixed.

**Governance**
- [ ] `update`/`delete` on `iam.audit_log` fail for every application role.
- [ ] A row deleted by a superuser is detected by chain verification, naming the divergent sequence.
- [ ] An access review of 500 grants completes and every revoke decision produces a real M4 change.
- [ ] Break-glass access notifies the tenant's admins and expires on its own.
- [ ] `school_integrations.secrets` is encrypted at rest.
- [ ] No secret (password hash, TOTP secret, token, biometric template, full document number) appears
      in any audit row, export, log line or error response. *(Asserted by a scanning test.)*

**Performance**
- [ ] Permission check p95 < 5 ms.
- [ ] Student list (2,000 rows, scoped) p95 < 300 ms.
- [ ] Employee directory (2,000 staff) p95 < 500 ms.
- [ ] Audit explorer over 90 days at 5M rows p95 < 500 ms.
- [ ] Dashboard shell < 1 s; each widget < 2 s; 400 concurrent loads p95 < 2 s.
- [ ] Full permission recompile for a 5,000-user tenant < 30 s.

**Product**
- [ ] Every list screen meets the §0.9 UI contract (URL-backed filters, four distinct states, bulk
      bar, export, keyboard shortcuts).
- [ ] Every destructive action names its consequence and requires a reason where it affects another
      person's access.
- [ ] A new tenant reaches a working configuration through the setup checklist without support.

---

## 18.12 What is deliberately not in this phase

Stated so that "you didn't build X" has an answer:

| Not built | Why | Where it goes |
|---|---|---|
| Admission, Attendance, Fees, Examination | The brief excludes them explicitly | Their own phases; they register into this model |
| Payroll | Depends on shifts and attendance, both partially here | After Phase 4 |
| Attendance *calculation* from punches | M12/M13 build the master data and ingestion; deriving marks is attendance's job | Phase 4 |
| Custom report builder | Needs the report engine proven; free-text SQL is never an option | M16 FE-2 |
| Multi-school trust roll-up | The org tree supports it; the UI does not | M5 FE |
| SCIM / SAML / LDAP | Enterprise SSO beyond Google OAuth | M6 FE |
| Cross-tenant platform audit | Different governance plane | Super-admin set |

---

## 18.13 Open decisions

Four things this document does not decide, because they are the customer's or the team's call:

1. **Retention default for operational audit** — 2 years is assumed. Some boards want 3.
2. **Whether `own` scope for Support Staff includes their own salary field.** Legally yes; several
   schools ask for no. Currently modelled as configurable per tenant with a default of visible.
3. **MFA enforcement for teachers.** Enforced for admins in the plan; teachers are policy-optional.
   Enforcing it universally is a support-load decision, not an engineering one.
4. **Whether `profiles.role` is dropped in I-4 or kept one release longer.** Keeping it is safer and
   costs a permanent trigger; dropping it removes the second role system. Recommendation: drop in
   I-4, because two role systems is the defect R8 describes.
