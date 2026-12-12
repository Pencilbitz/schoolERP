# M11 — Department Management

> **Relationship to M5.** The org tree (M5) owns *structure* — parents, closure, moves, scope
> resolution. This module owns what hangs off a department: its **designations, grades, member
> allocation, head, and its own settings**. They are separated because the tree is infrastructure
> consumed by the permission engine, while this is the day-to-day HR screen. One table
> (`iam.org_units`), two documents, no duplication.

---

## 1. Business Objective

Make the department the unit an HR officer and a head of department actually work in: a place with a
staff list, a designation ladder, a head, a budget line and settings, rather than a name in a
dropdown.

**What exists:** `departments` is `(id, school_id, name, created_at)` — four columns, flat, no head,
no code, no settings. `designations` is `(id, school_id, department_id, name, created_at)`. `staff`
carries `department_id`/`designation_id` **and** denormalised `department`/`designation` text
columns whose comment says "kept in sync by the app" — with no trigger, no constraint, and therefore
no guarantee. That drift is a live data-integrity risk today: a renamed department leaves stale text
on every staff row.

**Value:** departments that carry the information the rest of the ERP needs, and one source of truth
for the names.

---

## 2. Functional Requirements

**FR-1 Department as an org unit.** Migrated into `iam.org_units` with `type='department'` or
`'sub_department'`, gaining parent, code, head, closure and effective dating for free.

**FR-2 Designation ladder.** Designations belong to a department (or to a department *type*, so
"Head of Department" need not be created 12 times), carry a grade, a level, a headcount cap, a
default role template and a required-qualification set.

**FR-3 Grades.** Tenant-wide seniority/salary bands with a level, a range, and the designations
mapped to them. Grade is what makes "who is senior to whom" answerable without parsing job titles.

**FR-4 Member allocation.** Primary placement (one) plus secondary allocations (many) with a
percentage of time, so a teacher who is 70% Science and 30% Exam Cell is representable — and so
headcount reports can choose between headcount and FTE.

**FR-5 Head and deputy.** With validity windows, automatic approval routing (M10), and automatic
`department` scope for the holder (M4).

**FR-6 Department settings.** Per-department overrides: approval defaults, working hours, holiday
calendar, notification recipients, cost centre, budget line.

**FR-7 Denormalisation, made safe.** Keep the denormalised `staff.department`/`designation` text for
list performance, but maintain it by **trigger**, not by hope. Add a reconciliation job and a drift
report.

**FR-8 Department directory.** Members with designation, grade, allocation and reporting line;
filterable, exportable, respecting M4 scope.

**FR-9 Vacancy view.** Designations with a headcount cap show filled versus budgeted — the first
step toward position management (§24).

**FR-10 Lifecycle.** Create, rename, move (M5), merge, split, deactivate — with the impact preview
M5 specifies, extended here to cover designations and allocations.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | HR manager | departments with codes and heads | they are referable and accountable | Code unique per tenant; head with window |
| US-2 | HR manager | sub-departments | Science splits into Physics and Chemistry | Arbitrary nesting via M5 |
| US-3 | HR manager | a designation ladder with grades | promotions have a path | Designation → grade → level |
| US-4 | HOD | to see my department's staff | I manage my team | Directory scoped by M4 `department` |
| US-5 | HR manager | to allocate a teacher across two departments | reality is representable | Secondary allocation with a percentage |
| US-6 | Principal | headcount vs budgeted | I can plan hiring | Vacancy view per designation |
| US-7 | HR officer | a renamed department to update everywhere | reports do not disagree | Trigger-maintained denormalisation + drift report |
| US-8 | HOD | department-specific working hours | the lab runs different shifts | Department settings override |
| US-9 | HR manager | to merge two departments | a restructure is one act | M5 merge, extended to designations and allocations |
| US-10 | Auditor | department membership as of a date | historical reports reconcile | Effective-dated placements (M1) |

---

## 4. UI/UX Wireframe Description

