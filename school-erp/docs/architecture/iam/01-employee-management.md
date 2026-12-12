# M1 — Employee Management

> **Schema placement.** HR data stays in `public` under the existing tenant RLS keyed on
> `school_id`; only identity and authorization *infrastructure* moves to the new `iam` schema.
> `public.staff` is therefore **extended**, not replaced — every existing foreign key from
> attendance, timetable and payroll survives untouched.

---

## 1. Business Objective

Make the employee record the single authoritative description of a person's relationship with the
institution, from the first offer letter to the archival of their file years after they leave.

Today `staff` is a 24-column directory row. It cannot answer *who does this person report to*,
*which campus do they work at*, *are they on probation*, *when does their police verification
expire*, *what happened to their designation last April* — and it is not connected to their login
at all. Those questions are not HR luxuries; four of them are inputs to the permission engine
(M4 scope resolution), one is an input to approval routing (M10), and one is a compliance duty.

**Value:** an employee directory that the access-control system can trust as its source of
organizational truth, and that an auditor can read backwards.

---

## 2. Functional Requirements

**FR-1 Employee master.** Create, read, update and archive an employee independently of whether
they hold a login. An employee with no user account is a first-class record (ADR-I4).

**FR-2 Identity binding.** Link an employee to exactly one profile, nullable and unique in both
directions. Binding, unbinding and rebinding are audited acts with reasons.

**FR-3 Lifecycle states.** `draft → onboarding → probation → active → notice → relieved → retired`,
plus `suspended` reachable from `probation|active|notice` and returning whence it came. Every
transition is recorded with actor, timestamp, reason and effective date. Illegal transitions are
refused by the database, not merely hidden by the UI.

**FR-4 Placement.** An employee is placed at an org unit (campus/branch/department), holds a
designation and a grade, and reports to another employee. Placement is **time-sliced**: the record
holds a current placement and a full history, because "which department was she in when she
approved that leave?" must be answerable.

**FR-5 Personal detail.** Structured, validated fields for blood group, emergency contacts (one or
more, ordered by precedence), addresses (permanent and current, separately), qualifications,
experience, skills. These leave the `details jsonb` bag and become queryable columns and child
tables — a blood group nobody can filter on is not a blood group record.

**FR-6 Assets and identifiers.** Biometric ID, RFID card, GPS device assignment, signature image,
photograph. Each is unique per tenant where physically unique, and each carries an assignment
history so a reissued card is traceable.

**FR-7 Work parameters.** Employment type, shift assignment, working hours, weekly off pattern,
salary grade. Configuration only — computed attendance and pay belong to Phase 4 and Phase 9.

**FR-8 Extensibility.** Custom fields per tenant (already built), employee tags (free, coloured,
filterable), notes (private/shared, pinned), attachments (M9).

**FR-9 Timeline.** Every change to the record, every document added, every status transition, every
role assignment appears in one reverse-chronological timeline with old→new values.

**FR-10 Bulk operations.** Import from CSV/XLSX with a dry-run diff, validation report and partial
commit; export respecting field-level permissions; bulk transfer, bulk tag, bulk status change.

**FR-11 Directory.** A fast, filterable, groupable list with photo cards or table density,
respecting M4 scope so a department head sees their department and a principal sees the campus.

**FR-12 Rehire.** A relieved employee may be rehired against the *same* employee record with a new
service period, preserving history rather than creating a duplicate person.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | HR officer | to create an employee before their login exists | I can onboard someone who starts on Monday | Employee saves with `profile_id = null`; directory shows "No login" |
| US-2 | HR officer | to invite the employee to create their login | they set their own password | Invitation sent (M2); on accept, `profile_id` binds automatically |
| US-3 | Principal | to see only my campus's employees | I am not shown another campus's salary grades | Scope `campus` filters the list in RLS, not in the UI |
| US-4 | Department head | to see my department's reporting tree | I know who covers whom | Tree renders from `reports_to`, depth-limited, lazy-loaded |
| US-5 | HR officer | to move 40 staff from one branch to another | a reorganisation takes minutes | Bulk transfer with a preview of every affected placement, one audit entry per employee, one batch id |
| US-6 | Compliance officer | to be warned before a police verification expires | we are never out of compliance | Reminder at 60/30/7 days (M9), surfaced on the dashboard |
| US-7 | Auditor | to see who changed a designation and when | I can reconstruct authority at a point in time | Timeline shows old→new with actor and IP |
| US-8 | HR officer | to suspend an employee pending enquiry | their access stops without deleting anything | Status → `suspended`; linked profile deactivated in the same transaction; reason mandatory |
| US-9 | HR officer | to rehire a former teacher | her prior service is preserved | New service period on the same employee; timeline spans both |
| US-10 | Teacher | to see and correct my own contact details | HR is not a bottleneck for a phone number | Self-service scope `own` on a whitelisted field subset; changes queued for HR approval |
| US-11 | HR officer | to import 500 employees from the old system | migration is not manual | Dry run reports 500 parsed, 12 rejected with row and reason; commit is transactional per row |
| US-12 | IT admin | to reassign an RFID card | a lost card is not a security hole | Old assignment closed with a reason, new one opened, both in the asset history |

