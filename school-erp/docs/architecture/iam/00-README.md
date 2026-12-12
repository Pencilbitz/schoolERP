# Edu Orbiq ERP — Identity & Access Management

**Phase scope:** Identity, User Management, Employee Management, RBAC, Organization Hierarchy.
**Explicitly out of scope:** Admission, Attendance, Fees, Examination and every other business module.
This phase builds the *substrate* those modules stand on, not the modules.

**Status:** design complete — 19 documents, M1–M17 plus this index and the consolidated data
model. 94 tables, 12 migrations (I1–I12 → `0017`–`0028`), 6 delivery phases, 96–124 engineer-days.
Three foundation gaps block parts of it: **F1** soft delete, **F4** file storage (blocks M9),
**F5** outbound delivery (blocks M14). See `18-data-model-and-delivery.md` §18.8.

> Companion document sets:
> - `docs/architecture/` — the tenant-app foundation (multi-tenancy, auth, RBAC v1, settings, notifications, audit, search, files, performance, security)
> - `docs/architecture/super-admin/` — the vendor-side platform console
>
> This set supersedes `docs/architecture/04-rbac.md` §4.4–4.9 and `03-authentication.md` §3.5–3.9,
> which specified the *first* iteration of these systems. Where they disagree, this set wins and
> the older section is marked in §0.7.

---

## 0.1 Executive summary

The repo already has a working, honest RBAC system: per-tenant roles, a page × action matrix,
a database gate (`can_do()`) that mirrors the application gate (`can()`), permission group templates,
an audit trail and a login history. It is a good v1.

It is also **one-dimensional**. Every grant in the system answers exactly one question — *may this
role open this page and perform this action?* The brief in front of us asks eleven more questions:
may they see this **field**, press this **button**, open this **section**, read records in this
**branch**, this **department**, this **class**, records **assigned** to them, records they **own**.
None of those can be expressed today, and the most consequential of them is not a nicety:

> **A teacher currently sees every student in the school.** There is no row-scoping dimension
> anywhere in the schema. `04-rbac.md` recorded this as the foundation's highest-risk gap on
> 2026-08-01; it is still open, and it is the single most important thing this phase fixes.

The second structural finding is newer and was verified while writing this document:

> **`staff` and `profiles` are not connected.** There is no foreign key between the HR record and
> the login. The only thing that ties them is a *string convention* — `activateStaffLogins()`
> synthesizes `<username>@<school-code>.staff.local` as the auth email. Employee Management
> (Module 1) and User Accounts (Module 2) are, in the current schema, two unrelated systems that
> happen to describe the same person.

Everything in this phase follows from those two facts plus one design conviction: **eleven kinds of
permission do not need eleven permission systems.** §0.4 collapses them into one grant with four
coordinates. That is what makes the brief buildable rather than merely specifiable.

**Scale target:** thousands of tenants, millions of users. Permission resolution is therefore
*compiled*, not computed per request — see ADR-I6.

---

## 0.2 Where this sits in the roadmap

The project runs a fixed 16-phase plan. This brief is not one of those phases; it is a **completion
of Phase 0** plus a slice of Phase 9.

| Brief module | Roadmap home | Note |
|---|---|---|
| M2 User Accounts · M3 Roles · M4 Permissions · M5 Org hierarchy · M6 Auth · M7 Sessions · M8 Security · M14 Notifications · M15 Audit | **Phase 0 foundation** | Closes 7 of the 9 open Phase-0 gaps |
| M1 Employee Management · M9 Employee Documents · M11 Departments | **Phase 9 HR** (partly Phase 1) | The employee *master record*, not payroll |
| M10 Leave & Approval **Configuration** · M12 Shifts · M13 Biometric devices | **Phase 9 / Phase 4** | Read the brief's own word: *Configuration*. This phase builds the master data and the approval-routing engine. Leave *transactions* belong to Phase 9 and attendance *capture* to Phase 4 |
| M16 Reports · M17 Dashboard | Phase 0 (F7, F9) | IAM-scoped instances of the shared report and widget frameworks |

**Deliberate boundary.** M10/M12/M13 stop at configuration and mapping. Building leave balances,
accrual, attendance marks or device polling here would duplicate Phase 4 and Phase 9 and produce two
sources of truth for the same numbers. Each of those documents states its cut-line explicitly.