**Departments** (`/settings/organization/departments` — a filtered view of the M5 tree)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Departments                                    [Export] [+ Department]    │
│ ┌────────┬────────┬────────┬────────┬────────┐                            │
│ │ Depts  │ Sub    │ Staff  │ Vacant │No head │                            │
│ │   12   │   7    │  248   │   14   │   2 ⚠  │                            │
│ └────────┴────────┴────────┴────────┴────────┘                            │
│ [Search…] [Campus ▾] [Has head ▾]                                         │
├───────────────────────────────────────────────────────────────────────────┤
│ Department        Code  Head            Members  FTE    Vacant  Grades    │
│ ▾ Science         SCI   Ravi Kulkarni      14    13.4     2     G3–G6     │
│   ├ Physics       PHY   Meera Nair          6     6.0     1     G3–G5     │
│   └ Chemistry     CHE   —              ⚠    5     4.4     1     G3–G5     │
│ ▸ Mathematics     MAT   Sunita Rao          9     9.0     0     G3–G6     │
│ ▸ Administration  ADM   Asha Menon         11    10.7     3     G2–G7     │
└───────────────────────────────────────────────────────────────────────────┘
```

FTE beside headcount, because the two diverge as soon as secondary allocation exists and a report
that conflates them misleads on hiring.

**Department detail** — tabs: `Overview · Members · Designations · Sub-departments · Settings ·
History`.

- **Overview** — head and deputy with photos, member and FTE counts, grade span, cost centre, vacancy summary, quick actions.
- **Members** — table with designation, grade, allocation %, reporting manager, joining date; bulk transfer and bulk designation change.
- **Designations** — the ladder as an ordered list by level, each row showing grade, filled/budgeted, and the default role template applied on placement.
- **Settings** — working hours, holiday calendar, approval defaults, notification recipients — each showing whether it is inherited or overridden, with a "revert to inherited" control.

**Designation ladder editor** — a vertical ladder with drag-to-reorder by level, grade chips, and
headcount caps inline. Reordering is a level change, and the editor says so.

---

## 5. Navigation Flow

```
/settings/organization/departments        list (M5 tree filtered to department types)
 └── /[id]
      ├── (index)          overview
      ├── /members         directory + bulk actions
      ├── /designations    ladder
      ├── /settings        overrides
      └── /history         changes
/settings/organization/designations       tenant-wide designation catalogue
/settings/organization/grades             grade bands
/hr/employees?department=<id>             the same members, from the HR side
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Department list | `/settings/organization/departments` | `organization.list` |
| S-2 | Department overview | `…/[id]` | `organization.detail` |
| S-3 | Members | `…/[id]/members` | `organization.detail.members` |
| S-4 | Designation ladder | `…/[id]/designations` | `organization.designations` |
| S-5 | Department settings | `…/[id]/settings` | `organization.detail.settings` |
| S-6 | History | `…/[id]/history` | `organization.detail.history` |
| S-7 | Designation catalogue | `…/designations` | `organization.designations` |
| S-8 | Grade bands | `…/grades` | `organization.grades` |
| S-9 | Head assignment | modal | `organization.detail.head` |
| S-10 | Allocation editor | modal | `organization.allocate` |
| S-11 | Vacancy view | `…/[id]?tab=vacancy` | `organization.detail` |

---

## 7. Database Tables

Departments themselves live in `iam.org_units` (M5). This module adds:

```sql
-- Designations, extended from the existing 4-column table
alter table public.designations
  add column if not exists code text,
  add column if not exists org_unit_id uuid references iam.org_units(id),
  add column if not exists grade_id uuid references public.hr_grades(id),
  add column if not exists level smallint not null default 50,
  add column if not exists budgeted_headcount smallint,
  add column if not exists default_role_id uuid references iam.roles(id),
  add column if not exists required_qualifications text[],
  add column if not exists is_head_role boolean not null default false,
  add column if not exists applies_to_unit_type text,   -- reusable across departments
  add column if not exists is_active boolean not null default true,
  add column if not exists sort_order integer not null default 0;

create table public.hr_grades (
  id, school_id, code text not null, name text not null,
  level smallint not null,                       -- 1 = most senior
  min_amount numeric(12,2), max_amount numeric(12,2),
  currency text not null default 'INR',
  notice_period_days smallint, probation_months smallint,
  leave_entitlement_override jsonb,
  is_active boolean not null default true,
  unique (school_id, code)
);

-- Secondary allocation (primary placement lives on staff/staff_placements, M1)
create table public.staff_allocations (
  id, school_id, staff_id uuid not null references public.staff(id) on delete cascade,
  org_unit_id uuid not null references iam.org_units(id),
  allocation_percent smallint not null default 100,
  role_in_unit text,                              -- 'member'|'coordinator'|'visiting'
  effective_from date not null, effective_to date,
  created_by, created_at
);

create table public.org_unit_settings (
  org_unit_id uuid primary key references iam.org_units(id) on delete cascade,
  school_id uuid not null,
  working_hours jsonb,                 -- null = inherit
  holiday_calendar_id uuid references public.holiday_calendars(id),
  approval_defaults jsonb,
  notification_recipients uuid[],
  cost_centre text, budget_code text,
  meta jsonb not null default '{}'::jsonb,
  updated_at, updated_by
);

create table public.org_unit_drift_log (      -- FR-7 reconciliation
  id, school_id, staff_id, field text, stored_value text, expected_value text,
  detected_at timestamptz not null default now(), corrected_at timestamptz
);
```

