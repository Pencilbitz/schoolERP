# M5 — Organization Hierarchy

> **One tree, not five tables** (ADR-I5). Trust, school, campus, branch, department and
> sub-department are the same shape — a named unit with a parent, a head, and members. The moment
> they are five tables, every scope resolution, every approval route and every org chart has to know
> which of five joins to make.

---

## 1. Business Objective

Give the ERP a machine-readable model of the institution so that access, approval and reporting can
all be derived from structure rather than re-entered by hand for each.

This is not an org chart feature. It is the **substrate the permission engine resolves scope
against** (M4), the graph **approval routing walks** (M10), and the axis **every report groups by**
(M16). A department head's access, an expense approval path, and a headcount-by-campus report should
all read the same tree; today none of them can, because the tree does not exist.

**What exists:** `departments` (flat, name only), `designations` (belongs to a department),
`branches` (name/address/phone/is_main — and *not on the RLS path, not in the session, not on
`staff`*). There is no trust, no campus, no sub-department, no head of unit, no reporting line, no
approval hierarchy.

**Value:** structure entered once, consumed by authorization, workflow and analytics.

---

## 2. Functional Requirements

**FR-1 Unit tree.** A single `iam.org_units` table with `type ∈ {trust, school, campus, branch,
zone, department, sub_department}` and a self-referencing parent. Depth is unbounded in the schema
and constrained by policy (default 8).

**FR-2 Type rules.** A configurable containment matrix declares which types may parent which —
a department may not contain a campus. Rules are data, not code, so a customer with an unusual
structure is a configuration change.

**FR-3 Closure table.** `iam.org_closure(ancestor_id, descendant_id, depth)` maintained by trigger,
giving O(1) "is X under Y" — the operation scope resolution performs on every scoped query.

**FR-4 Trust level.** A trust groups several schools. It is **not** a tenancy axis: `school_id`
remains the RLS key everywhere (ADR-I5). Cross-school visibility for a trust administrator is a
*scope* (`trust`) resolved through the closure table, plus an explicit multi-school assignment.

**FR-5 Unit head.** Every unit may name a head (a `staff` row) with a validity window and an
optional deputy. The head is who approvals route to by default and who holds `department` scope.

**FR-6 Membership.** An employee's placement (M1) points at exactly one unit; the tree gives every
ancestor for free. Secondary memberships (a teacher in both Science and the Exam Cell) are supported
as additional, non-primary placements.

**FR-7 Reporting structure.** A *separate* graph from the unit tree, because who you report to is
not always who you sit under — a campus IT officer may report to the trust CTO. Modelled as
`staff.reports_to_id` with cycle prevention, visualised alongside the unit tree.

**FR-8 Approval hierarchy.** Derived by default from the reporting graph and the unit tree
(escalate to unit head, then parent unit head), overridable per approval type (M10).

**FR-9 Designations and grades.** Designation belongs to a unit type or a specific unit; grade is a
tenant-wide band. Both feed default role templates so placing an employee suggests their access.

**FR-10 Restructure.** Move a unit (with its subtree), merge two units, split a unit, deactivate a
unit — each with an impact preview covering affected employees, permissions, pending approvals and
historical records, and each executed as one audited batch.

**FR-11 Effective dating.** Structure changes carry an effective date; history is preserved so a
report "as of last March" reconstructs the structure of last March.

**FR-12 Visualisation.** An interactive org chart with two toggleable overlays — unit structure and
reporting lines — searchable, exportable, printable.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Trust admin | to see all four schools in one tree | I can compare campuses | Trust node with school children; scope `trust` resolves via closure |
| US-2 | Admin | to add a campus under my school | multi-campus growth is supported | Type rules permit school→campus; staff can be placed there |
| US-3 | Admin | to nest sub-departments | Science → Physics/Chemistry | Arbitrary depth; breadcrumbs show the path |
| US-4 | Principal | to name a head of department | approvals route automatically | Head set with window; M10 routes to them without configuration |
| US-5 | HOD | to see my department and everything under it | I manage a sub-tree | Scope `department` expands through the closure table |
| US-6 | Admin | to move Physics from Science to Applied Sciences | reorganisation is one act | Subtree moves; 14 staff re-parented; preview shown first; one audit batch |
| US-7 | Admin | to merge two departments | a merger is not 40 manual edits | Members, designations, heads and approvals migrate; source deactivated, not deleted |
| US-8 | Auditor | to know the structure as of 31 March | historical reports reconcile | Effective-dated units and placements reconstruct any date |
| US-9 | Admin | to see the org chart | I can explain the school | Pannable chart, 2,000 nodes, export PNG/PDF |
| US-10 | Admin | to be stopped from deleting a unit with staff | I do not orphan 30 people | Deletion refused, deactivate/migrate offered |

