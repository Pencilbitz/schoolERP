# M4 — Permission Engine

> **The core of this phase.** Everything else in the brief is a screen over this. If the engine is
> right, field-level, button-level, record-level and branch-level permissions are configuration; if
> it is wrong, they are eight more subsystems that disagree with each other.

---

## 1. Business Objective

Provide one authorization decision function — used by the database, the server, the web client and
the mobile app — that can answer every access question the ERP will ever ask, that an administrator
can configure without a developer, and that fails closed.

The brief lists 26 permission *features*. §0.4 showed they are four coordinates of one grant. This
document specifies that grant, the resource tree it addresses, the scope dimension that makes
record-level security possible, the compiler that makes it fast, and the guarantees that make it
trustworthy.

**The gap being closed.** Today a teacher can read every student row in the school. Not because of a
bug — because the schema has no place to express "only mine". That is the single most important
sentence in this document set.

---

## 2. Functional Requirements

**FR-1 Resource registry.** Every permissible thing is a row in `iam.resources` addressed by a
dotted path, forming a tree: `students` → `students.list` → `students.list.columns.aadhaar`. Nodes
declare which actions they support and whether they are `grantable` (a leaf a human should see) or
structural.

**FR-2 Twelve actions.** `view · create · edit · delete · approve · reject · export · import ·
print · share · configure · invoke`. Actions are declared per resource kind — a *field* supports
`view` and `edit`; a *button* supports `invoke`; a *report* supports `view`, `export`, `print`.

**FR-3 Effects.** `allow` and `deny`, with deny winning globally (ADR-I3).

**FR-4 Inheritance.** A grant on a node applies to its descendants unless a more specific grant
overrides it. `students.*` grants everything under students; a deny on
`students.list.columns.aadhaar` carves exactly one hole.

**FR-5 Scope.** Every grant carries a scope: `all · campus · branch · department · class ·
assigned · own · none`. Scope narrows *which rows*, never *which columns*.

**FR-6 Scope bindings.** A scope of `branch` or `class` needs to know *which* branch or class. The
assignment (not the role) carries bindings; a Class Teacher assignment names section 8-A.

**FR-7 Subjects.** Grants may attach to a role (usual), directly to a user (exception, always
time-boxed), or to a delegation. All three resolve through the same compiler.

**FR-8 Validity.** Grants and assignments carry `valid_from`/`valid_to`; expiry is automatic.

**FR-9 Compiled snapshots.** For each user, a materialised set of effective decisions, rebuilt on
any change, stamped with `permission_version`.

**FR-10 Four enforcement points, one truth.** Middleware (route), server action (mutation), RLS
(row), and UI (affordance). All four consult the same compiled snapshot; the database is
authoritative (ADR-I7).

**FR-11 Explainability.** For any user, resource and action, return the decision *and its
provenance*: which grant won, from which role, via which assignment, and what was overridden. An
inexplicable permission system is an unmaintainable one.

**FR-12 Simulation.** Preview any user's or role's effective permissions without assuming their
identity, and preview a proposed change before saving it.

**FR-13 Feature gating.** Plan entitlements (`school_settings.features`, M7 of the super-admin set)
intersect with permissions: a grant on a resource in a module the tenant has not bought resolves to
deny, and the UI says *why* — "not included in your plan" rather than "no permission".

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Admin | to grant "Students" to a role in one click | I am not ticking 40 boxes | Parent grant cascades; tri-state shows inheritance |
| US-2 | Admin | to hide Aadhaar from teachers | PII is minimised | Field deny; the API omits the key entirely |
| US-3 | Admin | to let a teacher see only their classes | a teacher cannot browse the school | Scope `assigned`; enforced in RLS, verified by direct SQL |
| US-4 | Admin | to give a clerk view-but-not-export | data cannot walk out | `view` allow, `export` absent; the button is hidden *and* the endpoint refuses |
| US-5 | HOD | edit rights only in my department | authority matches responsibility | Scope `department` with a binding |
| US-6 | Admin | to know why a user can do something | I can fix a wrong grant | Explain returns winning grant + full provenance chain |
| US-7 | Admin | to preview a change before saving | I do not break 60 people | Simulation diff of gained/lost decisions |
| US-8 | Developer | one function to call everywhere | the four layers cannot drift | `iam.can()` in SQL, `can()` in TS, contract-tested |
| US-9 | Security officer | grants that expire | temporary access is really temporary | `valid_to` honoured by the compiler within 5 minutes |
| US-10 | Teacher | a clear reason when blocked | I do not file a ticket | Denial names the missing grant or the plan limit |