---

## 8. Relationships

```
iam.org_units 1───* designations · staff (primary) · staff_allocations (secondary)
iam.org_units 1───1 org_unit_settings
designations *───1 hr_grades · iam.roles (default_role_id)
staff *───1 designations · hr_grades
staff 1───* staff_allocations ───* iam.org_units
org_unit_settings *───1 holiday_calendars (M10)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `designations_unit_idx` | `(school_id, org_unit_id, level) where is_active` | Ladder render |
| `designations_code_uq` | `unique (school_id, code) where code is not null` | Stable reference |
| `designations_grade_idx` | `(grade_id)` | Grade → designations |
| `hr_grades_level_idx` | `(school_id, level)` | Seniority ordering |
| `allocations_staff_idx` | `(staff_id) where effective_to is null` | Current allocations |
| `allocations_unit_idx` | `(org_unit_id) where effective_to is null` | Department FTE |
| `staff_dept_idx` | `(school_id, department_id) where deleted_at is null` | Member list (exists) |
| `drift_log_open_idx` | `(school_id) where corrected_at is null` | Drift report |

---

## 10. Constraints

- `designations.org_unit_id` must reference a unit of type `department` or `sub_department`.
- `designations.level between 1 and 100`; unique `(org_unit_id, level)` is **not** enforced — two designations may share a level, and treating that as an error is a common over-constraint.
- `budgeted_headcount >= 0`; a placement exceeding it warns, and blocks only if the tenant enables strict position control.
- `is_head_role = true` on at most one designation per department.
- `staff_allocations`: `allocation_percent between 1 and 100`; the sum of a staff member's concurrent allocations may not exceed 100, enforced by trigger.
- An allocation may not duplicate the primary placement's unit.
- `hr_grades.level` unique per tenant; `max_amount >= min_amount`.
- Deleting a designation with staff attached is refused; deactivation is offered.
- Deleting a grade referenced by a designation or a staff member is refused.
- **The denormalisation trigger** (FR-7): `after update of name on iam.org_units` and
  `after update of name on designations` propagate to `staff.department` / `staff.designation`;
  `before insert or update of department_id, designation_id on staff` fills them. The text columns
  become derived, never hand-set.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/departments` | `?campus=&has_head=&include_sub=` |
| `GET` | `/api/v1/departments/{id}` | Detail with counts and FTE |
| `GET` | `/api/v1/departments/{id}/members` | `?include_allocated=true&as_of=` |
| `POST` | `/api/v1/departments/{id}/head` | `{staff_id, deputy_id, since}` |
| `GET/POST/PATCH` | `/api/v1/designations` | Ladder CRUD |
| `POST` | `/api/v1/designations/reorder` | `{ids[]}` → levels rewritten in one transaction |
| `GET/POST/PATCH` | `/api/v1/grades` | |
| `GET/POST/DELETE` | `/api/v1/staff/{id}/allocations` | Secondary allocation |
| `GET/PUT` | `/api/v1/departments/{id}/settings` | Overrides, with `inherited` flags |
| `GET` | `/api/v1/departments/vacancies` | Budgeted vs filled |
| `GET` | `/api/v1/departments/drift` | Denormalisation drift report |
| `POST` | `/api/v1/departments/drift/reconcile` | Fix detected drift |

---

## 12. Server Actions