---

## 4. UI/UX Wireframe Description

**Organization** (`/settings/organization`) — split view: tree on the left, unit detail on the right.

```
┌───────────────────────────┬───────────────────────────────────────────────────┐
│ Organization    [+ Unit]  │ Science Department              [Edit] [⋯]        │
│ [Search…]  [⊞ Expand all] │ Department · under Main Campus · Active           │
│                           │ ┌───────────────────────────────────────────────┐ │
│ ▾ 🏛 Greenwood Trust      │ │ [Overview] [Members 14] [Sub-units 2] [History]│ │
│   ▾ 🏫 Greenwood Intl     │ ├───────────────────────────────────────────────┤ │
│     ▾ 📍 Main Campus      │ │ Head of unit    Ravi Kulkarni    since Apr 26 │ │
│       ▾ 🏢 Academic Block │ │ Deputy          Neha Iyer                     │ │
│         ▾ 📚 Science  14 ◀│ │ Code            SCI                           │ │
│           📚 Physics    6 │ │ Members         14 (12 teaching, 2 support)   │ │
│           📚 Chemistry  5 │ │ Sub-units       Physics (6), Chemistry (5)    │ │
│         ▸ 📚 Mathematics 9│ │ Designations    5 defined                     │ │
│       ▸ 🏢 Admin Block    │ │ Cost centre     CC-204                        │ │
│     ▸ 📍 North Campus     │ │ Effective from  01 Apr 2026                   │ │
│   ▸ 🏫 Greenwood Public   │ └───────────────────────────────────────────────┘ │
│                           │ ⚠ Moving this unit affects 14 staff, 3 pending   │
│  [Structure] [Reporting]  │   approvals and 5 role scope bindings.           │
└───────────────────────────┴───────────────────────────────────────────────────┘
```

Drag-and-drop within the tree triggers the **impact preview** before anything moves — the preview is
the feature; the drag is just the gesture.

**Org chart** (`/settings/organization/chart`) — node cards with unit name, head photo, member
count; two overlay toggles (Structure / Reporting); zoom, fit, focus-on-search, collapse depth,
export. Rendered from the closure table one level at a time and virtualised past 300 visible nodes.

**Restructure wizard** — Move / Merge / Split / Deactivate, each with: choose target → preview
impact (staff, placements, scope bindings, pending approvals, historical references) → set effective
date → confirm with a typed unit name.

**Type rules editor** (`/settings/organization/types`) — the containment matrix as a grid, with the
consequences of each change stated ("allowing Department → Campus would permit …").

---

## 5. Navigation Flow

