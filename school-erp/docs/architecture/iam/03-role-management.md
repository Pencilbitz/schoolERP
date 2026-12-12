# M3 — Role Management

> A role is a **named, reusable bundle of grants**. It is not a job title, not a department, and not
> a person's seniority — those are M1 and M5 concepts that a role may *reference* but must never
> duplicate. Confusing the two is why ERP permission systems end up with 400 roles.

---

## 1. Business Objective

Let an administrator express "what a Class Teacher may do" once, apply it to 60 people, change it in
one place, and be able to prove afterwards exactly who held it and when.

Today the repo has roles per tenant with a page × action matrix and a template mechanism — a
genuinely good start. What it lacks is everything that makes roles *manageable at scale*: no
categories, no priority, no cloning, no validity windows, no delegation, no branch-scoped roles, no
seeded catalogue, and a parallel coarse `profiles.role` enum whose `admin` value bypasses the matrix
entirely. A tenant onboarding today starts from one role called "Administrator" and builds the rest
by hand.

**Value:** a role catalogue that ships useful on day one, scales to a trust with 40 schools, and
never silently grants more than it says.

---

## 2. Functional Requirements

**FR-1 Role CRUD** with name, code, description, category, priority, colour and icon.

**FR-2 Role kinds.** `system` (vendor-defined, not editable, upgradeable), `standard` (seeded from a
template, tenant-editable), `custom` (tenant-authored). A system role's *grants* are read-only; a
tenant may clone it and diverge.

**FR-3 Categories.** `leadership · academic · administrative · finance · support · student ·
guardian · external · technical`. Categories drive grouping, default landing pages, and the
seed catalogue.

**FR-4 Priority.** An integer rank. Two uses, both load-bearing: (a) the privilege-escalation guard
— you cannot grant a role of priority above your own; (b) tie-breaking when a user holds several
roles and a UI must choose one landing page or one display label.

**FR-5 Clone.** Copy a role's grants into a new role in one act, with a diff preview.

**FR-6 Scoped roles.** A role assignment may be bound to specific org units — the same "Class
Teacher" role applied to Ravi bound to Class 8-A and to Neha bound to Class 9-C. The *role* holds no
scope; the **assignment** does. This is what stops a tenant creating "Class Teacher 8-A",
"Class Teacher 8-B", … forever.

**FR-7 Temporary roles.** An assignment may carry `valid_from`/`valid_to`. Expiry is automatic and
audited. Nothing needs to be remembered by a human.

**FR-8 Delegated roles.** A holder may delegate a subset of their own grants to another user for a
bounded period, with an optional deny list. The delegation is revocable by the delegator, by an
administrator, and automatically at expiry or when the delegator's own grant ends.

**FR-9 Role templates.** Vendor-maintained definitions seeded into a new tenant, versioned so an
upgrade can offer "this template gained 3 new grants — apply?" without overwriting local edits.

**FR-10 Impact analysis.** Before saving a role change, show exactly what changes: how many users
are affected, which grants are added and removed, and — critically — whether any user loses their
last path to a resource they are currently using.

**FR-11 Role explorer.** Answer both directions: "what can this role do?" and "who has this role?",
including through delegation and pending assignments.