---

## 4. UI/UX Wireframe Description

**Employee Directory** (`/hr/employees`)

```
┌───────────────────────────────────────────────────────────────────────────────┐
│ Employees                        [Import] [Export] [+ New employee]           │
│ ┌───────┬───────┬───────┬───────┬───────┐  ← StatStrip, each tile drills in   │
│ │ Total │Active │Probat.│ Notice│No login│                                    │
│ │  248  │  231  │   9   │   4   │   17   │                                    │
│ └───────┴───────┴───────┴───────┴───────┘                                     │
│ [All][Teaching][Non-teaching][Probation][Exiting][No login]  ← saved views    │
│ [Search…] [Dept ▾] [Designation ▾] [Campus ▾] [Status ▾] [Grade ▾]  [⊞ ⊟]     │
│ Search: "kulkarni" ×   Dept: Science ×   Clear all                            │
├───────────────────────────────────────────────────────────────────────────────┤
│ ☐ │ Employee            │ Designation │ Department │ Campus │ Status │ Login  │
│ ☐ │ ◉ Ravi Kulkarni     │ Sr. Teacher │ Science    │ Main   │ Active │ ✓      │
│   │   EMP-0142 · 8y 2m  │ Grade G-4   │ Reports: A.│        │        │        │
│ ☐ │ ◉ Neha Iyer         │ Front Desk  │ Admin      │ Main   │ Probat.│ ✓      │
│ ☐ │ ○ Suresh Patil      │ Gardener    │ Estate     │ North  │ Active │ —      │
├───────────────────────────────────────────────────────────────────────────────┤
│ ▸ 3 selected   [Transfer] [Tag] [Change status] [Export] [Clear]              │
└───────────────────────────────────────────────────────────────────────────────┘
```

Row click opens a **Quick View drawer** (photo, contact, placement, current status, four primary
actions) without leaving the list — the common case is *look something up*, not *edit a record*.
"Open full profile" navigates.

**Employee Profile** (`/hr/employees/[id]`) — header with photo, name, employee number, designation,
status pill, and a service-length chip; tabs as sub-routes:

`Overview · Personal · Employment · Documents · Access · Assets · Timeline · Notes`

- **Overview** — placement card, reporting line (up one, down all), key dates, quota-style meters for document completeness and profile completeness.
- **Personal** — identity, contact, addresses, emergency contacts, qualifications, experience, skills. Field-level permission decides what renders at all (M4); a field the viewer may not see is *absent*, not blurred.
- **Employment** — service periods, placement history as a time-sliced table, employment type, shift, working hours, grade.
- **Access** — the linked profile, its roles, last login, active sessions, and the bind/unbind control. This tab is the bridge between M1 and M2 and is gated on `employees.access` separately from the rest of the profile.
- **Assets** — biometric ID, RFID, GPS device, signature, each with assignment history.
- **Timeline** — the audit-derived feed, filterable by event type.
- **Notes** — threaded, pinnable, with a private/shared toggle.

**Employee Form** — a five-step wizard on create (Identity → Placement → Employment → Personal →
Access), a single scrollable form with anchored section nav on edit. The wizard saves a `draft`
after step 1, so a half-entered employee is never lost.

**Org chart** (`/hr/org-chart`) — a pannable, zoomable tree from any root, collapsible branches,
search-to-focus, photo nodes, export to PNG/PDF. Renders from the closure table, lazily by level.

---

## 5. Navigation Flow

```
/hr
 ├── /employees                     directory
 │    ├── ?view=probation           saved view (URL state)
 │    ├── /new                      create wizard
 │    └── /[id]                     profile shell
 │         ├── (index)              overview
 │         ├── /personal            personal detail
 │         ├── /employment          service, placement, work parameters
 │         ├── /documents           M9
 │         ├── /access              linked identity, roles, sessions  ← M2/M3 bridge
 │         ├── /assets              biometric, RFID, GPS, signature
 │         ├── /timeline            M15-derived feed
 │         └── /notes
 ├── /org-chart                     reporting tree
 ├── /employees/import              import wizard (upload → map → dry run → commit)
 └── /settings/hr                   employment types, grades, tag catalogue
```

Entry points: primary nav → HR → Employees · `⌘K` → employee name → profile · Department detail
(M11) → member list → profile · User detail (M2) → "Linked employee".

---

## 6. Screen List