```
/settings/organization
 ├── (index)                    tree + unit detail
 │    └── ?unit=<id>            selection is URL state
 ├── /chart                     org chart
 ├── /types                     containment rules
 ├── /designations              designation catalogue (M11)
 ├── /grades                    salary/seniority bands
 └── /restructure               move · merge · split wizard

/hr/org-chart                   the same chart, HR entry point (read-only)
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Org tree + detail | `/settings/organization` | `organization.list` |
| S-2 | Unit form | modal | `organization.create` / `.edit` |
| S-3 | Members tab | inline | `organization.detail.members` |
| S-4 | Head assignment | modal | `organization.detail.head` |
| S-5 | History tab | inline | `organization.detail.history` |
| S-6 | Org chart | `…/chart` | `organization.chart` |
| S-7 | Restructure wizard | `…/restructure` | `organization.restructure` |
| S-8 | Impact preview | modal | `organization.restructure` |
| S-9 | Type rules | `…/types` | `organization.types` |
| S-10 | Designations | `…/designations` | `organization.designations` |
| S-11 | Grades | `…/grades` | `organization.grades` |

---

## 7. Database Tables

```sql
create table iam.org_units (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  parent_id       uuid references iam.org_units(id) on delete restrict,
  type            text not null,        -- trust|school|campus|branch|zone|department|sub_department
  code            text not null,
  name            text not null,
  short_name      text,
  description     text,
  head_staff_id   uuid references public.staff(id) on delete set null,
  deputy_staff_id uuid references public.staff(id) on delete set null,
  head_since      date,
  cost_centre     text,
  address         text, phone text, email text,
  timezone        text,                 -- a campus may differ from the tenant default
  is_active       boolean not null default true,
  effective_from  date not null default current_date,
  effective_to    date,
  sort_order      integer not null default 0,
  path            ltree,                -- materialised path, maintained by trigger
  depth           smallint not null default 0,
  meta            jsonb not null default '{}'::jsonb,
  created_at, updated_at, created_by, updated_by, deleted_at
);

create table iam.org_closure (
  ancestor_id   uuid not null references iam.org_units(id) on delete cascade,
  descendant_id uuid not null references iam.org_units(id) on delete cascade,
  depth         smallint not null,
  primary key (ancestor_id, descendant_id)
);

create table iam.org_type_rules (
  school_id uuid not null, parent_type text not null, child_type text not null,
  is_allowed boolean not null default true,
  primary key (school_id, parent_type, child_type)
);

create table iam.org_unit_history (
  id, unit_id, change_kind,          -- created|renamed|moved|merged|split|head_changed|deactivated
  from_parent_id, to_parent_id, from_values jsonb, to_values jsonb,
  effective_on date not null, actor_id, reason text, batch_id uuid, created_at
);

create table iam.org_restructure_batches (
  id, school_id, kind, source_ids uuid[], target_id, effective_on,
  affected_staff integer, affected_bindings integer, affected_approvals integer,
  status,                              -- previewed|committed|reverted
  performed_by, performed_at, reversible_until
);

-- Trust administrators reach several schools without changing the tenancy key.
create table iam.multi_school_access (
  profile_id uuid not null, school_id uuid not null, trust_unit_id uuid not null,
  granted_by uuid, valid_from, valid_to, reason text,
  primary key (profile_id, school_id)
);
```

`departments` and `branches` are **migrated into** `org_units` (types `department` and `branch`) by
migration I3, with compatibility views retained for one release so existing queries keep working.
`designations` gains `org_unit_id` alongside its existing `department_id`.

---

## 8. Relationships

```
schools 1───* iam.org_units (tree via parent_id, flattened into org_closure)
iam.org_units 1───1 staff        (head_staff_id, deputy_staff_id)
iam.org_units 1───* staff        (placement — staff.org_unit_id)
iam.org_units 1───* designations · hr_grades(scoped) · approval_rules (M10)
iam.org_units 1───* iam.scope_bindings   ← the link that makes M4 scope work
profiles      *───* schools via iam.multi_school_access   (trust administrators)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `org_units_school_type_idx` | `(school_id, type) where deleted_at is null` | Tree load by level |
| `org_units_parent_idx` | `(parent_id, sort_order)` | Children of a node |
| `org_units_code_uq` | `unique (school_id, code) where deleted_at is null` | Stable reference |
| `org_units_path_gist` | `gist (path)` | Subtree queries via `path <@ 'a.b'` |
| `org_closure_desc_idx` | `(descendant_id, depth)` | "All ancestors of X" — the scope check |
| `org_closure_anc_idx` | `(ancestor_id, depth)` | "All descendants of Y" — the expansion |
| `org_units_head_idx` | `(head_staff_id) where head_staff_id is not null` | "Which units does Ravi head?" |
| `multi_school_idx` | `(profile_id) where valid_to is null or valid_to > now()` | Trust access resolution |