```
features/organization/departments/actions.ts
  createDepartment · updateDepartment · deactivateDepartment      (delegates to M5 for moves)
  setDepartmentHead · clearDepartmentHead
  createDesignation · updateDesignation · reorderDesignations · deactivateDesignation
  createGrade · updateGrade · deactivateGrade
  addAllocation · updateAllocation · endAllocation
  saveDepartmentSettings · revertSettingToInherited
  reconcileDrift
```

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| department `name` | 2–100; unique among siblings |
| department `code` | 2–20, `[A-Z0-9-]`, unique per tenant, immutable once staff are placed |
| designation `name` | 2–80; unique within the department |
| designation `level` | 1–100 |
| `budgeted_headcount` | ≥ current filled count, or the reduction must be confirmed explicitly |
| `default_role_id` | a role the actor may assign (M2 escalation guard applies) |
| grade `level` | 1–100, unique per tenant |
| grade range | `max >= min`; overlapping ranges across grades warn, do not block |
| allocation | 1–100%; concurrent total ≤ 100%; unit ≠ primary placement |
| head | active employee; member of the unit or an ancestor unless overridden |
| settings | working hours valid; holiday calendar belongs to the tenant |

---

## 14. Permission Matrix

| Resource | Owner | Admin | HR Manager | Principal | HOD | Employee |
|---|---|---|---|---|---|---|
| `organization.list` (departments) | ✓ | ✓ | ✓ | ✓ campus | ✓ own subtree | ✓ view own |
| `organization.create` | ✓ | ✓ | ▲ | ▲ campus | — | — |
| `organization.edit` | ✓ | ✓ | ▲ | ▲ campus | ▲ own name/description | — |
| `organization.detail.head` | ✓ | ✓ | ▲ | ▲ campus | — | — |
| `organization.designations` | ✓ | ✓ | ✓ | ▲ view | ▲ view | ▲ view |
| `organization.grades` | ✓ | ✓ | ✓ | ▲ view | — | — |
| `organization.allocate` | ✓ | ✓ | ✓ | ▲ campus | ▲ into own dept | — |
| `organization.detail.settings` | ✓ | ✓ | ▲ | ▲ campus | ▲ limited | — |
| `organization.detail.members` | ✓ | ✓ | ✓ | ▲ campus | ✓ own subtree | ▲ own dept, limited |

Grades border on compensation data and are therefore narrower than designations — a head of
department may see who holds which designation without seeing the salary band behind it.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `department.head_assigned` / `.removed` | new head, previous head, members, HR | in-app, email |
| `department.member_added` / `.removed` | head, member, HR | in-app |
| `department.allocated` | member, both heads | in-app |
| `designation.created` / `.changed` | HR, department head | in-app |
| `designation.headcount_exceeded` | head, HR, principal | in-app, email |
| `grade.changed` | HR, finance | in-app |
| `department.settings_changed` | head, members (for working-hours changes) | in-app |
| `department.drift_detected` | HR, IT admin | in-app, weekly digest |
| `department.deactivated` | members, HR | in-app, email |

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Denormalisation | on placement or unit/designation rename | Propagate names to `staff.department` / `.designation` |
| Drift detection | nightly | Compare denormalised text against the source; log differences; auto-correct and report |
| Default role on placement | on placement | Apply the designation's `default_role_id` as a suggested assignment (never silently granted — it goes to HR as a task) |
| Head scope | on head assignment | Grant `department` scope binding for the unit subtree; revoke from the previous head |
| Approval routing | on head change | Re-resolve *pending* step approvers only where the rule targets `unit_head` and the step is not yet active (M10 freezes active chains) |
| Vacancy recompute | on placement change | Filled vs budgeted per designation |
| FTE recompute | on allocation change | Department FTE refreshed |
| Allocation expiry | daily | `effective_to` passed → allocation closed, FTE recomputed |
| Settings inheritance | on parent settings change | Children inheriting recompute their effective settings |
| Empty department | weekly | Zero members for 60 days → flagged (M5) |

The **default role is a suggestion, not a grant.** Automatically granting access because someone was
given a job title is exactly the drift that makes permission audits fail.

---

## 17. Reports

Department directory with heads, counts and FTE · Headcount and FTE by department with roll-up ·
Vacancy report (budgeted vs filled by designation) · Designation ladder per department ·
Grade distribution · Staff by grade and designation · Multi-allocated staff · Departments without a
head · Departments without members · Department settings overrides (what deviates from tenant
defaults) · Denormalisation drift · Department change history · Members as of a date.