| # | Screen | Route | Permission resource |
|---|---|---|---|
| S-1 | Employee directory | `/hr/employees` | `employees.list` |
| S-2 | Employee quick view | drawer | `employees.list` |
| S-3 | Create wizard | `/hr/employees/new` | `employees.create` |
| S-4 | Profile — overview | `/hr/employees/[id]` | `employees.detail` |
| S-5 | Profile — personal | `…/personal` | `employees.detail.personal` |
| S-6 | Profile — employment | `…/employment` | `employees.detail.employment` |
| S-7 | Profile — access | `…/access` | `employees.detail.access` |
| S-8 | Profile — assets | `…/assets` | `employees.detail.assets` |
| S-9 | Profile — timeline | `…/timeline` | `employees.detail.timeline` |
| S-10 | Profile — notes | `…/notes` | `employees.detail.notes` |
| S-11 | Org chart | `/hr/org-chart` | `employees.org_chart` |
| S-12 | Import wizard | `/hr/employees/import` | `employees.import` |
| S-13 | Bulk transfer dialog | modal | `employees.transfer` |
| S-14 | Status change dialog | modal | `employees.status` |
| S-15 | HR settings | `/settings/hr` | `settings.hr` |

---

## 7. Database Tables

**Extended: `public.staff`** (additive only; existing columns keep their meaning)

| Column | Type | Note |
|---|---|---|
| `profile_id` | `uuid unique null → profiles(id) on delete set null` | **ADR-I4.** The missing link |
| `org_unit_id` | `uuid null → iam.org_units(id)` | Current placement (campus/branch/department) |
| `branch_id` | `uuid null → branches(id)` | Denormalised for scope predicates and index locality |
| `reports_to_id` | `uuid null → staff(id)` | Reporting manager |
| `grade_id` | `uuid null → hr_grades(id)` | Salary/seniority band |
| `employment_type` | `text` | `permanent · contract · probation · visiting · intern · consultant · daily_wage` |
| `lifecycle_status` | `text not null default 'active'` | FR-3 state machine — replaces the two-value `status` |
| `joined_on` | `date` | Renamed use of `date_of_joining` (kept as a generated alias for one release) |
| `relieved_on` / `retired_on` / `confirmed_on` / `notice_started_on` | `date null` | Lifecycle dates |
| `probation_ends_on` | `date null` | Drives the probation-ending reminder |
| `blood_group` | `text null` | Constrained to the eight groups |
| `marital_status`, `nationality`, `religion`, `category` | `text null` | Optional, tenant-configurable vocabularies |
| `biometric_id`, `rfid_code` | `text null` | Unique per tenant where present |
| `signature_url` | `text null` | Storage object |
| `shift_id` | `uuid null → hr_shifts(id)` | M12 |
| `weekly_off` | `smallint[] not null default '{0}'` | ISO weekday numbers |
| `total_experience_months` | `integer not null default 0` | Prior experience; current service is derived |
| `search_tsv` | `tsvector generated` | Directory search |
| `deleted_at` / `deleted_by` | | Soft delete (F1) |

**New child tables** (all `school_id`-keyed, all tenant-RLS):

| Table | Purpose | Key columns |
|---|---|---|
| `staff_service_periods` | Rehire-safe employment spans | `staff_id, started_on, ended_on, end_reason, employment_type` |
| `staff_placements` | Time-sliced org placement | `staff_id, org_unit_id, designation_id, grade_id, reports_to_id, effective_from, effective_to, reason` |
| `staff_status_history` | FR-3 transitions | `staff_id, from_status, to_status, effective_on, reason, actor_id` |
| `staff_addresses` | Permanent / current | `staff_id, kind, line1, line2, city, district, state, country, pincode, is_primary` |
| `staff_emergency_contacts` | Ordered | `staff_id, name, relation, phone, alt_phone, address, precedence` |
| `staff_qualifications` | Education | `staff_id, level, degree, specialisation, institution, board_university, year_of_passing, percentage, document_id` |
| `staff_experiences` | Prior employment | `staff_id, organisation, designation, from_date, to_date, months, responsibilities, document_id` |
| `staff_skills` | Tagged competency | `staff_id, skill_id, proficiency, certified, certified_on` |
| `hr_skills` | Tenant skill catalogue | `school_id, name, category` |
| `staff_tags` / `hr_tags` | Free labelling | `staff_id, tag_id` / `school_id, name, colour` |
| `staff_notes` | Threaded notes | `staff_id, body, visibility, pinned, parent_id, author_id` |
| `staff_assets` | Biometric/RFID/GPS/device issue | `staff_id, asset_kind, identifier, issued_on, returned_on, issued_by, reason` |
| `hr_grades` | Salary/seniority bands | `school_id, code, name, level, min_amount, max_amount` |
| `hr_employment_types` | Tenant-configurable vocabulary | `school_id, code, label, is_active, counts_as_headcount` |
| `staff_import_batches` / `_rows` | Import audit and rollback | `batch_id, status, total, accepted, rejected, committed_at` |

---

## 8. Relationships