---

## 0.3 Current-state audit (verified 2026-08-02)

Legend: ✅ built · 🟡 partial · ⛔ missing. Every ✅ carries its evidence; every ⛔ is a real gap,
not a wish.

### Identity & user accounts

| Capability | State | Evidence / gap |
|---|---|---|
| Auth users (Supabase) | ✅ | `auth.users`, three creation paths |
| Profile per user | ✅ | `profiles` — id, school_id, role, role_id, full_name, email, phone, avatar_url, is_active |
| Email + password login | ✅ | `(auth)/login`, `features/auth/actions.ts` |
| Username login | ✅ | Synthesized `<username>@<code>.staff.local` |
| Forgot / reset password | ✅ | `(auth)/forgot-password`, `/reset-password` |
| Activate / deactivate user | ✅ | `setUserActive()`, `profiles.is_active`, checked at sign-in |
| Assign role to user | ✅ | `assignUserRole()` |
| Bulk staff login creation | ✅ | `activateStaffLogins()` — the "accounts" screen |
| **`staff` ↔ `profiles` link** | ⛔ | **No FK.** Joined only by a synthesized email string |
| Invite user + pending invitations | ⛔ | No invitation table, no token, no accept flow |
| Delete / archive / restore user | ⛔ | No soft delete anywhere (Phase-0 gap F1) |
| Merge users | ⛔ | Not designed |
| Login as user (impersonation) | ⛔ | Specified for the console (§super-admin M10), absent tenant-side |
| Force password change | ⛔ | No flag, no interceptor |
| Unlock account | ⛔ | Nothing locks, so nothing unlocks |
| Failed-login count on the user | 🟡 | `login_history` records failures; no counter, no threshold, no lockout |
| Last login on the user | 🟡 | Derivable from `login_history`; not denormalised, not indexed for it |
| Bulk import / export of users | ⛔ | Not designed |

### Employee record

| Capability | State | Evidence / gap |
|---|---|---|
| Staff master record | ✅ | `staff` (0004) — 24 columns |
| Personal: name, gender, dob, email, phone, photo | ✅ | On `staff` |
| Employee number | ✅ | `staff.employee_no` + partial unique index per tenant |
| Department, designation | 🟡 | FK **and** denormalised text (`department`, `designation`) "kept in sync by the app" — drift is unguarded |
| Documents | 🟡 | `staff.documents jsonb` holds *metadata only*. **No file storage exists** (Phase-0 gap F4) |
| Custom fields | ✅ | `custom_field_definitions` + `staff.custom_fields` |
| Date of joining | ✅ | `staff.date_of_joining` |
| Status | 🟡 | `active`/`inactive` only — no probation, notice, suspended, relieved, retired |
| **Branch / campus** | ⛔ | `branches` exists but `staff` has **no `branch_id`**. Not a tenancy axis, not in the session |
| Reporting manager | ⛔ | No column, no hierarchy |
| Relieving date, experience, qualification, skills | ⛔ | Not modelled |
| Blood group, emergency contact, address | 🟡 | Only via the free-form `details jsonb` — unqueryable, unvalidated |
| Signature, biometric ID, RFID, GPS | ⛔ | Not modelled |
| Shift, working hours, salary grade | ⛔ | Not modelled |
| Employee timeline / notes / tags / history | ⛔ | Not modelled |

### Roles & permissions