---

## 18. Dashboard Widgets

`departments_total` (KPI) · `headcount_by_department` (bar) · `fte_vs_headcount` (grouped bar) ·
`vacancies_by_department` (list) · `departments_without_head` (alert list) ·
`grade_distribution` (histogram) · `multi_allocated_staff` (KPI) · `drift_detected` (alert card,
should read zero) · `recent_department_changes` (feed).

---

## 19. Audit Logs

Standard `audit_logs` on departments (via M5), designations, grades, allocations and settings.
Head assignment is audited as a **privilege** change as well as an HR change, because it carries
`department` scope and approval routing with it — one act, two consequences, both recorded.

Drift corrections write to `org_unit_drift_log` rather than `audit_logs`: they are system
reconciliation, not user intent, and mixing them would pollute the audit trail people actually read.

---

## 20. Activity Timeline

Per department: created, renamed, moved, head changed, designations added or reordered, members
joined or left, settings overridden, deactivated. Per designation: created, level changed, grade
changed, headcount adjusted, holders added or removed.

---

## 21. Edge Cases

1. **Renaming a department** — trigger updates every `staff.department`; a rename of a 400-member department is one statement, not 400 round trips.
2. **Denormalisation drift already present** — the migration reconciles at deploy and reports what it changed, rather than silently rewriting history.
3. **Designation shared across departments** — supported via `applies_to_unit_type`; "Head of Department" is defined once.
4. **Staff allocated to a department that is later merged** — allocations follow the merge (M5); percentages preserved.
5. **Allocation totalling over 100%** — refused, with the existing allocations listed.
6. **Head who is not a member** — allowed with an override; flagged in the org chart and the exceptions report.
7. **Head relieved** — deputy promoted if set, else escalate to parent head (M5 §16); the scope binding follows in the same transaction.
8. **Designation deactivated with holders** — holders keep it; no new placements. The ladder shows it struck through.
9. **Budgeted headcount reduced below filled** — permitted with explicit confirmation; the vacancy report shows a negative vacancy, which is the honest representation.
10. **Grade deleted while referenced** — refused; deactivation offered.
11. **Two designations at the same level** — allowed by design (§10).
12. **Reordering designations** — levels rewritten in one transaction; a partial reorder would produce duplicate or gapped levels.
13. **Department settings overriding an inherited value with the same value** — stored as an explicit override, because "explicitly the same" and "inherited" behave differently when the parent later changes. The UI shows which it is.
14. **Sub-department with a different holiday calendar to its parent** — permitted; effective settings resolve nearest-ancestor-wins.
15. **Employee in two departments with different working hours** — the primary placement's settings apply; the secondary allocation is informational. Stated explicitly because attendance (Phase 4) will need one answer.
16. **Historical member list** — resolved from `staff_placements` and `staff_allocations` effective dates, not current state.
17. **Department with 400 members** — member list paginates and virtualises; FTE is a denormalised aggregate, not a per-render sum.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| Duplicate department name among siblings | 409 | "Main Campus already has a department called Science." |
| Duplicate code | 409 | "Code SCI is already used." |
| Delete with members | 409 | "14 staff are in this department. Move them or deactivate it." |
| Delete designation with holders | 409 | "6 staff hold this designation." |
| Allocation over 100% | 422 | "Ravi is already allocated 100% (Science 70%, Exam Cell 30%)." |
| Headcount exceeded | 422 or 200+warning | Strict mode blocks; otherwise warns and proceeds |
| Head not a member | 422 (overridable) | "Meera is not in this department. Assign anyway?" |
| Grade in use | 409 | "Grade G-4 is used by 3 designations and 22 staff." |
| Invalid settings | 422 | Field-level |

---

## 23. Acceptance Criteria