**FR-12 Safe deletion.** A role with assignments cannot be deleted; it can be deactivated
(no new assignments, existing ones honoured) or replaced (assignments migrated to a chosen role in
one audited batch).

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Admin | a useful set of roles on day one | I am not authoring 18 permission matrices | New tenant seeds 18 standard roles from templates |
| US-2 | Admin | to clone "Teacher" into "Senior Teacher" | I start from something that works | Clone preview shows the copied grants; the copy starts inactive |
| US-3 | Admin | to bind Class Teacher to a specific section | one role serves 60 teachers | Assignment carries a scope binding; RLS honours it |
| US-4 | Principal | to grant an acting role for two weeks | cover during leave is not permanent | `valid_to` set; access ends at 00:00 with no human action |
| US-5 | HOD | to delegate my approval rights while on leave | work does not stall | Delegation with a deny list; both parties notified; auto-revoked on return |
| US-6 | Admin | to see who is affected before I save | I do not break 60 people at lunchtime | Impact panel: 62 users, +2 grants, −1 grant, 3 users lose `fees.export` |
| US-7 | Auditor | to see every role a user has ever held | I can reconstruct authority historically | Assignment history with windows and actors |
| US-8 | Admin | to retire a role safely | nobody is silently unpermissioned | Deletion refused; deactivate or migrate offered |
| US-9 | Security officer | to find every role that can export student data | I can review data-egress rights | Reverse lookup by resource+action across roles |
| US-10 | Vendor | to ship a new permission with an upgrade | tenants get it without losing edits | Template versioning offers a diff; never overwrites |

---

## 4. UI/UX Wireframe Description

**Role catalogue** (`/settings/roles`) — two panes. Left: roles grouped by category with a count
badge and a priority indicator; right: the selected role's matrix.

```
┌────────────────────┬──────────────────────────────────────────────────────────┐
│ Roles      [+ New] │ Class Teacher                     [Clone] [⋯]            │
│ [Search…]          │ Academic · Priority 40 · Standard · 62 users             │
│                    │ ┌──────────────────────────────────────────────────────┐ │
│ ▾ Leadership   (3) │ │ [Permissions] [Members 62] [Scope] [History]         │ │
│   Principal     18 │ ├──────────────────────────────────────────────────────┤ │
│   Vice Principal 4 │ │ Filter: [all] [granted] [changed]      Expand all ▾  │ │
│ ▾ Academic     (5) │ │                    View Create Edit Del Appr Exp Prn │ │
│ ▸ Class Teacher 62◀│ │ ▾ Students          ■     □    ▣   □    □    □    ■   │ │
│   Subject Teacher72│ │   ├ List            ✓     ·    ·   ·    ·    ·    ✓   │ │
│   Exam Coordinator3│ │   ├ Detail          ✓     ·    ✓   ·    ·    ·    ✓   │ │
│ ▾ Administrative(6)│ │   │  └ Aadhaar      ✗     ·    ·   ·    ·    ·    ·   │ │
│ ▾ Finance      (4) │ │   └ Scope: ● Assigned classes only                    │ │
│ ▾ Support      (3) │ │ ▸ Attendance        ■     ■    ■   □    □    ■    ■   │ │
│                    │ └──────────────────────────────────────────────────────┘ │
│                    │ ⚠ 62 users affected · +2 grants · −1 grant  [Preview]    │
│                    │                              [Discard]  [Save changes]   │
└────────────────────┴──────────────────────────────────────────────────────────┘
```

`■` all children granted · `▣` some · `□` none · `✗` explicit deny. The tri-state parent is what
makes a 400-node tree navigable: an administrator works at the level they care about and drills only
where they must.

**Members tab** — who holds the role, with binding, validity window, who assigned it, and whether it
came via delegation. Bulk revoke and bulk extend.

**Scope tab** — the default scope this role suggests when assigned, and which org units its
assignments are typically bound to.

**History tab** — every change to the role's grants, as a diff, with actor and reason.

**Impact preview dialog** — before save: affected users, grants added/removed, a warning list of
users who lose their *only* path to a resource, and an explicit "3 of these users used this
permission in the last 30 days" line drawn from activity logs. That last line is what turns a guess
into a decision.

---

## 5. Navigation Flow

```
/settings/roles
 ├── (index)                 catalogue + matrix (role selected via ?role=)
 ├── /new                    create (choose: blank · clone · from template)
 ├── /[id]
 │    ├── (index)            permissions matrix
 │    ├── /members           assignments
 │    ├── /scope             default scope
 │    └── /history           grant change log
 ├── /templates              vendor templates + available upgrades
 └── /delegations            active delegations across the tenant
```