Both an `ltree` materialised path **and** a closure table, deliberately: `ltree` makes subtree
*filtering* an index scan in SQL that humans can read; the closure table makes the *depth-aware*
ancestor test a primary-key lookup, which is what RLS runs per statement. Each is cheap to maintain
and they serve different queries.

---

## 10. Constraints

- `parent_id <> id`; a trigger rejects any move that would place a unit under its own descendant.
- Containment checked against `org_type_rules` by trigger on insert and on move.
- Exactly one unit of type `school` per tenant, and it is the tree root unless a `trust` exists above it.
- `depth <= 8` by default, configurable per tenant, enforced in the database.
- `code` unique per tenant; immutable once staff are placed.
- `head_staff_id` must be an active employee, and — by default — a member of the unit or an ancestor. A cross-unit head is allowed but requires an explicit override flag, because it is usually a mistake.
- Deleting a unit with placements, sub-units, designations or scope bindings is refused.
- `effective_to is null or effective_to > effective_from`.
- `iam.org_closure` is written **only** by triggers; a rule blocks direct writes.
- `multi_school_access` requires the target school to be a descendant of `trust_unit_id`.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/org-units` | `?type=&parent=&depth=&include_inactive=` |
| `GET` | `/api/v1/org-units/tree` | Whole tree or a subtree; `?root=&depth=` |
| `POST` | `/api/v1/org-units` | Create |
| `GET/PATCH` | `/api/v1/org-units/{id}` | Detail / update |
| `POST` | `/api/v1/org-units/{id}/move` | `{new_parent_id, effective_on, reason}` |
| `POST` | `/api/v1/org-units/{id}/head` | `{staff_id, deputy_id, since}` |
| `POST` | `/api/v1/org-units/merge` | `{source_ids[], target_id, effective_on}` |
| `POST` | `/api/v1/org-units/split` | `{source_id, new_units[], member_map}` |
| `POST` | `/api/v1/org-units/restructure/preview` | Impact without committing |
| `POST` | `/api/v1/org-units/restructure/{batch}/revert` | Within the reversible window |
| `GET` | `/api/v1/org-units/{id}/members` | With `?include_descendants=true` |
| `GET` | `/api/v1/org-chart` | Chart-shaped payload with reporting overlay |
| `GET` | `/api/v1/org-units/as-of?date=` | Historical reconstruction |

---

## 12. Server Actions

```
features/organization/actions.ts
  createUnit · updateUnit · deactivateUnit · reactivateUnit
  moveUnit(input)                → null          organization.restructure
  mergeUnits(input)              → { moved }     organization.restructure
  splitUnit(input)               → { created }   organization.restructure
  previewRestructure(input)      → ImpactReport  organization.restructure
  revertRestructure(batchId)     → null          organization.restructure
  setUnitHead · clearUnitHead
  saveTypeRules
  grantMultiSchoolAccess · revokeMultiSchoolAccess