- [ ] `departments` migrates into `iam.org_units` with every existing `staff.department_id` and `designations.department_id` preserved through a compatibility view; no application query breaks.
- [ ] `staff.department` / `.designation` are maintained by trigger; a rename propagates in one statement and a drift scan afterwards finds zero differences.
- [ ] The nightly drift job reports zero in steady state and self-corrects with a log when it does not.
- [ ] Designation reorder is transactional; a failure leaves levels untouched.
- [ ] Allocation percentages cannot exceed 100% concurrently, enforced in SQL.
- [ ] FTE and headcount are both reported and differ correctly when allocations exist.
- [ ] Assigning a head grants the `department` scope binding and revokes the previous head's, in one transaction.
- [ ] The designation's default role is offered as a task, never granted automatically — a test asserts no code path auto-grants.
- [ ] A HOD's member list returns only their subtree **from RLS**, verified by direct SQL.
- [ ] Vacancy counts match budgeted minus filled for every designation.
- [ ] Effective settings resolve nearest-ancestor-wins, with explicit overrides distinguished from inherited values.
- [ ] Department list p95 < 300 ms with 50 departments and computed counts.

---

## 24. Future Enhancements

**Position management** — budget headcount against *positions* rather than counts, so a vacancy is a
named seat with a requisition, an approval chain and a candidate pipeline. It is the natural
successor to FR-9 and the point at which this module meets recruitment · department budgets with
actuals from payroll · skills matrix per department against designation requirements · succession
planning for head roles · department scorecards (attendance, results, attrition) · cross-department
project teams as first-class temporary units · automatic designation suggestion from qualifications.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/organization/
│   ├── departments/
│   │   ├── page.tsx  departments-table.tsx
│   │   └── [id]/
│   │       ├── layout.tsx  page.tsx
│   │       ├── members/page.tsx  members-table.tsx  allocation-dialog.tsx
│   │       ├── designations/page.tsx  designation-ladder.tsx
│   │       ├── settings/page.tsx  inherited-setting.tsx
│   │       └── history/page.tsx
│   ├── designations/page.tsx      tenant-wide catalogue
│   └── grades/page.tsx  grade-form.tsx
├── features/organization/departments/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── designations.ts   ladder ordering, reorder transaction
│   ├── allocation.ts     FTE computation, 100% guard
│   ├── settings.ts       inheritance resolution
│   └── drift.ts          detection + reconciliation
└── supabase/functions/org-reconciler/    nightly drift scan
```

Departments reuse M5's tree, queries and restructure engine — this feature folder holds only what is
department-specific, so there is one implementation of "move a unit", not two.

---

## 26. Supabase RLS Policies

Departments inherit M5's `org_units` policies. This module adds:

```sql
create policy designations_select on public.designations
for select to authenticated
using (school_id = (select public.current_school_id()) and is_active);

create policy designations_write on public.designations
for all to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.can('organization.designations','edit'))
)
with check (school_id = (select public.current_school_id()));

create policy allocations_select on public.staff_allocations
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.in_scope('organization.detail.members','view','staff', staff_id, org_unit_id, null, null))
);
```

`hr_grades` is gated on `organization.grades` for **select as well as write**, unlike designations —
salary bands are compensation-adjacent and default to hidden. That asymmetry is deliberate and is
the reason the two are separate tables rather than columns on one.

---

## 27. Performance Optimizations

Member and FTE counts denormalised on the unit and refreshed by trigger, so the department list is
one query with no aggregation · the denormalised `staff.department`/`.designation` text (now
trigger-maintained) keeps the staff directory free of two joins — that is the *reason* the
denormalisation exists, and making it correct is cheaper than removing it · designation ladder is a
single ordered query · effective settings resolved via the closure table with nearest-ancestor
`distinct on`, not a recursive walk per row · drift detection runs as one full-outer-join query
nightly, never per request · allocation percentage guard is a trigger, so no read-modify-write race ·
member lists paginate and virtualise past 200 rows.

---

## 28. Mobile App API Requirements

`GET /api/v1/departments?compact=true` returns `{id, name, code, head_name, member_count}` — enough
for a picker at under 100 bytes per row. `GET /api/v1/departments/{id}/members?fields=id,name,photo,
designation,phone` powers a department directory that a teacher actually uses: to phone a colleague.

`GET /api/v1/me/org-context` (shared with M5) returns the caller's department, its head with a
tap-to-call number, their designation and grade level — the slice a mobile user needs without the
tree. Cached against `structure_version`; refetched only when it changes.

Grade and salary-band fields are **omitted from mobile payloads entirely** unless the caller holds
`organization.grades`, rather than returned and hidden by the client — consistent with M4's rule
that a denied field is absent, not masked.