Entry points: Settings → Roles · User detail → Roles tab → role name · Permission explorer → "which
role grants this?" · `⌘K` → role name.

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Role catalogue | `/settings/roles` | `roles.list` |
| S-2 | Permission matrix editor | `…/[id]` | `roles.detail` / `roles.edit` |
| S-3 | Impact preview | modal | `roles.edit` |
| S-4 | Members | `…/[id]/members` | `roles.detail.members` |
| S-5 | Scope defaults | `…/[id]/scope` | `roles.detail.scope` |
| S-6 | Grant history | `…/[id]/history` | `roles.detail.history` |
| S-7 | Create / clone | `…/new` | `roles.create` |
| S-8 | Templates & upgrades | `…/templates` | `roles.templates` |
| S-9 | Delegations | `…/delegations` | `roles.delegate` |
| S-10 | Delete / migrate dialog | modal | `roles.delete` |

---

## 7. Database Tables

**Migrated: `public.roles` → `iam.roles`** (view left behind for one release)

| Column | Type | Note |
|---|---|---|
| `id`, `school_id`, `name`, `description` | | Existing |
| `code` | `text not null` | Stable key; unique per tenant; what templates and seeds reference |
| `kind` | `text not null default 'custom'` | `system · standard · custom` (replaces `is_system`) |
| `category` | `text not null` | FR-3 |
| `priority` | `integer not null default 50` | FR-4; 0 = highest |
| `colour`, `icon` | `text null` | UI identity |
| `is_active` | `boolean not null default true` | Deactivated = no new assignments |
| `default_scope` | `text not null default 'own'` | Suggested scope at assignment time |
| `landing_page` | `text null` | Where members land after sign-in |
| `template_id`, `template_version` | | Provenance for FR-9 |
| `is_assignable_by_priority` | `integer null` | Minimum priority required to assign this role |
| `max_holders` | `integer null` | e.g. exactly one Principal |
| `created_by`, `updated_by`, `deleted_at` | | |

**New**

| Table | Purpose | Key columns |
|---|---|---|
| `iam.role_grants` | **The single grant table** (M4) | `role_id, resource_id, action, effect, scope, created_by` |
| `iam.role_templates` / `_grants` | Vendor catalogue, versioned | `code, name, category, priority, version, grants` |
| `iam.role_assignments` | = `iam.user_role_assignments` (M2) | with `scope_binding_id`, `valid_from/to`, `delegated_by` |
| `iam.scope_bindings` | Which units/classes an assignment covers | `assignment_id, org_unit_id, class_id, section_id, subject_id` |
| `iam.delegations` | FR-8 | `delegator_id, delegate_id, role_id, denied_resources text[], reason, valid_from, valid_to, revoked_at, revoked_by` |
| `iam.role_change_log` | FR-11/US-7 | `role_id, change jsonb, actor_id, reason, created_at` |

`role_permissions` (the old page × action table) is **migrated, not dropped**: migration I2 expands
each row into `role_grants` rows against the `module.page` resource nodes, so behaviour is
bit-identical on the day of the cutover. The old table is retained read-only for one release as a
reconciliation source.

---

## 8. Relationships