| Capability | State | Evidence / gap |
|---|---|---|
| Per-tenant roles | ✅ | `roles` — school_id, name, description, is_system |
| Page × action matrix | ✅ | `role_permissions` — 22 page keys × 5 actions |
| DB gate mirroring app gate | ✅ | `can_do()` (0014) ↔ `can()` (`lib/auth/permissions.ts`) |
| Permission group templates | ✅ | `permission_groups`, `permission_group_items`, `apply_permission_group()` |
| Menu permission | ✅ | `PRIMARY_NAV` items carry `page` |
| Roles editor UI | ✅ | `/settings/roles` — **was crashing; fixed 2026-08-02**, see §0.6 |
| Clone role | ⛔ | Not built |
| Role categories, priority, system/school/branch scoping | ⛔ | Only a boolean `is_system` |
| Temporary / delegated roles | ⛔ | No validity window, no delegation |
| Default role catalogue | ⛔ | Only the seeded "Administrator"; `04-rbac.md` specifies 18 named roles, none seeded |
| **Two coexisting role systems** | 🟡 | `profiles.role` (coarse 6-value enum, bypasses the matrix for `admin`) **and** `profiles.role_id` (the real matrix). `isAdminRole()` short-circuits every check |
| `delete` as a distinct action | ⛔ | Folded into `edit` — you cannot grant edit without delete |
| create / import / api / mobile actions | ⛔ | Not in the action set |
| **Field / section / button permission** | ⛔ | Not expressible |
| **Record-level scope** (own / assigned / branch / class / department) | ⛔ | **No scoping dimension at all — highest-risk gap** |
| Page-key coverage | 🟡 | 22 keys cover built modules; the full ERP needs ~60 |

### Organization hierarchy

| Capability | State | Evidence / gap |
|---|---|---|
| Tenant root (school) | ✅ | `schools` |
| Departments | ✅ | `departments` — flat, name only |
| Designations | ✅ | `designations` — belongs to a department |
| Branches | 🟡 | `branches` exists (0003) with name/address/phone/is_main — **not a tenancy axis, not on any RLS path, not in `SessionContext`, not on `staff`** |
| Trust (multi-school group) | ⛔ | Not modelled |
| Campus | ⛔ | Not modelled |
| Sub-departments / department tree | ⛔ | Flat only |
| Grades / salary bands | ⛔ | Not modelled |
| Head of department | ⛔ | Not modelled |
| Reporting structure | ⛔ | Not modelled |
| Approval hierarchy | ⛔ | Not modelled |

### Authentication, sessions, security

| Capability | State | Evidence / gap |
|---|---|---|
| Session refresh + route contract | ✅ | `lib/supabase/middleware.ts` |
| Login history | ✅ | `login_history` + `record_login()` — status, reason, ip, user_agent, device_id |
| Device registry | ✅ | `user_devices` + `touch_device()`, `revoke_device()` |
| Audit trail | ✅ | `audit_logs` (old/new values, actor, entity) + `activity_logs` |
| Notification centre | ✅ | `notifications` table + bell |
| Phone / OTP login | 🟡 | Schemas exist (`otpRequestSchema`, `otpVerifySchema`) and a UI tab; **no provider configured** |
| Google OAuth | ⛔ | No callback route, no provider linking |
| 2FA (TOTP) | ⛔ | Supabase MFA unused; no enrolment |
| Password policy / expiry / history | ⛔ | Nothing beyond a length check |
| Account lockout / brute force | ⛔ | No counter, no threshold |
| **Terminate session** | ⛔ | Devices can be *revoked* in our table, but there is **no `auth.sessions` revoke path** — the session keeps working |
| Concurrent-session limit | ⛔ | Not designed |
| IP allow / deny list | ⛔ | Not designed |
| Captcha | ⛔ | Not designed |
| Rate limiting | ⛔ | Not designed (Phase-0 gap F13) |
| Suspicious-login detection | ⛔ | Not designed |
| Rollback of an audited change | ⛔ | `audit_logs` stores old values but nothing replays them |
| **Super-admin login needs a tenant code** | ⛔ | `signIn()` resolves `school_by_code()` (which filters `is_active`) *before* authenticating, with no super-admin exemption. Suspending the last active school locks the operator out of the console that would unsuspend it |

### Summary

**Built: 23 · Partial: 12 · Missing: 47.** The foundation is real but shallow: it authenticates
well, audits well, and authorises in exactly one dimension.

---

## 0.4 The central design decision — one grant, four coordinates

The brief lists these as separate features: CRUD permissions, approve, reject, print, export,
import, view, dashboard, analytics, settings, API access, mobile access, reports, widgets, feature
permissions, menu permissions, button permissions, field-level, section-level, record-level,
branch-level, class-level, department-level, own-records, assigned-records, all-records.

Modelled literally that is eight tables and twenty-six code paths, and no administrator could ever
reason about the result. Modelled properly it is **one row shape**:

```
grant = (subject, resource, action, scope, effect, validity)
```