```
schools 1─────* staff
staff   1─────0..1 profiles            (staff.profile_id, unique both ways)
staff   *─────1 iam.org_units          (current placement)
staff   *─────1 designations · hr_grades · hr_shifts
staff   *─────1 staff  (reports_to_id) self-referencing, cycle-checked
staff   1─────* staff_service_periods · staff_placements · staff_status_history
staff   1─────* staff_addresses · _emergency_contacts · _qualifications
                 · _experiences · _skills · _tags · _notes · _assets
staff   1─────* employee_documents     (M9)
staff   1─────* leave_approval_bindings (M10)
```

**Deletion policy.** `staff` is never hard-deleted. `profiles.id` deletion sets `staff.profile_id`
to null and leaves the employee intact. Child tables cascade from `staff`. An org unit with staff
placed on it cannot be deleted (M5).

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `staff_school_status_idx` | `(school_id, lifecycle_status) where deleted_at is null` | Directory default and every KPI tile |
| `staff_profile_uq` | `unique (profile_id) where profile_id is not null` | ADR-I4 one-to-one |
| `staff_employee_no_uq` | `unique (school_id, employee_no) where employee_no <> ''` | Exists |
| `staff_biometric_uq` / `staff_rfid_uq` | `unique (school_id, …) where … is not null` | Physical uniqueness |
| `staff_org_unit_idx` | `(school_id, org_unit_id) where deleted_at is null` | Scope predicate — hot path in RLS |
| `staff_branch_idx` | `(school_id, branch_id)` | Branch scope |
| `staff_reports_to_idx` | `(school_id, reports_to_id)` | Tree walk, "my team" scope |
| `staff_search_gin` | `gin (search_tsv)` | Directory search |
| `staff_placements_current_idx` | `(staff_id, effective_from desc) where effective_to is null` | Current placement lookup |
| `staff_placements_asof_idx` | `(school_id, effective_from, effective_to)` | "As of date" reconstruction |
| `staff_probation_idx` | `(school_id, probation_ends_on) where lifecycle_status = 'probation'` | Reminder sweep |
| `staff_assets_active_idx` | `(school_id, asset_kind, identifier) where returned_on is null` | Duplicate-issue guard |

Every index is partial where a status filter dominates — the directory almost never wants deleted
or relieved rows, and a full index on 2 M rows to serve a 231-row page is waste.

---

## 10. Constraints

- `lifecycle_status` check against the enumerated states; transitions enforced by
  `assert_staff_transition()` trigger against a transition table, not by application code.
- `reports_to_id <> id`, and a `check_no_reporting_cycle()` trigger walking the chain to depth 32.
- `staff_placements`: `effective_to is null or effective_to > effective_from`; an exclusion
  constraint on `(staff_id with =, daterange(effective_from, effective_to) with &&)` so two
  placements can never overlap.
- `staff_service_periods`: same non-overlap exclusion; at most one open period.
- `relieved_on >= joined_on`; `probation_ends_on > joined_on`.
- `staff.profile_id` unique; and a trigger asserting the profile's `school_id` equals the staff
  row's — a cross-tenant binding must be impossible, not merely unlikely.
- `blood_group in ('A+','A-','B+','B-','AB+','AB-','O+','O-')`.
- `staff_emergency_contacts`: at least one row required before `lifecycle_status` may become
  `active` — enforced by the transition trigger, not by the form.
- `weekly_off` values within `0..6`.

---

## 11. API Design

Server Actions are the primary surface; REST exists for the mobile app and integrations (M28).

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/v1/employees` | List. Query: `q, status[], org_unit, designation, grade, tag[], updated_since, page, per_page, sort`. Scope-filtered server-side |
| `POST` | `/api/v1/employees` | Create |
| `GET` | `/api/v1/employees/{id}` | Detail. `?include=placements,qualifications,assets` |
| `PATCH` | `/api/v1/employees/{id}` | Partial update; field-level permission enforced per key |
| `POST` | `/api/v1/employees/{id}/status` | Lifecycle transition `{to, effective_on, reason}` |
| `POST` | `/api/v1/employees/{id}/placement` | New placement slice |
| `POST` | `/api/v1/employees/{id}/bind-profile` | Bind/unbind identity `{profile_id or null, reason}` |
| `GET` | `/api/v1/employees/{id}/timeline` | Cursor-paginated |
| `POST` | `/api/v1/employees/bulk/transfer` | `{ids[], org_unit_id, effective_from, reason}` |
| `POST` | `/api/v1/employees/import` | Multipart; returns `batch_id` |
| `GET` | `/api/v1/employees/import/{batch}` | Dry-run report / commit status |
| `GET` | `/api/v1/org-chart` | `?root=&depth=` |

**Conventions.** Cursor pagination (`?cursor=`) for anything unbounded; `ETag` + `If-None-Match` on
detail; `Idempotency-Key` required on every POST that creates or transitions; `RFC 7807`
problem+json for errors; `X-Permission-Version` echoed so a client can detect a stale grant set.

---

## 12. Server Actions

```
features/hr/employees/actions.ts
  createEmployee(input)                  → { id }        employees.create
  updateEmployee(input)                  → null          employees.edit  (+ field ACL)
  changeEmployeeStatus(input)            → null          employees.status
  createPlacement(input)                 → null          employees.transfer
  bindProfile(input) / unbindProfile()   → null          employees.access.bind
  bulkTransfer(input)                    → { updated }   employees.transfer
  bulkTag(input) / bulkStatus(input)     → { updated }   employees.edit / .status
  archiveEmployee(input) / restore()     → null          employees.delete
  rehireEmployee(input)                  → { periodId }  employees.create
  addNote / pinNote / deleteNote         → …             employees.detail.notes
  issueAsset / returnAsset               → …             employees.detail.assets
  startImport / commitImport / cancel    → …             employees.import