```
schools 1───* iam.roles 1───* iam.role_grants ───* iam.resources
iam.roles 1───* iam.role_assignments ───1 profiles
iam.role_assignments 1───* iam.scope_bindings ───1 iam.org_units | classes | sections
iam.role_templates 1───* iam.roles          (provenance, not a hard FK across tenants)
iam.delegations *───1 profiles (delegator, delegate)  *───1 iam.roles
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `roles_code_uq` | `unique (school_id, code) where deleted_at is null` | Stable reference |
| `roles_name_uq` | `unique (school_id, lower(name)) where deleted_at is null` | Human uniqueness |
| `roles_category_idx` | `(school_id, category, priority)` | Grouped catalogue render |
| `role_grants_role_idx` | `(role_id, resource_id, action)` | Matrix load |
| `role_grants_resource_idx` | `(resource_id, action)` | Reverse lookup: "who can export students?" |
| `assignments_active_idx` | `(profile_id) where valid_to is null or valid_to > now()` | Permission compile — hottest path |
| `assignments_role_idx` | `(role_id) where revoked_at is null` | Members tab, impact analysis |
| `assignments_expiry_idx` | `(valid_to) where valid_to is not null` | Expiry sweep |
| `delegations_active_idx` | `(delegate_id) where revoked_at is null and valid_to > now()` | Compile |
| `scope_bindings_assignment_idx` | `(assignment_id)` | Scope resolution |

---

## 10. Constraints

- `priority between 0 and 100`.
- `kind = 'system'` rows are immutable except `is_active` — enforced by trigger, not convention.
- `max_holders`: a trigger refuses an assignment that would exceed it, naming the current holders.
- Deleting a role with any live assignment raises with the count (FR-12).
- `delegations`: `delegate_id <> delegator_id`; `valid_to > valid_from`; `valid_to <= valid_from + interval '180 days'`; a delegation may not grant a resource the delegator lacks at creation *or* at use time (checked twice, because the delegator's own grant may be revoked mid-delegation).
- A role's `is_assignable_by_priority` may not be lower (more privileged) than the role's own priority — a role cannot be easier to give than to hold.
- Category and scope values are checked against enumerations mirrored in TypeScript, with a contract test asserting the two lists match.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/roles` | List; `?category=&kind=&active=` |
| `POST` | `/api/v1/roles` | Create; `{from_template?, clone_of?}` |
| `GET/PATCH/DELETE` | `/api/v1/roles/{id}` | Detail / update / delete (refused if held) |
| `GET` | `/api/v1/roles/{id}/grants` | The matrix |
| `PUT` | `/api/v1/roles/{id}/grants` | Replace the matrix wholesale, transactionally |
| `POST` | `/api/v1/roles/{id}/grants/preview` | Impact analysis without saving |
| `GET` | `/api/v1/roles/{id}/members` | Holders with bindings and windows |
| `POST` | `/api/v1/roles/{id}/migrate` | Move all assignments to another role |
| `GET` | `/api/v1/roles/reverse?resource=&action=` | Which roles grant this |
| `GET` | `/api/v1/role-templates` | Vendor catalogue + upgrade diffs |
| `POST` | `/api/v1/role-templates/{code}/apply` | Seed or upgrade |
| `POST/DELETE` | `/api/v1/delegations` | Create / revoke |

`PUT …/grants` takes the **whole** matrix and an `If-Match` on the role's `updated_at`. Partial
grant patching invites lost updates when two administrators edit adjacent branches, and a permission
system is the last place to tolerate a lost update.

---

## 12. Server Actions

```
features/access/roles/actions.ts
  createRole · updateRole · deleteRole · setRoleActive
  cloneRole(input)                        → { id }
  saveRoleGrants(input)                   → null      (transactional replace)
  previewGrantImpact(input)               → ImpactReport
  migrateRoleAssignments(input)           → { moved }
  applyRoleTemplate(input)                → { created, updated }
  createDelegation · revokeDelegation · extendDelegation
```

`saveRoleGrants` deletes and re-inserts inside one transaction, bumps `permission_version` for every
affected user, and enqueues the compiled-snapshot rebuild — one act, one audit row, one
notification wave.

---

## 13. Validation Rules

| Field | Rule |
|---|---|
| `name` | 2–60, unique per tenant case-insensitively |
| `code` | 2–40, `[a-z0-9_]`, unique, immutable after creation |
| `category` | from the enumeration |
| `priority` | 0–100; the author may not create a role with priority above their own highest |
| `max_holders` | ≥ 1, and ≥ current holder count |
| grants | every resource must exist and be `grantable`; every action must be valid *for that resource* (a field node has no `print`) |
| delegation | requested resources ⊆ delegator's effective grants; window ≤ 180 days |
| template apply | tenant must not have local edits that the upgrade would clobber — if it does, present a diff and require an explicit choice per grant |