| Coordinate | Answers | Realised as |
|---|---|---|
| **subject** | *who* | role · permission group · direct user grant · delegation |
| **resource** | *what* | a path in one **resource tree**: `students`, `students.list`, `students.list.columns.aadhaar`, `students.detail.actions.approve`, `reports.fee_collection`, `api.v1.students`, `nav.students` |
| **action** | *how* | 12 verbs: view, create, edit, delete, approve, reject, export, import, print, share, configure, invoke |
| **scope** | *which rows* | `all · branch · campus · department · class · assigned · own · none` + **bindings** naming the specific branches/departments/classes |
| **effect** | *allow or deny* | `allow` (default) · `deny` (wins over any allow — required for delegation and temporary restriction) |
| **validity** | *when* | `valid_from`/`valid_to` — makes temporary and delegated roles a property of the grant, not a copy of the role |

**What this collapses.** Menu, page, section, field, button, widget, report, dashboard, analytics,
settings, API and mobile permissions are all *resources* — different depths of one tree. Branch,
class, department, own and assigned are all *scopes* — different values of one enum. Feature
permissions (plan entitlements) intersect as a separate, higher gate (§M4.6).

**Why a path tree and not a flat key.** Because inheritance is the only thing that makes a
field-level system administrable: granting `students.*` should grant every column under it, and
denying `students.list.columns.aadhaar` should carve exactly one hole. A flat key list forces an
administrator to tick 400 boxes; a tree lets them tick one and carve three.

**Resolution order** (ADR-I3): deny-by-default → union every `allow` from every subject → subtract
every `deny` → most specific path wins → narrowest scope wins on ties.

This single decision is what turns the brief from a checklist into a system.

---

## 0.5 Architecture decision records

**ADR-I1 — One resource tree, not eight permission tables.**
*Decision:* every permissible thing — menu item, page, section, field, button, widget, report, API
route — is a node in `iam.resources`, addressed by a dotted path with wildcard matching.
*Why:* eight tables cannot be reasoned about, queried together, or rendered as one matrix.
*Cost:* the tree must be seeded and maintained; a resource that is not registered is not
grantable. Accepted — a CI guard (§18.6) fails the build when code references an unregistered path.

**ADR-I2 — Scope is a coordinate of the grant, not a parallel system.**
*Decision:* `role_grants.scope` + `role_scope_bindings` rather than a separate row-security engine.
*Why:* the alternative — per-module row rules — is what produces the "teacher sees every student"
bug in the first place. One dimension, enforced once, in RLS.
*Cost:* every scoped table must expose the columns scope resolves against (`branch_id`,
`department_id`, `class_id`, `owner_id`, `assigned_to`). Migration `0032` adds them.