```

Every restructure runs inside one transaction that: moves the subtree, rebuilds the affected closure
rows, re-points placements, revalidates scope bindings, re-routes pending approvals, writes one
history row per unit with a shared `batch_id`, and enqueues a permission recompile for every
affected user. Partial restructures are the failure mode that produces orphaned access, so there is
no partial path.

---

## 13. Validation Rules

| Field | Rule |
|---|---|
| `name` | 2–100; unique among siblings (case-insensitive) |
| `code` | 2–20, `[A-Z0-9-]`, unique per tenant, immutable once occupied |
| `type` | from the enumeration; permitted under the parent by `org_type_rules` |
| `parent_id` | exists, same tenant, not a descendant of this unit, depth within limit |
| `head_staff_id` | active employee; warn if not a member of this unit or an ancestor |
| `effective_from` | not more than 12 months ahead; not before the parent's `effective_from` |
| move | target must accept this type; combined depth within limit; no cycle |
| merge | all sources same type and same parent, or an explicit override with a reason |
| split | every member of the source assigned to exactly one new unit — no member left unassigned |
| deactivate | no active placements, sub-units, or pending approvals routed here |

---

## 14. Permission Matrix

| Resource | Owner | Admin | Principal | HOD | HR Manager | Auditor |
|---|---|---|---|---|---|---|
| `organization.list` | ✓ | ✓ | ✓ campus | ✓ own subtree | ✓ | ✓ view |
| `organization.create` | ✓ | ✓ | ▲ under own campus | — | — | — |
| `organization.edit` | ✓ | ✓ | ▲ own campus | ▲ own unit, name/description only | — | — |
| `organization.delete` | ✓ | ▲ | — | — | — | — |
| `organization.restructure` | ✓ | ▲ | — | — | — | — |
| `organization.detail.head` | ✓ | ✓ | ▲ campus | — | ▲ | ✓ view |
| `organization.detail.members` | ✓ | ✓ | ▲ campus | ▲ subtree | ✓ | ✓ view |
| `organization.chart` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `organization.types` | ✓ | ▲ | — | — | — | ✓ view |
| `organization.multi_school` | ✓ | — | — | — | — | ✓ view |

Restructure is deliberately narrow. It is the single most destructive operation in this phase — it
silently changes who can see what across the whole tenant.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `org.unit_created` | admins | in-app |
| `org.unit_moved` | affected members, both heads, admins | in-app, email |
| `org.units_merged` / `.split` | all affected members, heads, admins | in-app, email |
| `org.head_assigned` / `.removed` | new head, previous head, unit members | in-app, email |
| `org.unit_deactivated` | members (should be none), admins | in-app |
| `org.restructure_committed` | admins, security | in-app, email — with the affected counts |
| `org.scope_bindings_invalidated` | security, admins | in-app, email — **loud**, this is an access event |
| `org.multi_school_granted` / `.revoked` | user, admins of both schools | in-app, email |

`scope_bindings_invalidated` matters more than it looks: a restructure that orphans a binding causes
users to *lose* access silently (fail closed, M4 §21.4). Telling somebody is the difference between
a five-minute fix and a week of confused tickets.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Closure maintenance | insert/move/delete of a unit | Rebuild closure rows for the subtree, transactionally |
| Path maintenance | same | Recompute `ltree` path and `depth` for the subtree |
| Placement follow | unit moved | Placements keep their unit; ancestors change implicitly — no rewrite needed (the point of the tree) |
| Scope revalidation | unit moved/merged/deactivated | Re-check every binding touching the subtree; invalidate and notify the invalid ones |
| Permission recompile | any of the above | Enqueue affected users (M4) |
| Approval re-routing | unit moved / head changed | Pending approvals re-resolved; in-flight ones keep their original approver (M10) |
| Head vacancy | head relieved (M1) | Deputy promoted if set, else escalate to parent unit head; notify |
| Effective-date activation | daily 00:05 | Units whose `effective_from` is today become active; `effective_to` passed become inactive |
| Empty-unit report | weekly | Units with zero members for 60 days flagged for cleanup |
| Restructure window | daily | `reversible_until` passed → batch sealed |

---

## 17. Reports

Organization structure (indented, with codes, heads and member counts) · Headcount by unit with
roll-up totals at every level · Units without a head · Units without members · Span of control
(direct reports per manager, with outliers flagged) · Reporting-line exceptions (reports-to outside
the unit subtree) · Structure change history · Structure as of a date · Designation coverage per
unit · Scope-binding coverage (which units are actually referenced by permission bindings — the
report that shows whether the tree is doing its job).

---

## 18. Dashboard Widgets

`org_depth_and_breadth` (KPI: levels, units, average span) · `headcount_by_unit` (treemap) ·
`units_without_head` (list) · `units_without_members` (KPI) · `span_of_control_outliers` (list) ·
`recent_structure_changes` (feed) · `pending_restructure_batches` (card) ·
`invalid_scope_bindings` (alert card — red, always visible to admins).

---

## 19. Audit Logs

One `audit_logs` row per unit change; one `org_unit_history` row per structural event with the
effective date; one `org_restructure_batches` row per multi-unit operation tying them together.

A restructure that touches 40 units writes 40 history rows sharing a `batch_id` and **one** audit row
summarising it — "Moved Physics and 3 sub-units from Science to Applied Sciences; 14 staff, 5 scope
bindings, 3 approvals affected" — with the detail reachable by the batch. Forty audit rows is not an
audit trail, it is noise.

---

## 20. Activity Timeline

Per unit: creation, renames, moves, head changes, member arrivals and departures, sub-unit changes,
deactivation — with actor, reason and effective date. Per tenant: a global structure timeline used
by the "as of" reconstruction and by auditors asking when a department came into existence.

---

## 21. Edge Cases

1. **Move creating a cycle** — refused by trigger, offending path named.
2. **Move exceeding depth limit** — refused with the resulting depth stated.
3. **Move of a unit whose head sits outside the new subtree** — allowed, flagged in the preview.
4. **Merge of units with different types** — refused unless overridden with a reason.
5. **Merge where both units have heads** — the wizard requires an explicit choice; there is no "first one wins".
6. **Split leaving a member unassigned** — refused; every member must land somewhere.
7. **Deactivating a unit with pending approvals** — refused; the approvals must be reassigned first, and the wizard offers to do it.
8. **Scope binding to a deactivated unit** — binding becomes invalid → scope resolves to `none` (fail closed), user notified, report raised.
9. **Trust administrator whose school is removed from the trust** — `multi_school_access` revoked in the same transaction.
10. **Two campuses in different timezones** — unit-level `timezone` overrides the tenant default for attendance windows and scheduled jobs; dates remain tenant-local for HR records.
11. **Historical report crossing a restructure** — resolved through `org_unit_history` effective dates, not current structure. A March report shows March's departments.
12. **Unit renamed after a report was scheduled** — the report references the id and shows the current name with the historical name in a footnote.
13. **Concurrent moves of overlapping subtrees** — serialised by a lock on the common ancestor; the loser retries and is shown the new structure.
14. **Tenant with no departments at all** — the tree is just the school node; placement is optional until a department exists.
15. **Very wide unit (300 direct children)** — the tree virtualises children and paginates at 100 with a "show more"; the chart collapses by default.
16. **`is_main` on the legacy `branches` table** — migrated to a `is_primary` flag on the branch-typed unit; exactly one per school, enforced.
17. **Restructure reverted after placements changed** — revert is refused if any affected placement was modified after the batch; the wizard explains which.
18. **Designation attached to a merged-away unit** — re-pointed to the surviving unit, with a name collision resolved by suffixing and reported.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Cycle | 409 | "This would place Science inside its own sub-department Physics." |
| Type not permitted | 422 | "A Department cannot contain a Campus. Change the type rules if this is intended." |
| Depth exceeded | 422 | "This would create a 9-level structure; the limit is 8." |
| Duplicate code | 409 | "Code SCI is already used by Science Department." |
| Delete with dependents | 409 | "14 staff, 2 sub-units and 5 permission bindings reference this unit." |
| Deactivate with pending approvals | 409 | Lists them with a "reassign" action |
| Head not in unit | 422 (warning) | Allowed with `?allow_external_head=true`, warned in preview |
| Concurrent restructure | 409 | "The structure changed while you were previewing. Review the new impact." |
| Revert outside window | 410 | "This restructure was sealed on 12 Aug and can no longer be reverted." |

---

## 23. Acceptance Criteria

- [ ] `departments` and `branches` migrate into `org_units` with every existing FK preserved via compatibility views, and no query in the app breaks.
- [ ] `staff.org_unit_id` and `staff.branch_id` are populated for every employee that had a department or branch.
- [ ] The closure table is correct after 1,000 randomised create/move/delete operations, verified against a recursive CTE.
- [ ] A cycle is impossible via API, action and direct SQL.
- [ ] Type rules are enforced by the database, not only the form.
- [ ] Moving a subtree of 50 units with 400 staff completes in one transaction under 3 s.
- [ ] Every restructure produces one audit row, N history rows and one batch row.
- [ ] Scope bindings invalidated by a restructure resolve to `none`, never to `all` — proven by test.
- [ ] "As of" reconstruction returns the correct structure for any past date, tested against a recorded sequence of changes.
- [ ] `iam.in_scope()` with a `department` scope correctly includes descendants, verified by direct SQL as a scoped role.
- [ ] Org chart renders 2,000 nodes with no main-thread block over 100 ms.
- [ ] Trust-level access reaches exactly the schools listed in `multi_school_access` and no others — verified by attempting a sibling school as a trust admin.
- [ ] Deleting the last `school`-typed unit is impossible.

---

## 24. Future Enhancements

Matrix organisations (an employee with two managers for different functions) · position management
(budgeted headcount per unit, filled vs vacant) · unit-level budgets and cost-centre roll-up ·
geographic hierarchy separate from administrative hierarchy · effective-dated *future* restructures
scheduled in advance with automatic activation · org simulation ("what if we merge these two?") with
permission diff · import from an HRIS · unit-level branding and localisation overrides.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/organization/
│   ├── page.tsx                    tree + detail (server; ?unit= is URL state)
│   ├── org-tree.tsx                client: virtualised tree, drag-and-drop
│   ├── unit-detail.tsx             client: tabs
│   ├── unit-form.tsx
│   ├── chart/page.tsx  org-chart-view.tsx
│   ├── restructure/page.tsx  restructure-wizard.tsx  impact-preview.tsx
│   ├── types/page.tsx              containment matrix
│   ├── designations/page.tsx       (M11)
│   └── grades/page.tsx
├── features/organization/
│   ├── queries.ts        tree, closure, members, as-of
│   ├── actions.ts        'use server' — functions only
│   ├── schema.ts         Zod
│   ├── types.ts          client-safe OrgUnit, OrgTreeNode
│   ├── tree.ts           build, flatten, depth, path helpers (pure, shared)
│   ├── restructure.ts    move/merge/split planners + impact analysis
│   └── components/
└── lib/org/closure.ts    ancestor/descendant helpers mirrored from SQL
```