---

## 14. Permission Matrix

| Resource | Owner | Admin | IT Admin | Principal | HOD | Auditor |
|---|---|---|---|---|---|---|
| `roles.list` | ✓ | ✓ | ✓ | ✓ view | ✓ view | ✓ view |
| `roles.create` | ✓ | ✓ | ▲ | — | — | — |
| `roles.edit` | ✓ | ▲ ≤ own priority | ▲ | — | — | — |
| `roles.delete` | ✓ | ▲ custom only | — | — | — | — |
| `roles.detail.members` | ✓ | ✓ | ✓ | ▲ campus | ▲ dept | ✓ view |
| `roles.assign` | ✓ | ▲ ≤ own | ▲ ≤ own | ▲ ≤ own, campus | — | — |
| `roles.delegate` | ✓ | ✓ | — | ✓ | ✓ own grants | — |
| `roles.templates` | ✓ | ✓ | ▲ | — | — | ✓ view |
| `roles.system_edit` | ✓ | — | — | — | — | — |

**System roles are editable by nobody but the platform owner** — and even then only through a
template version, never by direct grant edit. That is what keeps an upgrade path possible.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `role.created` / `.deleted` | admins, security | in-app |
| `role.grants_changed` | admins, security, **and every holder** | in-app; email to admins |
| `role.assigned` / `.revoked` | the user, admins | in-app, email |
| `role.assignment_expiring` | holder, assigner | in-app, email (T-7, T-1) |
| `role.assignment_expired` | holder, assigner | in-app |
| `delegation.created` | delegate, delegator, admins | in-app, email |
| `delegation.expiring` / `.revoked` | both parties | in-app |
| `role.template_upgrade_available` | admins | in-app |
| `role.privilege_escalation_blocked` | security, the attempting user's admin | in-app, email |

Telling *holders* that their role's grants changed is unusual and deliberate: a person whose
authority silently changes will otherwise discover it as a mysterious failure mid-task.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Assignment expiry | every 5 min | `valid_to < now()` → revoke, bump permission version, notify, audit |
| Delegation expiry | every 5 min | Same, plus notify both parties |
| Delegator grant lost | on grant change | Cascade-revoke any delegation that now exceeds the delegator's own rights |
| Employee relieved | on M1 status | Revoke all assignments and delegations |
| Seed on tenant creation | on `schools` insert | Apply the standard template set (18 roles) |
| Template upgrade check | weekly | Compare template versions; raise an offer, never auto-apply |
| Orphan grant sweep | nightly | Grants pointing at retired resources are flagged, not deleted |
| Unused-role report | monthly | Roles with zero assignments for 90 days flagged for retirement |
| Compile rebuild | on any grant/assignment/binding change | Rebuild affected users' snapshots |

---

## 17. Reports

Role inventory (role × category × priority × holders) · Role–permission matrix (the full grid, the
document auditors ask for) · Users by role · **Segregation-of-duty conflicts** (users holding two
roles from a configured conflict list, e.g. *Fee Collector* + *Fee Approver*) · Privileged-role
holders · Delegation register · Role change history · Unused roles · Template drift (local edits vs
vendor template) · Access-review pack (roles + assignments + scopes, per attestation cycle).

---

## 18. Dashboard Widgets

`roles_total` · `users_by_role` (bar) · `privileged_role_holders` (KPI + list) ·
`expiring_assignments` (list, 30-day horizon) · `active_delegations` (list) ·
`sod_conflicts` (alert card) · `roles_without_members` (KPI) · `recent_grant_changes` (feed) ·
`template_upgrades_available` (card).

---

## 19. Audit Logs

Grant changes are audited **as diffs, not as replacements**: saving a matrix writes one
`audit_logs` row whose `changes` is `{added: [...], removed: [...], modified: [...]}` plus the
affected-user count, not 400 rows of `false → true`. A permission audit nobody can read is not an
audit.