```

Every action: `guardedAction(resource, action, schema, handler)` → validates, authorises against
`iam.can()`, executes, and is wrapped by `withAudit()` (ADR-I8). None writes `audit_logs` itself.

---

## 13. Validation Rules

| Field | Rule |
|---|---|
| `first_name` | required, 1–60, letters/spaces/hyphens/apostrophes, Unicode-aware |
| `employee_no` | optional; if present unique per tenant; pattern from tenant settings; immutable once the employee is `active` |
| `email` | RFC-shaped; unique per tenant among staff; warn (not block) if it duplicates a parent's |
| `phone` | E.164 after normalisation against the tenant's country; unique per tenant is a *warning*, not an error — families share numbers |
| `dob` | age between 16 and 75 at `joined_on` |
| `joined_on` | not more than 12 months in the future; not before the school's founding date |
| `relieved_on` | ≥ `joined_on`; required when status is `relieved` |
| `reports_to_id` | must be an active employee in the same tenant; must not create a cycle; warn if in a different campus |
| `designation_id` | must belong to the chosen department |
| `biometric_id` / `rfid_code` | unique per tenant among unreturned assets |
| `pincode` | 6 digits for IN; validated per country |
| custom fields | validated against `custom_field_definitions` — type, required, options |

**Cross-field.** Status `active` requires: at least one emergency contact, a designation, an org
unit, and a joining date. Status `relieved` requires a relieving date and reason. These are asserted
in the transition trigger so the API and the UI cannot diverge.

---

## 14. Permission Matrix

Resources under `employees.*`; scope per M4.

| Resource | HR Manager | HR Officer | Principal | Dept Head | Employee | Auditor |
|---|---|---|---|---|---|---|
| `employees.list` | all | all | campus | department | own | all (view) |
| `employees.create` | ✓ | ✓ | — | — | — | — |
| `employees.edit` | ✓ | ✓ | ▲ campus | ▲ dept, non-sensitive | ▲ own, whitelist → approval | — |
| `employees.delete` (archive) | ✓ | — | — | — | — | — |
| `employees.status` | ✓ | ▲ except relieve | ▲ recommend | — | — | — |
| `employees.transfer` | ✓ | ✓ | ▲ within campus | — | — | — |
| `employees.detail.personal` | ✓ | ✓ | ▲ | ▲ limited | own | ✓ view |
| `employees.detail.personal.salary_grade` | ✓ | ▲ | ▲ | — | own | ✓ view |
| `employees.detail.personal.aadhaar` | ✓ | ▲ reason | — | — | own | ✓ view |
| `employees.detail.access` | ✓ | ▲ | — | — | — | ✓ view |
| `employees.detail.assets` | ✓ | ✓ | ▲ | ▲ | own | ✓ view |
| `employees.detail.notes` (shared) | ✓ | ✓ | ✓ | ✓ | — | ✓ view |
| `employees.import` / `.export` | ✓ | ▲ | — | — | — | ▲ |
| `employees.org_chart` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |

▲ = conditional, resolved by scope and by field-level grants. **Aadhaar, PAN, salary grade, bank
details and date of birth are `sensitive` resources** — a view is logged as an access event (M15)
even for a role that holds the grant.

---

## 15. Notifications

| Event | Recipients | Channel | Template |
|---|---|---|---|
| `employee.created` | HR team, reporting manager | in-app, email | `employee_welcome_internal` |
| `employee.invited` | the employee | email, SMS | `user_invitation` (M2) |
| `employee.status_changed` | employee, manager, HR | in-app, email | `employee_status_changed` |
| `employee.suspended` | employee, manager, HR, security | in-app, email | `employee_suspended` |
| `employee.probation_ending` | manager, HR | in-app, email | `probation_review_due` (T-30, T-7) |
| `employee.transferred` | employee, both managers | in-app, email | `employee_transferred` |
| `employee.reports_to_changed` | old and new manager | in-app | `reporting_line_changed` |
| `employee.document_expiring` | employee, HR | in-app, email | `document_expiry` (M9) |
| `employee.asset_issued` | employee | in-app | `asset_issued` |
| `employee.rehired` | HR, manager | in-app | `employee_rehired` |

All emitted to the outbox (ADR-I11). Per-user preferences honoured except for
`employee.suspended`, which is a security notice and is not opt-out-able.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Probation auto-review | daily 02:00 | `probation_ends_on` within 30 days → task for the manager + notification |
| Probation lapse | daily | `probation_ends_on` passed with no decision → escalate to HR, flag on dashboard |
| Notice-period exit | daily | `relieved_on` = today → status → `relieved`, deactivate profile, revoke sessions, close asset assignments, open an exit checklist |
| Access revocation on suspend | on status → `suspended` | in the same transaction: profile deactivated, sessions terminated (M7), delegations revoked |
| Auto employee number | on create | next value from the tenant's numbering series, gapless per financial year |
| Placement close | on new placement | previous placement's `effective_to` set to the new `effective_from` − 1 day |
| Manager vacancy | on manager relieved | direct reports reassigned to the manager's manager; each change notified and audited |
| Directory reindex | on relevant update | `search_tsv` refreshed by trigger |
| Document completeness | nightly | recompute the completeness meter used on the profile and the dashboard |
| Stale draft cleanup | weekly | `draft` employees untouched for 30 days → notify creator; 60 days → archive |

---

## 17. Reports

| Report | Content | Formats |
|---|---|---|
| Employee master | Full directory with selected columns, honouring field permissions | XLSX, CSV, PDF |
| Headcount by unit | Campus → branch → department → designation, with period comparison | XLSX, PDF |
| Joining & attrition | Joiners, leavers, net change, attrition %, by month and unit | XLSX, PDF |
| Probation pipeline | Due, overdue, confirmed, extended | XLSX |
| Reporting structure | Indented org listing with spans of control and orphan flags | PDF, XLSX |
| Qualification profile | Degrees and specialisations by department | XLSX |
| Experience distribution | Bands of total experience by designation | XLSX |
| Asset register | Biometric/RFID/GPS issued and outstanding | XLSX |
| Employees without login | The M1↔M2 gap, per unit | XLSX |
| Data completeness | Missing mandatory fields per employee | XLSX |

Every report runs through the shared report framework (`docs/architecture/11-reports.md`), inherits
the requester's scope, and records a run in `report_runs`.

---

## 18. Dashboard Widgets

`headcount_total` · `headcount_by_department` (donut) · `headcount_by_designation` (bar) ·
`joiners_leavers_trend` (12-month line) · `probation_due` (list) · `employees_without_login` (KPI,
drill-through) · `documents_expiring` (list) · `attrition_rate` (KPI + delta) · `span_of_control`
(outliers) · `data_completeness` (gauge) · `recent_employee_changes` (feed) ·
`birthdays_and_anniversaries` (list).

Each declares its resource; a widget the viewer cannot see is not rendered *and not fetched*.

---

## 19. Audit Logs

Every mutation writes one `audit_logs` row via `withAudit()`: actor id/name/role, action, entity
type/id/label, `changes` as `{field: {old, new}}`, summary sentence, IP, user agent, request id,
`permission_version`.

**Redaction.** Sensitive field values are stored **hashed** in `changes` with a
`{redacted: true, hash}` marker — the audit proves *that* the Aadhaar changed without becoming a
second copy of it.

Additional non-mutation events: `employee.sensitive_viewed`, `employee.exported`,
`employee.imported`, `employee.profile_bound`, `employee.profile_unbound`.

---

## 20. Activity Timeline

One feed per employee, assembled from `audit_logs` + `staff_status_history` + `staff_placements`
+ document events + access events, ordered by time, grouped by day, filterable by category
(Profile · Employment · Documents · Access · Assets · Notes).

Each entry: icon, actor avatar, one-sentence summary, relative time, and an expander showing the
old→new diff. The feed is cursor-paginated, 30 at a time. Entries the viewer lacks permission to
see are omitted entirely — never shown as "hidden entry", which itself leaks.

---

## 21. Edge Cases

1. **Employee with no login** — normal, not an error. Directory shows "No login"; the Access tab offers Invite.
2. **Login with no employee** — a parent or student account. The Access tab on a user (M2) shows "Not an employee" and offers Link.
3. **Two staff rows for one person** (migration artefact) — merge flow: pick a survivor, re-parent children, close the duplicate as `merged_into`, keep both employee numbers searchable.
4. **Rehire** — new service period, not a new employee; seniority computed from all periods.
5. **Reporting cycle** — A→B→C→A refused by trigger with the offending path named.
6. **Manager in another campus** — allowed, warned, flagged on the org chart.
7. **Transfer mid-approval** — pending approvals routed by *placement at submission time*, not current placement (M10).
8. **Relieved employee's approvals** — reassigned to the delegate, or escalated if none.
9. **Designation deleted while assigned** — refused; deactivation offered instead.
10. **Import with duplicate employee numbers** — whole batch rejected at dry run, with every collision listed.
11. **Import partially valid** — commit accepted rows only, with a downloadable rejection file; the batch remains reversible for 24 hours.
12. **Photo upload of 40 MB** — rejected at 5 MB with a clear limit; images are resized server-side.
13. **Concurrent edits** — optimistic concurrency on `updated_at`; the loser is shown a field-level diff, not "someone else saved".
14. **Timezone** — all dates are tenant-local `date`, not `timestamptz`; a joining date must not shift because a server is in UTC.
15. **Employee is their own manager** — refused.
16. **Suspension while sessions are active** — sessions terminated in the same transaction; the user sees a specific "account suspended" screen, not a generic error.
17. **Tenant with no departments yet** — creation is possible with placement deferred; the employee is `draft` until placed.
18. **Bulk transfer of 500 employees** — chunked at 100 per transaction, one batch id, resumable, progress reported.
19. **Deleted org unit with history** — placements retain the unit id; the UI renders "Science (removed)" rather than a blank.
20. **Self-service edit of a locked field** — the field is read-only with a "Request change" affordance that opens an approval task.

---

## 22. Error Handling

| Condition | HTTP | User-facing message |
|---|---|---|
| Not authenticated | 401 | Redirect to login, return path preserved |
| No grant on resource | 403 | "You do not have permission to view employee records." Screen renders the denial, not an empty list |
| Scope excludes the row | 404 | Deliberately **not** 403 — a department head must not learn that an employee exists in another department |
| Validation failure | 422 | Field-level messages; the form scrolls to the first error |
| Duplicate employee number | 409 | "Employee number EMP-0142 is already used by Ravi Kulkarni." |
| Illegal transition | 409 | "An employee on notice cannot return to probation." |
| Reporting cycle | 409 | "This would create a reporting loop: Ravi → Asha → Ravi." |
| Optimistic conflict | 409 | "Neha changed this record 40 seconds ago" + field diff + Reload/Overwrite |
| Storage failure on photo | 502 | Record saves; photo marked pending with a retry |
| Import file unreadable | 422 | Parser error with the line number |

Client-side: every mutation is a `useTransition` with an optimistic row where safe, a toast on
success and a rollback with an explanatory toast on failure. Errors are never `alert()`ed and never
swallowed to the console.

---

## 23. Acceptance Criteria

- [ ] An employee can be created, reach `active`, and be archived without ever holding a login.
- [ ] `staff.profile_id` exists, is unique both ways, and cross-tenant binding is rejected by the database.
- [ ] The 0031 backfill reports, per tenant, how many staff were matched to a profile and lists every one it could not match. It never guesses.
- [ ] Every illegal lifecycle transition is refused by Postgres, verified by a test that attempts all 64 pairs.
- [ ] Two overlapping placements for one employee are impossible (exclusion constraint proven by test).
- [ ] A reporting cycle is impossible (test attempts a 3-cycle and a 30-cycle).
- [ ] A department head listing employees receives only their department's rows **from RLS**, verified by querying as that role with the application bypassed.
- [ ] A user without `…personal.aadhaar` receives a payload with no Aadhaar key at all — not null, not masked, absent.
- [ ] Viewing a sensitive field writes an access event.
- [ ] Directory p95 < 400 ms at 10,000 employees with filters and scope applied.
- [ ] Org chart renders 2,000 nodes without blocking the main thread beyond 100 ms.
- [ ] Import of 5,000 rows completes with a dry-run report and is reversible for 24 hours.
- [ ] Suspending an employee terminates their sessions within 5 seconds, verified end-to-end.
- [ ] Every mutation produces exactly one audit row; a test asserts no code path writes `audit_logs` directly.
- [ ] Full keyboard operation of the directory and the profile; axe reports zero critical violations.

---

## 24. Future Enhancements

Org-chart drag-and-drop restructuring with a preview of affected permissions · succession planning
and flight-risk flags · skills matrix with gap analysis against designation requirements · employee
self-service portal as a separate surface · integration with background-verification vendors ·
face-recognition enrolment from the profile photo · e-signature workflow for appointment letters ·
what-if org modelling · position management (headcount budgeted against *positions*, not people) ·
multi-language employee-facing fields.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/hr/
│   ├── employees/
│   │   ├── page.tsx                    directory (server; reads searchParams)
│   │   ├── employees-table.tsx         client: table, filters, bulk bar
│   │   ├── employee-quick-view.tsx     client: drawer
│   │   ├── loading.tsx  error.tsx
│   │   ├── new/page.tsx                create wizard
│   │   ├── import/page.tsx             import wizard
│   │   └── [id]/
│   │       ├── layout.tsx              header + tabs (LayoutProps<'/hr/employees/[id]'>)
│   │       ├── page.tsx                overview
│   │       ├── personal/page.tsx
│   │       ├── employment/page.tsx
│   │       ├── documents/page.tsx
│   │       ├── access/page.tsx
│   │       ├── assets/page.tsx
│   │       ├── timeline/page.tsx
│   │       └── notes/page.tsx
│   └── org-chart/page.tsx  org-chart-view.tsx
├── app/(dashboard)/settings/hr/        grades, employment types, tags, skills
├── features/hr/employees/
│   ├── queries.ts        server-only, cache()d, scope-aware
│   ├── actions.ts        'use server' — async functions ONLY (see §0.6)
│   ├── schema.ts         Zod — imported by client and server
│   ├── types.ts          client-safe row shapes
│   ├── lifecycle.ts      transition table + guards, mirrored in SQL
│   ├── import.ts         parse, map, dry-run, commit
│   └── components/       employee-form, placement-editor, asset-panel, note-thread
├── features/hr/org-chart/
└── components/shared/    reused: data-table, form-fields, states, confirm-dialog
```