---

## 4. UI/UX Wireframe Description

**Permission matrix** (inside M3's role editor) — the tri-state resource tree described in M3 §4,
plus a scope selector per top-level module:

```
▾ Students                          View Crea Edit Del  Appr Exp  Prn
  ├ List                             ✓    ·    ·    ·    ·    ✓    ✓
  │   Scope  ( ) All  (•) Assigned classes  ( ) Own  ( ) Department
  ├ Detail                           ✓    ·    ✓    ·    ·    ·    ✓
  │  ▾ Fields                                                       
  │    ├ Name                        ✓    ·    ✓                    
  │    ├ Aadhaar                     ✗    ·    ·      ← explicit deny
  │    └ Guardian phone              ✓    ·    ·                    
  │  ▾ Actions (buttons)                                            
  │    ├ Promote                     ·    ·    ·    ·    ✓          
  │    └ Issue TC                    ·    ·    ·    ·    ✗          
  └ Import                           ·    ·    ·    ·    ·    ·    ·
```

**Effective-permission explorer** (`/settings/users/[id]/roles`) — pick a resource and action, get:

```
┌───────────────────────────────────────────────────────────────┐
│ Can Ravi Kulkarni  [export ▾]  [students.list ▾] ?            │
│                                                               │
│   ✗  DENIED                                                   │
│                                                               │
│   Winning rule    deny · students.list · export               │
│                   from role “Teacher” (priority 40)           │
│                   set by Asha Menon, 12 Aug 2026              │
│                                                               │
│   Overridden      allow · students.* · export                 │
│                   from role “Exam Coordinator” (priority 30)  │
│                                                               │
│   Scope if allowed   assigned → sections 8-A, 9-C             │
│   Plan gate          Students module: included ✓              │
└───────────────────────────────────────────────────────────────┘
```

This screen is the difference between a permission system administrators trust and one they work
around.

**Simulation bar** — a persistent bar ("Viewing as: Class Teacher") that re-renders any screen with
a hypothetical grant set. Read-only: every mutation is disabled while simulating, and the bar cannot
be dismissed accidentally.

**Denial states** — three visually distinct outcomes, never conflated:
*No permission* (ask your administrator, with the role that would grant it named) ·
*Not in your plan* (upgrade path) · *Out of scope* (the record exists but is not yours — rendered as
"not found", see §21.3).

---

## 5. Navigation Flow

```
/settings/roles/[id]              matrix editor (grant authoring)
/settings/users/[id]/roles        explorer (grant explanation)
/settings/permissions
 ├── /resources                   the resource registry (read-only for tenants)
 ├── /simulate                    simulation console
 └── /review                      access-review campaign
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Permission matrix editor | `/settings/roles/[id]` | `roles.edit` |
| S-2 | Scope selector | inline | `roles.edit` |
| S-3 | Effective-permission explorer | `/settings/users/[id]/roles` | `users.detail.roles` |
| S-4 | Resource registry | `/settings/permissions/resources` | `permissions.resources` |
| S-5 | Simulation console | `/settings/permissions/simulate` | `permissions.simulate` |
| S-6 | Access review | `/settings/permissions/review` | `permissions.review` |
| S-7 | Denial screens (3 kinds) | global | — |

---

## 7. Database Tables

```sql
create schema if not exists iam;

-- The resource tree. Vendor-owned, tenant-invariant, seeded by migration.
create table iam.resources (
  id            uuid primary key default gen_random_uuid(),
  path          text not null unique,          -- 'students.list.columns.aadhaar'
  parent_path   text references iam.resources(path) on delete cascade,
  kind          text not null,                 -- module|page|section|field|button|widget|report|api|menu
  label         text not null,
  description   text,
  actions       text[] not null,               -- which of the 12 apply here
  is_grantable  boolean not null default true, -- structural nodes are not directly granted
  is_sensitive  boolean not null default false,-- viewing is itself an audited event
  feature_key   text,                          -- plan entitlement gate (FR-13)
  module        text not null,                 -- denormalised root, for fast filtering
  depth         smallint not null,
  sort_order    integer not null default 0,
  retired_at    timestamptz
);

-- The one grant table.
create table iam.role_grants (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  role_id      uuid not null references iam.roles(id) on delete cascade,
  resource_path text not null references iam.resources(path),
  action       text not null,
  effect       text not null default 'allow',   -- allow|deny
  scope        text not null default 'own',
  valid_from   timestamptz,
  valid_to     timestamptz,
  created_by   uuid,
  created_at   timestamptz not null default now(),
  unique (role_id, resource_path, action)
);

-- Direct user grants: the exception, always time-boxed.
create table iam.user_grants (
  id, school_id, profile_id, resource_path, action, effect, scope,
  reason text not null, valid_from, valid_to timestamptz not null,
  granted_by uuid not null, revoked_at, revoked_by
);

-- Which rows a scope covers.
create table iam.scope_bindings (
  id, assignment_id references iam.role_assignments(id) on delete cascade,
  org_unit_id, branch_id, department_id, class_id, section_id, subject_id, academic_session_id
);

-- The compiled snapshot (ADR-I6).
create table iam.effective_permissions (
  profile_id    uuid not null references public.profiles(id) on delete cascade,
  school_id     uuid not null,
  resource_path text not null,
  action        text not null,
  scope         text not null,
  scope_ids     uuid[],                          -- resolved binding ids, flattened
  source        jsonb not null,                  -- provenance for FR-11
  compiled_at   timestamptz not null default now(),
  primary key (profile_id, resource_path, action)
);

create table iam.permission_compile_queue (profile_id uuid primary key, enqueued_at timestamptz);
create table iam.sod_rules (school_id, name, role_a, role_b, severity, active);
create table iam.access_reviews (school_id, cycle, started_at, due_at, status);
create table iam.access_review_items (review_id, profile_id, assignment_id, decision, decided_by, decided_at, note);
```

---

## 8. Relationships

```
iam.resources (self-referencing tree via parent_path)
iam.roles 1───* iam.role_grants ───* iam.resources
profiles  1───* iam.user_grants ───* iam.resources
profiles  1───* iam.role_assignments 1───* iam.scope_bindings
profiles  1───* iam.effective_permissions        (compiled union of the above)
iam.resources *───1 feature_key → school_settings.features   (plan gate)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `resources_path_uq` | `unique (path)` | Primary lookup |
| `resources_parent_idx` | `(parent_path)` | Tree render |
| `resources_module_idx` | `(module, depth, sort_order)` | Matrix load, one module at a time |
| `resources_prefix_idx` | `(path text_pattern_ops)` | Prefix match for inheritance (`path like 'students.%'`) |
| `role_grants_role_idx` | `(role_id)` | Matrix load |
| `role_grants_resource_idx` | `(resource_path, action) where effect='allow'` | Reverse lookup |
| `user_grants_active_idx` | `(profile_id) where revoked_at is null and valid_to > now()` | Compile |
| `effective_pk` | `primary key (profile_id, resource_path, action)` | **The hot path** — every `can()` is one index lookup |
| `effective_school_idx` | `(school_id, resource_path, action)` | Reverse "who can…" queries |
| `compile_queue_idx` | `(enqueued_at)` | Worker drain |

`iam.effective_permissions` is the only table in the system read on literally every request. It is
deliberately narrow, primary-keyed on the exact lookup, and never joined on the hot path.

---

## 10. Constraints

- `effect in ('allow','deny')`; `scope in ('all','campus','branch','department','class','assigned','own','none')`.
- `action = any(resources.actions)` — a grant naming an action the resource does not support is rejected by trigger. This is what stops "print a field".
- `is_grantable = false` resources cannot be granted directly.
- `user_grants.valid_to` is **not null** — an ungoverned direct grant is how permission systems rot.
- `valid_to > valid_from` everywhere.
- A `deny` grant may not carry a scope other than `all` — a scoped deny is ambiguous ("deny for my department" implies allow elsewhere, which must be written as two grants).
- `scope_bindings` must reference objects in the assignment's tenant; asserted by trigger.
- `iam.effective_permissions` is written **only** by `iam.compile_permissions()`; a rule blocks all other writes.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/permissions/resources` | The tree; ETagged, cacheable for 24 h |
| `GET` | `/api/v1/me/permissions` | Compiled manifest for the caller |
| `GET` | `/api/v1/permissions/explain` | `?profile=&resource=&action=` → decision + provenance |
| `POST` | `/api/v1/permissions/simulate` | `{profile? role? grants[]}` → resulting decisions and a diff |
| `GET` | `/api/v1/permissions/reverse` | `?resource=&action=` → roles and users holding it |
| `POST` | `/api/v1/permissions/recompile` | Admin-triggered rebuild (should never be needed) |
| `GET/POST` | `/api/v1/access-reviews` | Campaigns |
| `POST` | `/api/v1/access-reviews/{id}/items/{item}` | Attest `{decision, note}` |

---

## 12. Server Actions

```
features/access/permissions/
  can(resource, action)                 → boolean          // TS mirror, reads the manifest
  explain(profileId, resource, action)  → Explanation
  simulate(input)                       → SimulationResult
  recompile(profileId?)                 → { compiled }
  startAccessReview / attestItem / closeReview
```

And in SQL, the four functions everything else depends on:

```sql
iam.can(resource text, action text) returns boolean
iam.scope_of(resource text, action text) returns text
iam.scope_ids(resource text, action text) returns uuid[]
iam.in_scope(resource, action, table_name, row_id, org_unit_id, branch_id, owner_id) returns boolean
```

All four are `stable`, `security definer`, `set search_path = ''`, and read one row from
`iam.effective_permissions`. They are called as `(select iam.can(...))` in every policy so Postgres
hoists them into an InitPlan and evaluates once per statement instead of once per row — at 2 M rows
that is the difference between 8 ms and 40 s.

---

## 13. Validation Rules

- Resource paths: `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*$`, max depth 6, max 120 chars.
- A grant's action must be in the resource's declared `actions`.
- A grant on a retired resource is rejected on create, preserved if it already exists.
- Scope `class`/`branch`/`department` requires at least one matching binding on the assignment; an
  assignment saved without one is rejected — **not** silently widened.
- Simulation input may not exceed the simulator's own grants (you cannot simulate more power than
  you hold, or simulation becomes an information-disclosure tool).
- Access-review decisions require a note when the decision is "revoke".

---

## 14. Permission Matrix

Meta-permissions — the rights to configure rights:

| Resource | Owner | Admin | IT Admin | Security officer | Auditor |
|---|---|---|---|---|---|
| `permissions.resources` (view registry) | ✓ | ✓ | ✓ | ✓ | ✓ |
| `permissions.simulate` | ✓ | ✓ | ✓ | ✓ | — |
| `permissions.explain` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `permissions.review` | ✓ | ✓ | — | ✓ | ✓ view |
| `permissions.recompile` | ✓ | — | ▲ | — | — |
| `permissions.sod_rules` | ✓ | ✓ | — | ✓ | ✓ view |
| `roles.edit` (authoring) | ✓ | ▲ | ▲ | — | — |

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `permission.granted` / `.revoked` (direct user grant) | user, admins, security | in-app, email |
| `permission.expiring` | user, granter | in-app (T-3, T-1) |
| `permission.escalation_blocked` | security, admins | in-app, email |
| `permission.sod_conflict_detected` | security, admins | in-app, email |
| `permission.compile_failed` | IT admin, platform | in-app, email — **loud**, because a stale snapshot is a security event |
| `access_review.started` / `.due` / `.overdue` | reviewers | in-app, email |
| `permission.plan_gate_hit` (aggregated) | admins | weekly digest — informs upsell without nagging |

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Compile on change | any grant/assignment/binding/role write | Enqueue affected users; worker rebuilds; bump `permission_version` |
| Compile on employee move | placement change (M1) | Rebuild — scope bindings may have changed |
| Expiry sweep | every 5 min | Expire grants and assignments; recompile; notify |
| Plan change | tenant subscription change | Recompile every user in the tenant (feature gates moved) |
| Resource registry migration | on deploy | Diff the registry; new resources default to *no grant*; retired ones flagged |
| SoD detection | on assignment | Evaluate `sod_rules`; block or warn per severity |
| Snapshot integrity | hourly | Sample 1% of users, recompute, compare to the stored snapshot; alert on any mismatch |
| Orphan cleanup | nightly | Grants on non-existent resources reported; never auto-deleted |
| Access review | per cycle (quarterly default) | Generate items for every privileged assignment |

The **snapshot integrity check** is the cost of ADR-I6 and is not optional: a compiled cache that
can be wrong without anyone knowing is worse than no cache.

---

## 17. Reports

Full role–permission matrix · User effective-permissions (per user, every resource) · Reverse
permission (who can do X) · Sensitive-resource access (who viewed PII, when) · Direct-grant register
(every exception, with expiry) · Delegation register · SoD conflicts · Access-review results ·
Permission change history · Plan-gated denials · Orphaned grants · Scope coverage (assignments
whose bindings are empty or invalid — the fail-closed report).

---

## 18. Dashboard Widgets

`privileged_users` (KPI + list) · `direct_grants_active` (KPI, red if > threshold) ·
`expiring_grants` (list) · `sod_conflicts` (alert) · `access_review_progress` (gauge) ·
`permission_denials_today` (KPI; a spike means a misconfigured role, not an attack — usually) ·
`sensitive_access_events` (feed) · `compile_lag` (KPI — max seconds between change and snapshot).

---

## 19. Audit Logs

Every grant write, every direct grant, every delegation, every compile failure, every escalation
block, every simulation run (who simulated whom), every access-review decision.

Sensitive-resource **reads** are audited too, via `iam.log_sensitive_access()` called from the
query layer when a resource with `is_sensitive` is returned. Grant changes are stored as diffs
(M3 §19).

---

## 20. Activity Timeline

Per user: grants gained and lost, with the role or direct grant that caused it, and the effective
window. Per resource: who was granted access to this resource over time — the view a data-protection
officer needs when asked "who could see Aadhaar numbers in March?".

---

## 21. Edge Cases

1. **Grant on a parent, deny on a child** — deny wins for that child only. The canonical case.
2. **Two roles, one allows, one denies** — deny wins regardless of priority (ADR-I3). Priority orders *display*, never *authority*.
3. **Row exists but is out of scope** — return **404, not 403**. A 403 confirms existence, which leaks that a student is enrolled, that an employee works here, that an invoice exists. This is a security decision, applied everywhere, and it is why §22 has no "out of scope" 403 row.
4. **Scope binding empty** — resolves to `none`, never `all`. Fail closed.
5. **Class teacher whose section changes mid-year** — bindings are session-scoped; the old binding closes, access follows the assignment.
6. **Permission changed mid-session** — `permission_version` mismatch forces a token refresh on the next request (ADR-I9); in-flight requests complete under their original grants.
7. **Compile lag** — the database gate is authoritative and reads the same snapshot as the app, so both are consistently stale rather than inconsistently fresh. Lag is monitored; > 60 s raises an alert.
8. **Compile failure** — the user's previous snapshot is retained (never emptied, never widened), the failure is loud, and the user keeps working with their last known-good grants.
9. **User with no grants at all** — every screen denies; the shell renders a "no access assigned" page naming the administrator.
10. **Super admin** — is *not* a wildcard in the engine. Platform operators use the separate console plane (super-admin doc set) and reach tenant data only through audited impersonation (ADR-I12).
11. **`profiles.role = 'admin'` short-circuit** — the existing `isAdminRole()` bypass is removed in I-2. Until then it is documented as an intentional temporary hole, not forgotten.
12. **Plan downgrade removing a module** — grants remain, decisions flip to deny with reason `plan`. Re-upgrading restores access with no re-granting.
13. **Resource retired by a deploy** — grants preserved, decisions deny, matrix shows "retired".
14. **Circular resource paths** — impossible by construction (`parent_path` is a strict prefix, asserted by trigger).
15. **A field granted but its page denied** — page denial wins; the field is unreachable. The matrix warns at authoring time.
16. **Export of a list containing rows the user may see but columns they may not** — columns are stripped per row *before* serialisation; the export contains no placeholder column.
17. **100,000 users in a tenant, one role edited** — compile is enqueued and chunked; the UI reports progress; nothing blocks.
18. **Two admins editing the same role's matrix** — `If-Match` (M3 §21.14).
19. **Delegated grant exceeding the delegator after their own change** — cascade-revoked (M3 §16).
20. **`assigned` scope with no assignment table for a module** — a module that has not declared how `assigned` resolves rejects the scope at authoring time rather than resolving to everything.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| No grant | 403 | "You do not have permission to *export students*." Names the resource and the role that would grant it |
| Plan gate | 402 | "The Transport module is not included in your plan." + upgrade link |
| Out of scope | **404** | "Not found." Deliberate — see §21.3 |
| Action invalid for resource | 422 | Authoring-time error, never runtime |
| Compile failure | 503 | Only for the recompile endpoint; ordinary requests use the last good snapshot |
| Simulation exceeding own rights | 403 | "You can only simulate access you hold yourself." |
| SoD violation | 409 | Names both roles and the rule |

**UI contract.** A denial is a *designed screen*, not an empty table: it states what was denied,
which grant is missing, who can grant it, and offers a one-click request. A blank page with no rows
is the single most common way users conclude the software is broken.

---

## 23. Acceptance Criteria

- [ ] `iam.can()` (SQL) and `can()` (TS) return identical results for a generated matrix of ≥ 5,000 (user, resource, action) triples. This test gates every deploy.
- [ ] Deny beats allow in all 16 combinations of (parent/child × allow/deny × one role/two roles).
- [ ] A grant naming an unsupported action is rejected by the database.
- [ ] A teacher with scope `assigned` cannot read another section's students **through direct SQL as that role**, not merely through the app.
- [ ] An empty scope binding yields zero rows, never all rows. Proven by test.
- [ ] Out-of-scope record access returns 404 on every endpoint; a test sweeps all detail routes.
- [ ] A field-denied API response omits the key entirely (asserted by schema comparison, not by string search).
- [ ] Permission change propagates to a live session within 60 s without re-login.
- [ ] Compile of a 1,000-member role completes within 30 s and never blocks the authoring request.
- [ ] Snapshot integrity sampling finds zero mismatches over a 7-day soak.
- [ ] `explain()` names the winning grant and every overridden one for any triple.
- [ ] `can()` adds < 2 ms p95 to a request (it is one primary-key lookup).
- [ ] RLS policies use `(select iam.can(...))` form everywhere — enforced by a CI grep guard.
- [ ] The `isAdminRole()` bypass is gone; a test asserts no code path grants access without a grant row.
- [ ] Migrating the existing `role_permissions` produces byte-identical decisions for every current user (§M3 acceptance).

---

## 24. Future Enhancements

ABAC conditions (`student.section = user.assigned_section`) evaluated as safe expressions ·
relationship-based access (ReBAC/Zanzibar-style) for "the guardian of this student" · policy-as-code
export/import for review in version control · time-of-day and network conditions · risk-adaptive
step-up ("approve above ₹1 lakh requires re-authentication") · permission mining and least-privilege
recommendations from activity logs · cross-tenant policy templates for trusts · formal verification
of the deny/allow lattice.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/permissions/
│   ├── resources/page.tsx           registry browser
│   ├── simulate/page.tsx            simulation console
│   └── review/page.tsx              access review
├── features/access/permissions/
│   ├── queries.ts        manifest, explain, reverse
│   ├── actions.ts        simulate, recompile, attest   ('use server', functions only)
│   ├── schema.ts         Zod for every input
│   ├── engine.ts         can() / scopeOf() — the TS mirror of the SQL functions
│   ├── resources.ts      the registry constant + CI guard source
│   ├── explain.ts        provenance assembly
│   └── components/       matrix-tree, scope-selector, explanation-card, denial-states
├── lib/auth/
│   ├── session.ts        loads the manifest once per request via cache()
│   └── guard.ts          requireResource(resource, action) for pages and actions
└── middleware.ts         route-level gate on the manifest + permission_version check
```

---

## 26. Supabase RLS Policies

The pattern every table follows — stated once, applied everywhere:

```sql
-- READ: tenant + scope
create policy <t>_select on public.<t> for select to authenticated
using (
  school_id = (select public.current_school_id())
  and deleted_at is null
  and (select iam.in_scope('<resource>', 'view', '<t>', id, org_unit_id, branch_id, owner_id))
);

-- WRITE: tenant + explicit grant + scope
create policy <t>_update on public.<t> for update to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.in_scope('<resource>', 'edit', '<t>', id, org_unit_id, branch_id, owner_id))
)
with check (school_id = (select public.current_school_id()));
```

`iam.in_scope()` resolves in this order and returns on the first match:
`all` → true · `own` → `owner_id = auth.uid()` · `assigned` → row id ∈ the module's assignment set ·
`class`/`department`/`branch`/`campus` → the row's unit ∈ the assignment's bindings (expanded through
the org closure table, so a campus binding covers its branches) · `none` → false.

Column-level protection is a **separate mechanism**: `revoke select (aadhaar_no) on students from
authenticated` plus a `security definer` accessor that checks
`iam.can('students.detail.fields.aadhaar','view')`. RLS secures rows; column grants secure fields.
Trying to do fields with RLS produces policies nobody can read and Postgres cannot optimise.

---

## 27. Performance Optimizations

The whole design is a performance argument:

- **One indexed lookup per decision.** `iam.effective_permissions` is primary-keyed on exactly `(profile_id, resource_path, action)`.
- **InitPlan hoisting.** Every policy call is `(select iam.can(...))`, evaluated once per statement.
- **No recursion at runtime.** Tree inheritance and deny resolution happen at compile time, not per row.
- **Compile is asynchronous and chunked**, with the queue drained by a worker using `for update skip locked`.
- **Manifest is ETagged** on `permission_version`; unchanged clients get 304s.
- **Resource tree is tenant-invariant** and cached for 24 hours at the edge.
- **Scope ids are pre-flattened** into `uuid[]` at compile time, so `in_scope` is an array containment test, not a recursive CTE.
- **Snapshot rows are narrow** (7 columns) so the table stays in cache even at 10 M rows.
- Target: `can()` p95 < 2 ms; a scoped list query p95 < 400 ms at 1 M rows; compile of one user < 200 ms.

---

## 28. Mobile App API Requirements

`GET /api/v1/me/permissions` is the contract: `{version, resources: {path: [actions]},
scopes: {path: {type, ids[]}}, plan_gated: [paths]}`. ETagged; ≤ 8 KB gzipped typical; refreshed on
a silent push when `permission_version` changes.

Rules for the client, stated so they are not re-invented per platform:
1. The manifest **hides affordances**; it never authorises. Every call is re-checked server-side.
2. Cache it with the session; drop it on sign-out, role change, or plan change.
3. On 403, show the designed denial with the missing grant named; on 402, the plan message; on 404, "not found" without speculating.
4. Never cache *data* the manifest says the user may not see — a permission change must not leave PII in a local database. Revocation triggers a targeted purge of affected caches.