Events: `role.created`, `role.updated`, `role.deleted`, `role.activated/deactivated`,
`role.grants_changed`, `role.cloned`, `role.template_applied`, `role.assignments_migrated`,
`assignment.created/revoked/expired/extended`, `delegation.created/revoked/expired`,
`escalation.blocked`.

---

## 20. Activity Timeline

Per role: every grant diff, every membership change, every template application, rendered as
"+3 permissions, −1 permission · Asha Menon · 12 Aug, 14:22 · reason: exam duty" with an expander
showing the exact resource paths. Per user (M2): the same events filtered to their assignments.

---

## 21. Edge Cases

1. **Role edited while a member is mid-request** — the request completes under the grants it started with; the next request uses the new set (ADR-I9 makes the boundary explicit rather than accidental).
2. **User holds two roles with conflicting effects** — deny wins (ADR-I3), always, regardless of priority.
3. **Priority tie** — resolved by `code` ascending, deterministically, so a landing page never flickers.
4. **Deleting a role held only through delegation** — refused; delegations count as assignments.
5. **Delegator's role revoked mid-delegation** — delegation cascade-revoked within the same transaction.
6. **Circular delegation** (A→B→A) — refused; a delegate may not re-delegate at all in v1, stated as a deliberate limitation.
7. **`max_holders` reached** — assignment refused, current holders named, and "replace holder" offered as an explicit two-step act.
8. **Template upgrade conflicting with local edits** — per-grant diff with keep/take/merge; never a silent overwrite.
9. **Clone of a system role** — permitted; the clone is `custom` and loses its template link.
10. **Role with grants on a resource that no longer exists** — grant preserved and shown greyed as "retired resource"; not deleted, because a resource may return under the same path.
11. **Assignment with a scope binding to a deleted class** — the binding is invalid; the assignment falls back to `none` (not to `all`), and the user is flagged in a report. Failing closed is the only acceptable default here.
12. **Bulk assignment of 500 users** — chunked, one batch id, progress, resumable.
13. **A tenant deletes every administrator role** — impossible: the last grant of `roles.edit` is protected exactly like the last administrator (M2).
14. **Two admins edit the same matrix** — `If-Match` conflict, with a branch-level diff of what the other changed.
15. **Time-zone boundaries on `valid_to`** — evaluated in UTC in the database; displayed in tenant time with the zone named.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Duplicate name/code | 409 | "A role called 'Class Teacher' already exists." |
| Delete with members | 409 | "62 users hold this role. Migrate or deactivate it instead." + both buttons |
| Escalation attempt | 403 | "You cannot create a role with more access than your own." |
| System role edit | 403 | "System roles are maintained by Edu Orbiq. Clone it to make changes." |
| `max_holders` exceeded | 409 | "Only one user may hold Principal. Asha Menon holds it now." |
| Invalid action for resource | 422 | "The field 'Aadhaar' cannot be printed; it supports view only." |
| Concurrent matrix edit | 409 | Branch-level diff + Reload/Overwrite |
| Delegation exceeds delegator | 403 | Lists the specific resources not held |
| Template conflict | 409 | Per-grant diff, requires a choice |

---

## 23. Acceptance Criteria

- [ ] A new tenant is seeded with 18 standard roles whose grants are non-empty and sensible.
- [ ] The existing `role_permissions` rows migrate to `role_grants` with **zero** access change, verified by comparing `can()` decisions across a generated matrix of every user × every page × every action before and after.
- [ ] A user cannot create, edit or assign a role of higher priority than their own — enforced in SQL.
- [ ] Deny beats allow in every combination, proven by a truth-table test.
- [ ] Deleting a role with assignments is impossible via API, action and direct SQL.
- [ ] An expiring assignment removes access within 5 minutes with no human action.
- [ ] A delegation is revoked automatically when the delegator loses the underlying grant.
- [ ] Impact preview reports the correct affected-user count for a 500-member role in under 1 s.
- [ ] Saving a 400-node matrix writes exactly one audit row containing a readable diff.
- [ ] `system` roles cannot be modified by any tenant-side path.
- [ ] The matrix editor is fully keyboard-operable, including tri-state parents.
- [ ] The TypeScript category/scope/action enums and their SQL check constraints are proven identical by a contract test.