**Rule reinforced by two live bugs (§0.6):** `actions.ts` exports async functions only; schemas and
constants live in `schema.ts`/`types.ts`; a module holding shared *values* is never `'use client'`.

---

## 26. Supabase RLS Policies

```sql
alter table public.staff enable row level security;

-- Read: tenant match, not deleted, and within the caller's scope for employees.list
create policy staff_select on public.staff
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and deleted_at is null
  and (select iam.in_scope('employees.list', 'staff', id, org_unit_id, branch_id, profile_id))
);

-- Write: an explicit grant, evaluated once per statement via InitPlan hoisting
create policy staff_insert on public.staff
for insert to authenticated
with check (
  school_id = (select public.current_school_id())
  and (select iam.can('employees.create'))
);

create policy staff_update on public.staff
for update to authenticated
using (
  school_id = (select public.current_school_id())
  and (select iam.in_scope('employees.edit', 'staff', id, org_unit_id, branch_id, profile_id))
)
with check (school_id = (select public.current_school_id()));

-- No delete policy at all: archival is an UPDATE of deleted_at.
```

`iam.in_scope()` is `stable`, `security definer`, `set search_path = ''`, and reads the caller's
compiled snapshot (ADR-I6) rather than recomputing. Child tables carry the same pattern keyed on
their parent's scope. Sensitive **columns** are additionally protected by a column-privilege grant
and a view (`staff_public`) used by every non-HR consumer — RLS secures rows, column grants secure
fields, and both are needed.