**ADR-I3 — Explicit deny beats allow; most specific path wins.**
*Why:* delegation ("cover for me, but not payroll") and temporary restriction ("suspend this
person's export rights pending investigation") are unrepresentable without deny.
*Cost:* resolution is no longer a simple union; it is compiled (ADR-I6) so the cost is paid once.

**ADR-I4 — An Employee is not a User.**
*Decision:* `staff` is the HR record; `profiles`/`auth.users` is the identity. They are joined by a
real, nullable, unique `staff.profile_id`.
*Why:* a gardener with no login is still an employee; a parent with a login is not one; a person may
be relieved and rehired against one employee record with two different logins over time. Today the
join is a string convention, which is why neither module can safely act on the other.
*Cost:* a backfill (`0031`) that matches existing rows by the synthesized email and reports what it
could not match rather than guessing.

**ADR-I5 — The organization is one tree, not five tables.**
*Decision:* `iam.org_units` (type ∈ trust, school, campus, branch, department, sub_department) with
a closure table for O(1) ancestor queries.
*Why:* the brief's five levels are the same shape and will become six the first time a customer has
a wing, a block or a zone. A tree also gives approval routing and scope resolution one thing to walk.
*Cost:* `schools` stays the tenancy root (RLS is keyed on `school_id` everywhere); the tree
*describes* structure, it does not replace the tenant key. Trust is a grouping above school and is
therefore modelled as an org unit whose children are schools — cross-school access is a scope, not a
new tenancy axis.

**ADR-I6 — Permissions are compiled, not computed.**
*Decision:* `iam.effective_permissions` is a materialised per-user snapshot, rebuilt by trigger when
any grant, role, binding or assignment changes, and stamped with a `permission_version`.
*Why:* the target is millions of users; resolving a deny-aware, tree-inheriting, scope-bearing grant
set per request is not viable, and RLS policies run per row.
*Cost:* staleness. Bounded by making every write path trigger the rebuild and by ADR-I9.

**ADR-I7 — The database is the authority; the application mirrors it.**
Already this repo's rule (`can_do()` ↔ `can()`) and it is kept. Every new gate ships as a Postgres
function first and a TypeScript function second, with a contract test asserting they agree on a
generated matrix.

**ADR-I8 — Every mutation goes through one audited wrapper.**
*Decision:* `withAudit()` wraps `guardedAction`; no feature writes to `audit_logs` directly.
*Why:* "every action must log" fails the moment logging is opt-in.

**ADR-I9 — Sessions carry a permission version.**
*Decision:* the JWT carries `perm_v`; middleware compares it to the user's current version and
forces a silent refresh on mismatch.
*Why:* revoking a permission must take effect in seconds, not at the next login. This is what makes
"Permission Changed" a security control rather than a notification.

**ADR-I10 — Delegation is a time-boxed grant, never a role copy.**
*Why:* copying a role to delegate it detaches the copy from the original the moment the original
changes, and leaves orphaned privilege behind when the delegation ends. A grant with
`valid_to` and `delegated_by` expires by itself and is auditable as one act.

**ADR-I11 — Identity events are emitted, not called.**
Account locked, role changed, permission changed, login from a new device: each writes to the
outbox (`docs/architecture/09-notification-engine.md`) rather than calling a mailer. Notification is
a subscriber, not a step in the auth path — an SMTP outage must never block a login.

**ADR-I12 — Break-glass access is a first-class, loud path.**
*Decision:* a super admin may assume tenant access only through an explicit, reason-bearing,
time-boxed impersonation that notifies the tenant's administrators.
*Why:* the alternative is a silent service-role backdoor, which is what exists today.

---

## 0.6 Defects found and fixed while writing this document

Two live crashes, both the same class of bug — a value crossing a module boundary it cannot cross —
and both invisible to `tsc`, `next build` and `eslint`:

| Defect | Cause | Status |
|---|---|---|
| Every `/console/*` route returned **500** | `features/platform/navigation.ts` was `'use client'`; a server component importing a *value* from a client module receives a client-reference proxy, so `CONSOLE_NAV.map(...)` threw `TypeError: .map is not a function` | **Fixed** — directive removed; icons still come from the `'use client'` re-export, which is what keeps them serializable |
| `/settings/roles` dialog crashed on open | `roleSchema` was exported from `features/access/actions.ts`, a `'use server'` module. Such a module may only export async functions, so the client received `undefined` and `zodResolver(undefined)` threw *"Invalid input: not a Zod schema"* | **Fixed** — schemas moved to `features/access/schema.ts`, matching the convention every other feature already follows |

Both were reachable only *behind* authentication, which is why the build pipeline never saw them.
§18.6 adds a smoke-test guard that signs in and asserts a 200 on every gated route, so this class of
regression is caught by CI rather than by a person.

---

## 0.7 What this set supersedes

| Older section | Status |
|---|---|
| `04-rbac.md` §4.4 permission model | **Superseded** by §0.4 and `04-permission-engine.md`. The page × action matrix becomes the top two levels of the resource tree; existing `role_permissions` rows migrate without loss |
| `04-rbac.md` §4.7 the 18-role catalogue | **Retained and extended** — see `03-role-management.md` §7 |
| `03-authentication.md` §3.5–3.9 | **Superseded** by `06-authentication.md` and `08-security.md` |
| `16-delivery-plan.md` F2 (`0018_permission_scope.sql`) | **Replaced** by migrations `I1–I12` here, which subsume it |
| `super-admin/14-user-management.md` | **Unaffected** — operators are a different plane with their own identity |

---

## 0.8 Document index

| # | Document | Brief module |
|---|---|---|
| 01 | `01-employee-management.md` | M1 |
| 02 | `02-user-accounts.md` | M2 |
| 03 | `03-role-management.md` | M3 |
| 04 | `04-permission-engine.md` | M4 |
| 05 | `05-organization-hierarchy.md` | M5 |
| 06 | `06-authentication.md` | M6 |
| 07 | `07-session-management.md` | M7 |
| 08 | `08-security.md` | M8 |
| 09 | `09-employee-documents.md` | M9 |
| 10 | `10-leave-approval-config.md` | M10 |
| 11 | `11-department-management.md` | M11 |
| 12 | `12-shift-management.md` | M12 |
| 13 | `13-biometric-devices.md` | M13 |
| 14 | `14-notifications.md` | M14 |
| 15 | `15-audit-logs.md` | M15 |
| 16 | `16-reports.md` | M16 |
| 17 | `17-dashboard.md` | M17 |
| 18 | `18-data-model-and-delivery.md` | Consolidated schema, migrations I1–I12, permission matrix, delivery phases, effort, acceptance gate |

Each module document answers the brief's 28 required deliverables under fixed headings, in order.

---

## 0.9 Cross-cutting UI contract

Rather than repeat the 30-item premium-UI list in every document, it is stated once here and each
module names only its **deviations**.

**Every list screen** ships: URL-backed filters and sort (shareable in a ticket, back-button
correct) · saved views · global search entry · column visibility, pinning and grouping · row
selection with a floating bulk bar · import · export (CSV/XLSX with a UTF-8 BOM) · print view ·
density toggle · empty, loading, error and permission-denied states as four distinct designs ·
keyboard shortcuts (`⌘K` palette, `/` search, `?` shortcuts, `j/k` row movement).

**Every detail screen** ships: a header with identity, status and primary actions · tabbed
sub-routes (each its own URL, each fetching only its own data) · a **Quick View** drawer reachable
from the list without navigation · an **Audit drawer** showing this record's change history with
old→new values · an **Activity timeline** · a Notes panel · an Attachments panel.

**Every destructive or privileged action** ships: a confirmation dialog naming the exact
consequence · a mandatory reason of at least 10 characters where the action affects another person's
access · a success toast with an Undo affordance where the action is reversible.

**Every screen** is responsive to 360 px, renders in light and dark, meets WCAG 2.2 AA, never
signals state by colour alone, and shows *why* a control is disabled rather than merely disabling it.

**Motion** is Framer Motion, 150–250 ms, opacity plus ≤6 px translation, and respects
`prefers-reduced-motion`.

---

## 0.10 Delivery order

Six increments. Each ends with something genuinely usable; none leaves a half-migrated permission
system in production.

| Phase | Scope | Migrations | Outcome |
|---|---|---|---|
| **I-1 Spine** | `iam` schema · resource tree · 12 actions · `staff.profile_id` backfill · org-unit tree · compiled permissions · audit wrapper | I1–I3 | The model exists and the old matrix is migrated into it with zero behaviour change. Nothing looks different yet — that is the point |
| **I-2 Scope** | Scope enum + bindings · scoped columns on business tables · RLS predicates · the 18-role catalogue · role categories, priority, clone | I4–I5 | **A teacher stops seeing every student.** The highest-risk gap closes |
| **I-3 Employee** | Employee master, lifecycle states, timeline, notes, tags, custom fields · documents with real storage and expiry · departments/designations/grades · reporting structure | I6–I7 | HR can actually run the employee record |
| **I-4 Identity** | Invitations · lifecycle (archive/restore/merge) · password policy, expiry, history · OTP, Google, TOTP · lockout · session termination that terminates | I8–I9 | Enterprise sign-in and account lifecycle |
| **I-5 Guard** | IP rules · rate limiting · brute force · captcha · suspicious-login detection · security alerts · rollback | I10 | The security posture the brief asks for |
| **I-6 Operate** | Approval matrix and delegation · shifts · device mapping · IAM reports · IAM dashboard | I11–I12 | Day-to-day administration at scale |

**Effort:** 96–124 engineer-days for one senior full-stack engineer — see §18.7 for the breakdown
and the two line items most likely to be underestimated.

**Sequencing rule:** I-1 before everything, because every later table's RLS references
`iam.can()`. I-2 before I-3, because an employee directory without scope leaks the whole staff list
to anyone who can open it.