---

## 26. Supabase RLS Policies

```sql
create policy org_units_select on iam.org_units
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and deleted_at is null
  and (
    (select iam.scope_of('organization.list','view')) = 'all'
    or exists (                                    -- within the caller's subtree
      select 1 from iam.org_closure c
      where c.descendant_id = iam.org_units.id
        and c.ancestor_id = any ((select iam.scope_ids('organization.list','view')))
    )
  )
);

create policy org_units_write on iam.org_units
for all to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.can('organization.edit'))
)
with check (school_id = (select public.current_school_id()));
```

`iam.org_closure` is readable to any authenticated user of the tenant (it holds no data beyond
structure that `org_units` already gates) and writable by nobody — triggers only.

**Trust access** does not weaken this: a trust administrator receives an additional `school_id` in
their session's allowed set via `multi_school_access`, and `public.current_school_id()` is replaced
by `public.current_school_ids()` returning an array, with every policy switching from `=` to
`= any(...)`. That is a one-line change per policy and is applied in migration I3 across all
existing policies at once, so the two forms never coexist.

---

## 27. Performance Optimizations

Closure table makes ancestor tests a primary-key lookup — the single most important optimisation
here, because M4's `in_scope()` runs it on every scoped statement · `ltree` + GiST for subtree
filtering in reporting queries · tree loaded one level at a time; the chart never fetches 2,000
nodes at once · member counts maintained as a denormalised `member_count` refreshed by trigger
rather than counted per render · `cache()` on the tree query so one render issues one fetch ·
restructure rebuilds only the affected subtree's closure rows, not the whole table ·
`scope_ids` pre-expanded through the closure at permission-compile time so RLS does no recursion ·
the tree is tenant-invariant between changes and cached client-side against a structure version.

---

## 28. Mobile App API Requirements

`GET /api/v1/org-units/tree?depth=2` — the app rarely needs the whole tree; two levels covers a
department picker. `GET /api/v1/org-units/{id}/members?include_descendants=` for a unit directory.
`GET /api/v1/me/org-context` returns the caller's unit, its ancestors and their heads — enough to
render "my department", route a request, and show a reporting line without fetching the tree.

Payloads carry `structure_version`; the app caches the tree and refetches only when it changes.
Chart rendering is web-only — a 2,000-node canvas is not a phone experience; mobile shows the
caller's local slice (their unit, its parent, its children) with a "view full chart" web link.