---

## 27. Performance Optimizations

- Compiled permissions (ADR-I6): RLS reads one indexed snapshot row, never a recursive resolve.
- `(select fn())` wrapping so Postgres hoists the call to an InitPlan and evaluates it once per statement rather than once per row — already this repo's convention and non-negotiable at 2 M rows.
- Partial indexes keyed on `deleted_at is null` and on hot statuses.
- Directory list selects a narrow column set; the fat profile payload is fetched only on detail.
- `search_tsv` maintained by trigger; no `ilike '%…%'` in the directory path.
- Counts via `count(*) over ()` in the same query as the page, not a second round trip.
- Org chart from a closure table, fetched one level at a time, memoised client-side; virtualised rendering beyond 300 visible nodes.
- TanStack Table virtualisation past 200 rows; column visibility persisted per user.
- `cache()` on every server query so one render issues one set of queries.
- Bulk operations chunked at 100 rows per transaction with `for update skip locked` where contended.
- Photos served through a CDN-backed transform, never full-size in a list.
- Import streams the file; never loads 50 MB into memory.

---

## 28. Mobile App API Requirements

- **Delta sync:** `GET /api/v1/employees?updated_since=<iso>&cursor=` returning `{items, next_cursor, server_time, deleted_ids[]}` so a client can reconcile without a full refetch.
- **Compact projection:** `?fields=id,name,photo,designation,department,phone` — the mobile directory must not download qualification history.
- **Photo variants:** `?photo=thumb|small|full` with immutable URLs and long cache headers.
- **Offline:** directory cached with a 24-hour TTL; writes queued with an `Idempotency-Key` and replayed on reconnect; conflicts surfaced, never auto-merged.
- **Permission envelope:** every response carries `x-permission-version`; on change the client refetches its capability manifest (`GET /api/v1/me/permissions`) which lists granted resources and scopes so the app can hide controls it may not use.
- **Self-service:** `GET /api/v1/me/employee` and `PATCH` on the whitelisted subset, subject to the same approval routing as the web.
- **Push:** device registration reuses `user_devices`; suspension and role change push a silent invalidation that forces a token refresh.
- **Payload budget:** a 100-employee page ≤ 60 KB gzipped. Enforced by a contract test.