---

## 24. Future Enhancements

Attribute-based rules layered over roles (ABAC: "class teacher of the student's section") ·
role mining from activity logs to propose least-privilege roles · time-of-day and location
conditions on assignments · approval workflow for privileged role grants (two-person rule) ·
role expiry campaigns with attestation · cross-tenant role templates for trusts · simulation mode
("show me this screen as a Class Teacher") · automatic SoD conflict detection from grant overlap
rather than a configured list.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/roles/
│   ├── page.tsx                    catalogue (server)
│   ├── roles-manager.tsx           client shell
│   ├── permission-matrix.tsx       tri-state tree editor
│   ├── impact-preview.tsx
│   ├── new/page.tsx
│   ├── templates/page.tsx
│   ├── delegations/page.tsx
│   └── [id]/
│       ├── layout.tsx  page.tsx
│       ├── members/page.tsx
│       ├── scope/page.tsx
│       └── history/page.tsx
├── features/access/roles/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── matrix.ts        tree build, tri-state, diff
│   ├── impact.ts        affected users, last-path analysis
│   ├── templates.ts     seed + upgrade diff
│   └── delegation.ts
```

**Note.** `features/access/actions.ts` previously exported `roleSchema`; it is a `'use server'`
module, so the client received `undefined` and the role dialog crashed (see `00-README.md` §0.6).
Schemas now live in `features/access/schema.ts`. The structure above preserves that split.

---

## 26. Supabase RLS Policies

```sql
create policy roles_select on iam.roles
for select to authenticated
using (school_id = (select public.current_school_id()) and deleted_at is null);

create policy roles_write on iam.roles
for all to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.can('roles.edit'))
  and kind <> 'system'
  and priority >= (select iam.my_highest_priority())     -- cannot touch a role above you
)
with check (
  school_id = (select public.current_school_id())
  and kind <> 'system'
  and priority >= (select iam.my_highest_priority())
);

create policy role_grants_write on iam.role_grants
for all to authenticated
using (exists (
  select 1 from iam.roles r
  where r.id = role_id
    and r.school_id = (select public.current_school_id())
    and (select iam.can('roles.edit'))
    and r.kind <> 'system'
));
```

`iam.my_highest_priority()` is `stable security definer set search_path = ''` and reads the compiled
snapshot. The escalation guard lives in **both** the policy and
`iam.assert_can_grant()`, because a policy protects the row and the function protects the
*semantics* — a user could otherwise assign an allowed role with a disallowed scope.

---

## 27. Performance Optimizations

The matrix editor loads the resource tree once (it is tenant-invariant and cacheable for a day) and
only the role's grant rows per selection · tri-state parents computed client-side from a flat grant
set, never by 400 queries · impact analysis runs as one CTE against the compiled snapshot, not a
per-user loop · `PUT grants` diffs server-side and writes only changed rows · the permission
compile is enqueued, not run inline, so saving a role returns in <300 ms even for 500 members ·
role catalogue served from a `cache()`d query with counts via a lateral aggregate ·
`role_grants_resource_idx` makes the reverse lookup an index scan.

---

## 28. Mobile App API Requirements

The mobile app never renders the matrix editor; it consumes only decisions.

`GET /api/v1/me/permissions` returns `{version, resources: {"students.list": ["view","export"], …},
scopes: {"students.list": {"type":"assigned","classes":[…]}}}` — flat, ETagged on
`permission_version`, ≤ 8 KB gzipped for a typical teacher. The app hides controls it lacks and
**never** treats the manifest as authorisation: the server re-checks every call. Role changes push a
silent notification that invalidates the manifest so authority changes take effect without a relaunch.
