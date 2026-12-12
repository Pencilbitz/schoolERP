# M16 — Reports

> **Scope note.** This is the reporting *engine* plus the IAM report catalogue. Every module M1–M15
> has a §17 naming its reports; this module is where those definitions live and run. It does not
> build a general BI tool, and it explicitly does not cover Attendance, Fees or Examination
> reporting — those arrive with their phases and register into the same engine.

---

## 1. Business Objective

Answer the questions an administrator, an auditor and an inspector actually ask — *who has access to
what, who works here, who left, who approved it* — as **reproducible, permission-safe, exportable
artefacts** rather than as ad-hoc screens someone screenshots.

**What exists (verified 2026-08-02).** Nothing. There is no reporting layer of any kind. Every list
screen has its own query and its own CSV export written by hand, the dashboard calls one
`dashboard_stats` RPC, and there is no scheduled delivery, no saved parameters and no report
history. Each new report today costs a new page, a new query, a new export function and a new
permission check — and each one is a fresh chance to leak across tenants or across scope.

**Value:** one engine, so a report is a *definition* (~40 lines) rather than a feature (~400), and
so permission and tenancy are enforced once rather than re-argued per report.

**The non-obvious argument for doing this in the IAM phase:** access reviews are a *compliance
obligation*, not a convenience. "Show me every person who could see student records last March, and
who granted it" is the question an auditor opens with. If the permission model (M4) ships without
the report that renders it, the model is unprovable — and an unprovable access model fails audit
regardless of how correct it is.

---

## 2. Functional Requirements

**FR-1 Report definitions, not report pages.** A report is a registered definition: key, title,
category, parameter schema, permission, data source, columns with types and formats, default
sort/group, export formats, retention. Adding a report means adding a definition.

**FR-2 Parameterisation.** Typed parameters (date, date range, org unit, role, employee, enum,
boolean, multi-select) with defaults, validation, and *dependent* parameters (choosing a department
narrows the designation list).

**FR-3 Permission-safe execution.** A report runs **as the requesting user**, through RLS and M4
scope. There is no service-role report path. A department head running the headcount report gets
their department's headcount, from the same definition the principal uses.

**FR-4 Point-in-time reporting.** Reports over effective-dated data (M1 placements, M4 grants, M5
org tree) accept an *as-of* date and return the world as it was. "Who reported to whom in March" is
answerable in June.

**FR-5 Snapshot vs live.** Every run may be saved as an immutable **snapshot** with its parameters,
row count, generator and timestamp. Compliance artefacts are snapshots; operational views are live.
A snapshot re-opened months later shows what it showed then, not what the query returns today.

**FR-6 Scheduling and delivery.** Cron-scheduled runs delivered in-app, by email (link) or to a
storage location, with recipients resolved by *role* rather than by a frozen list of addresses.

**FR-7 Export.** CSV, XLSX, PDF and JSON. PDF carries the tenant's letterhead (branding module),
the parameters, the generator, the timestamp and a page-of-pages footer — because a PDF without its
parameters is not evidence, it is a picture of some numbers.

**FR-8 Saved views.** A user saves parameter sets with a name; an admin can publish one tenant-wide.

**FR-9 Report catalogue.** A browsable, searchable, permission-filtered list — a user sees only
reports they may run. Categories: Access & Permissions, Workforce, Organisation, Compliance,
Security, Configuration.

**FR-10 Access review workflow.** The flagship report is not read-only: a reviewer walks a scoped
list of grants and marks each **keep / revoke / delegate**, and the revocations execute as real M4
changes with the review as their reason. A review that produces a PDF nobody acts on is theatre.

**FR-11 Run history and audit.** Every run recorded: who, when, parameters, row count, duration.
Reports over sensitive fields additionally write a read-audit event (M15 FR-8).

**FR-12 Performance guardrails.** Row cap, timeout, cost estimate before running, mandatory async
execution above a threshold, and a per-user concurrency limit. A report is never allowed to be the
thing that takes the tenant down.

**FR-13 Column-level redaction.** A report may expose a column the runner is not entitled to
(salary, identity number). Those columns are masked per-viewer, and masking happens in the
projection, not in the UI.

**FR-14 Statutory pack.** India-specific: staff strength by category for board affiliation returns
(CBSE/state), qualification register, police-verification status, PF/ESI enrolment status, and the
teacher-pupil ratio schedule. These have fixed shapes dictated by the form they feed.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Auditor | every user with student-record access, with who granted it and when | I can complete an access review | Access review report + grantor + date |
| US-2 | Compliance officer | to certify each grant keep/revoke | the review has an outcome | FR-10 workflow, revocations execute |
| US-3 | Principal | staff strength by department and category | I file the board return | Statutory pack, fixed shape |
| US-4 | HR manager | joiners and leavers for a month | I reconcile payroll | Date-range parameter, snapshot |
| US-5 | HOD | my department's headcount | I plan cover | Same definition, scoped result |
| US-6 | Auditor | the org chart as it stood on 31 March | historical reports reconcile | As-of parameter |
| US-7 | Security admin | dormant accounts and never-logged-in users | I close attack surface | Workforce/security report |
| US-8 | Sysadmin | roles with no members and permissions never used | I prune the model | Configuration report |
| US-9 | HR officer | the report emailed to me every Monday | I stop remembering | Schedule + role-resolved recipients |
| US-10 | Principal | a PDF with our letterhead | it goes to the board pack | Branded PDF with parameters |
| US-11 | Any user | to see only reports I can run | the catalogue is not a tease | Permission-filtered catalogue |
| US-12 | DPO | salary masked for viewers without the grant | least privilege in exports too | Column redaction in projection |
| US-13 | Ops | a runaway report to be stopped | the tenant stays up | Timeout, row cap, async threshold |
| US-14 | HR manager | last quarter's report to look the same today | numbers stop moving under me | Immutable snapshots |

---

## 4. UI/UX Wireframe Description

**Catalogue** (`/reports`) — cards by category, each showing what the report answers in a sentence,
its last run and whether it is scheduled. Search filters by title and by the question, not just the
title.

**Runner** (`/reports/[key]`) — parameters left, results right:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ ← Reports   Access review — who can see student records                     │
│             Point-in-time · as of 31 Mar 2026 · 84 grants · run 14:02       │
│ ┌───────────────────┬───────────────────────────────────────────────────┐   │
│ │ PARAMETERS        │  84 rows · 3 need review        [PDF][XLSX][Save] │   │
│ │                   │ ─────────────────────────────────────────────────  │   │
│ │ As of             │  User          Role         Scope    Granted by   │   │
│ │ [31 Mar 2026 ▾]   │  ▸ R. Nair     Class Tchr   Dept 7   S.Rao 12 Jan │   │
│ │                   │    students.read · students.update                │   │
│ │ Resource          │       [Keep] [Revoke] [Delegate]        ← FR-10    │   │
│ │ [students ▾]      │  ▸ M. Iyer     Exam Coord   All       ⚠ direct    │   │
│ │                   │    students.read  · no role · granted 3 Feb       │   │
│ │ Department        │       [Keep] [Revoke]                              │   │
│ │ [All ▾]           │  ▸ System Int. API          All       ⚠ service   │   │
│ │                   │                                                    │   │
│ │ ☑ Include expired │  ⓘ 3 grants are direct-to-user rather than via a  │   │
│ │ ☐ Include service │    role. Direct grants are invisible in the role   │   │
│ │                   │    matrix — review them first.                     │   │
│ │ [Run]  Est. ~0.4s │                                                    │   │
│ └───────────────────┴───────────────────────────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────────────┘
```

Design decisions:

- **The estimate is shown before the run.** A user who knows a report will take 40 seconds picks
  narrower parameters. A spinner teaches nothing.
- **Findings are surfaced, not left to be spotted.** The callout about direct grants is generated by
  the definition, because the entire value of an access review is noticing the three anomalies among
  eighty-four ordinary rows.
- **Actions live in the report.** Review decisions execute here (FR-10); the alternative is a PDF
  emailed to someone who then hand-edits roles in another screen and forgets two.
- **As-of is in the header, always visible.** The single worst reporting bug is a reader assuming
  "now" while looking at March.
- **Long runs degrade gracefully**: past the async threshold the run detaches, the user gets a
  notification, and the result lands in run history rather than holding a browser tab hostage.

**Snapshot view** — identical layout, header banner: *"Snapshot taken 1 Apr 2026 by S. Rao.
Read-only."* No Run button, no live actions.

**Schedule dialog** — cadence, parameters (with relative dates: "last month", "as of run date" —
never a frozen literal), recipients by role, format, and a plain-language preview: *"Every Monday
07:00, joiners and leavers for the previous week, XLSX, to Principal and HR Manager."*

---

## 5. Navigation Flow

```
Reports (catalogue)
  ├── category → report → Runner → [Run] → results
  │                                  ├── [Export] → format → file
  │                                  ├── [Save snapshot] → history entry
  │                                  ├── [Save view] → named parameters
  │                                  ├── [Schedule] → dialog
  │                                  └── row action (FR-10) → confirm + reason → M4 change
  ├── My saved views
  ├── Schedules            (own; all with `iam.reports.schedule_manage`)
  └── History              → run → snapshot (if kept) or re-run with same parameters

Entity pages → "Report" shortcuts (e.g. Department → headcount, pre-parameterised)
Audit (M15) → access review report deep-link for a date range
```

---

## 6. Screen List

| # | Screen | Route | Permission | Notes |
|---|---|---|---|---|
| S-1 | Catalogue | `/reports` | `iam.reports.read` | Permission-filtered |
| S-2 | Runner | `/reports/[key]` | per-report | Parameters + results |
| S-3 | Snapshot | `/reports/snapshots/[id]` | per-report | Immutable |
| S-4 | History | `/reports/history` | `iam.reports.read` | Own; all with manage |
| S-5 | Saved views | `/reports/views` | `iam.reports.read` | Publish needs manage |
| S-6 | Schedules | `/reports/schedules` | `iam.reports.schedule` | |
| S-7 | Access review | `/reports/access-review` | `iam.reports.access_review` | Workflow, not a table |
| S-8 | Statutory pack | `/reports/statutory` | `iam.reports.statutory` | Fixed shapes |
| S-9 | Definition admin | `/settings/reports` | `iam.reports.configure` | Enable/disable, caps, retention |

---

## 7. Database Tables

```sql
-- Definitions are code (a build-time registry). This table carries the
-- per-tenant *policy* over them: enabled, caps, retention, overrides.
create table iam.report_settings (
  school_id     uuid not null,
  report_key    text not null,
  enabled       boolean not null default true,
  row_cap       int,                          -- null = engine default
  timeout_ms    int,
  snapshot_keep_months int not null default 24,
  updated_by    uuid,
  updated_at    timestamptz not null default now(),
  primary key (school_id, report_key)
);

create table iam.report_runs (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  report_key    text not null,
  parameters    jsonb not null,
  as_of         date,
  run_by        uuid,                          -- null = scheduled/system
  run_kind      text not null default 'manual'
                  check (run_kind in ('manual','scheduled','api')),
  status        text not null default 'running'
                  check (status in ('running','ready','failed','cancelled','capped')),
  row_count     int,
  duration_ms   int,
  error         text,
  correlation_id uuid,
  created_at    timestamptz not null default now()
);

create table iam.report_snapshots (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  run_id        uuid not null references iam.report_runs(id),
  report_key    text not null,
  title         text not null,
  parameters    jsonb not null,
  columns       jsonb not null,                -- frozen column defs: shape must not drift
  rows          jsonb,                          -- inline when small
  file_path     text,                           -- storage when large (F4)
  row_count     int not null,
  taken_by      uuid,
  taken_at      timestamptz not null default now(),
  expires_at    timestamptz,
  locked        boolean not null default false  -- legal hold: never expires
);

create table iam.report_views (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null,
  report_key   text not null,
  name         text not null,
  parameters   jsonb not null,
  owner_id     uuid not null,
  is_shared    boolean not null default false,
  created_at   timestamptz not null default now(),
  unique (school_id, report_key, owner_id, name)
);

create table iam.report_schedules (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  report_key    text not null,
  name          text not null,
  cron          text not null,                  -- validated 5-field
  timezone      text not null default 'Asia/Kolkata',
  parameters    jsonb not null,                 -- relative tokens allowed
  format        text not null default 'xlsx',
  recipient_roles uuid[] not null default '{}',
  recipient_users uuid[] not null default '{}',
  delivery      text not null default 'email'
                  check (delivery in ('email','in_app','storage')),
  is_active     boolean not null default true,
  last_run_at   timestamptz,
  last_status   text,
  next_run_at   timestamptz,
  created_by    uuid not null,
  created_at    timestamptz not null default now()
);

-- Access review campaigns (FR-10)
create table iam.access_reviews (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null,
  name          text not null,
  scope         jsonb not null,                 -- resource / org unit / role filter
  as_of         date not null,
  due_date      date,
  status        text not null default 'open'
                  check (status in ('open','in_progress','completed','cancelled')),
  opened_by     uuid not null,
  opened_at     timestamptz not null default now(),
  completed_at  timestamptz
);

create table iam.access_review_items (
  id            uuid primary key default gen_random_uuid(),
  review_id     uuid not null references iam.access_reviews(id) on delete cascade,
  subject_id    uuid not null,
  grant_ref     jsonb not null,                 -- snapshot of the grant reviewed
  decision      text check (decision in ('keep','revoke','delegate','defer')),
  decided_by    uuid,
  decided_at    timestamptz,
  reason        text,
  executed_at   timestamptz,                    -- when a revoke actually applied
  execution_error text
);
```

**Why definitions are code, not rows.** A report definition contains SQL. Putting user-editable SQL
in a table and executing it is a SQL-injection surface and an RLS-bypass surface in one. Definitions
live in the repo, get reviewed, and get typed parameters; tenants configure *policy* over them.
Custom-report authoring is FE-2, and when it comes it will be a constrained query builder that emits
a validated AST — never free-text SQL.

---

## 8. Relationships

```
iam.report_runs ──1:0..1──> iam.report_snapshots
iam.report_schedules ──1:N──> iam.report_runs        (via run_kind='scheduled')
iam.access_reviews ──1:N──> iam.access_review_items
iam.access_review_items ──> iam.grants (by reference in grant_ref, NOT by FK)
iam.report_views ──N:1──> profiles (owner)
iam.report_settings ──N:1──> schools
```

`grant_ref` is a **snapshot, not a foreign key**, for the same reason M15's actor has none: a review
item must survive the revocation it caused. If the FK existed, executing a revoke would either
cascade the evidence away or block the revoke.

---

## 9. Indexes

```sql
create index on iam.report_runs (school_id, report_key, created_at desc);
create index on iam.report_runs (school_id, run_by, created_at desc);
create index on iam.report_snapshots (school_id, report_key, taken_at desc);
create index on iam.report_snapshots (expires_at) where not locked;
create index on iam.report_schedules (next_run_at) where is_active;
create index on iam.report_views (school_id, report_key, owner_id);
create index on iam.access_review_items (review_id, decision);
create index on iam.access_review_items (review_id) where decision is null;  -- "what's left"
```

The partial index on undecided items is the one the reviewer's screen hits on every keystroke of
progress; over a 4,000-item campaign it is the difference between instant and sluggish.

---

## 10. Constraints

| # | Constraint | Enforced by |
|---|---|---|
| C-1 | Report runs as the caller | No service-role client in the report path; lint rule bans the import |
| C-2 | Row cap enforced server-side | `limit cap + 1`; status `capped` when exceeded |
| C-3 | Timeout enforced | `statement_timeout` per run; `failed` with a clear message |
| C-4 | Snapshots immutable | No update path; `columns` frozen at capture |
| C-5 | Cron validated | 5-field parse; minimum interval 15 min; no `* * * * *` |
| C-6 | Schedule recipients resolve at run time | Roles → members at delivery, not at creation |
| C-7 | Locked snapshots never expire | Retention job skips `locked` |
| C-8 | Review revocation is a real M4 change | Executes `revokeGrant()`, audited, `correlation_id` = review |
| C-9 | Statutory shapes are versioned | Definition carries `form_version`; changing it is a new key |
| C-10 | Masked columns never reach the client | Redaction in the projection; asserted by test |
| C-11 | ≤ 3 concurrent runs per user, ≤ 20 per tenant | Queue; excess is queued, not rejected |

---

## 11. API Design

| Method | Route | Purpose | Permission |
|---|---|---|---|
| GET | `/api/reports` | Catalogue, permission-filtered | `iam.reports.read` |
| GET | `/api/reports/:key` | Definition + parameter schema | per-report |
| POST | `/api/reports/:key/run` | Run (sync or queued) | per-report |
| GET | `/api/reports/runs/:id` | Status + result | owner or manage |
| POST | `/api/reports/runs/:id/snapshot` | Freeze | per-report |
| GET | `/api/reports/snapshots/:id` | Read snapshot | per-report |
| POST | `/api/reports/:key/export` | Export a run | per-report |
| GET/POST/DELETE | `/api/reports/views` | Saved views | `iam.reports.read` |
| GET/POST/PATCH/DELETE | `/api/reports/schedules` | Schedules | `iam.reports.schedule` |
| POST | `/api/reports/access-reviews` | Open a campaign | `iam.reports.access_review` |
| PATCH | `/api/reports/access-reviews/:id/items/:itemId` | Decide | reviewer |
| POST | `/api/reports/access-reviews/:id/complete` | Close + execute | `iam.reports.access_review` |

Runs above the async threshold return `202` with a run id; the client polls or waits for the
notification. Sync runs return rows inline with `X-Report-Duration` and `X-Report-Capped` headers.

---

## 12. Server Actions

```
src/features/reports/
  registry.ts       REPORTS — typed definitions (key → schema, permission, query, columns)
  engine.ts         runReport() · estimateCost() · applyRedaction() · enforceCaps()
  actions.ts        runReportAction · saveSnapshot · saveView · createSchedule
                    openAccessReview · decideReviewItem · completeAccessReview
  queries.ts        catalogue · runHistory · snapshot · schedules · reviewProgress
  schema.ts         Zod parameter schemas, shared client/server
  export/           csv.ts xlsx.ts pdf.tsx json.ts
  definitions/      access-review.ts workforce.ts organisation.ts compliance.ts
                    security.ts configuration.ts statutory.ts
```

A definition, in full:

```ts
export const dormantAccounts = defineReport({
  key: 'iam.security.dormant_accounts',
  title: 'Dormant and never-used accounts',
  question: 'Which accounts have not signed in recently, or ever?',
  category: 'security',
  permission: 'iam.reports.security',
  parameters: z.object({
    inactiveDays: z.number().int().min(30).max(730).default(90),
    includeNeverLoggedIn: z.boolean().default(true),
    orgUnitId: z.string().uuid().nullable().default(null),
  }),
  columns: [
    { key: 'full_name',    label: 'Name',        type: 'text' },
    { key: 'email',        label: 'Email',       type: 'text', mask: 'iam.users.read_contact' },
    { key: 'role',         label: 'Role',        type: 'text' },
    { key: 'last_sign_in', label: 'Last sign-in',type: 'datetime', emptyLabel: 'Never' },
    { key: 'days_idle',    label: 'Idle',        type: 'days', severity: (v) => v > 180 && 'high' },
  ],
  findings: (rows) => rows.filter(r => r.last_sign_in === null).length
    ? { level: 'warning', text: `${n} accounts have never been used — revoke or complete onboarding.` }
    : null,
  run: async (tx, p) => tx.rpc('iam_report_dormant_accounts', p),   // RLS applies
});
```

The definition carries the *question*, the mask permission per column, the severity rule and the
findings generator. That is what makes a report 40 lines instead of a page.

---

## 13. Validation Rules

| Field | Rule | Message |
|---|---|---|
| Date range | `from ≤ to`; span ≤ report max (default 366d) | *Choose a range of up to one year.* |
| `as_of` | Not before tenant creation; not in the future | *Pick a date between {created} and today.* |
| Org unit | Must be within the runner's scope | *You can only report on your own departments.* |
| Cron | 5 fields, ≥ 15-minute interval | *Schedules can run at most every 15 minutes.* |
| Recipients | At least one role or user; roles must exist | *Add at least one recipient.* |
| Schedule parameters | Relative tokens only for dates | *Use "last month" so the schedule stays current.* |
| View name | 1–60 chars, unique per user per report | *You already have a view with that name.* |
| Review scope | Must select at least one resource or org unit | *Choose what this review covers.* |
| Review decision | `revoke` requires a reason ≥ 10 chars | *Say why this access is being removed.* |
| Export format | In the definition's allowed set | *This report cannot be exported as PDF.* |

**Why schedules reject literal dates.** A schedule saved with `from = 2026-08-01` emails the same
frozen month forever, and nobody notices for a year because the file arrives on time. Relative
tokens (`last_month`, `as_of_run_date`, `trailing_7d`) resolve at run time.

---

## 14. Permission Matrix

| Permission | Super admin | School admin | Principal | HR manager | HOD | Teacher |
|---|:--:|:--:|:--:|:--:|:--:|:--:|
| `iam.reports.read` (catalogue) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `iam.reports.workforce` | ✓ | ✓ | ✓ | ✓ | dept | — |
| `iam.reports.organisation` | ✓ | ✓ | ✓ | ✓ | dept | — |
| `iam.reports.access_review` | ✓ | ✓ | ✓ | — | — | — |
| `iam.reports.security` | ✓ | ✓ | ✓ | — | — | — |
| `iam.reports.compliance` | ✓ | ✓ | ✓ | ✓ | — | — |
| `iam.reports.statutory` | ✓ | ✓ | ✓ | ✓ | — | — |
| `iam.reports.configuration` | ✓ | ✓ | — | — | — | — |
| `iam.reports.schedule` | ✓ | ✓ | ✓ | ✓ | — | — |
| `iam.reports.schedule_manage` (others') | ✓ | ✓ | — | — | — | — |
| `iam.reports.configure` | ✓ | ✓ | — | — | — | — |

`iam.reports.read` is universal because the catalogue is permission-filtered — a teacher sees the
handful of reports about themselves, not an empty page with a locked feel.

**Scope is not a second permission.** A HOD holding `iam.reports.workforce` at `department` scope
runs the same definition as the principal; M4 narrows the rows. There is no "HOD headcount report"
duplicate definition, which is exactly the duplication this engine exists to prevent.

---

## 15. Notifications

| Event | Recipients | Channel | Mandatory |
|---|---|---|---|
| Async run completed / failed | Requester | In-app (+ email if > 5 min) | ✅ |
| Scheduled report delivered | Recipients | Email (link) + in-app | ☐ (per schedule) |
| Scheduled report failed twice | Owner + admins | In-app + email | ✅ |
| Access review opened | Reviewers | In-app + email | ✅ |
| Access review due in 3 days / overdue | Reviewers, then their manager | In-app + email | ✅ |
| Access review completed | Opener, security admins | In-app + email | ✅ |
| Review revocations executed | Affected users | In-app + email | ✅ |
| Snapshot expiring in 30 days | Owner | In-app | ☐ |

Affected users are told their access was removed. Silent revocation produces a support ticket
("I can't see students any more") instead of an understood decision.

---

## 16. Automation Rules

| # | Trigger | Action |
|---|---|---|
| A-1 | Schedule due | Run as a service identity carrying the *owner's* effective permissions; deliver |
| A-2 | Run exceeds threshold (5 s) | Detach to async, notify on completion |
| A-3 | Run exceeds timeout (60 s default) | Cancel, mark failed, suggest narrower parameters |
| A-4 | Schedule fails twice consecutively | Pause it, notify the owner — do not fail silently forever |
| A-5 | Schedule owner deactivated | Pause; require reassignment (their permissions no longer exist) |
| A-6 | Quarterly | Auto-open the standing access review for privileged roles |
| A-7 | Review completed | Execute revocations, audit each with the review as `correlation_id` |
| A-8 | Review overdue by 7 days | Escalate to the reviewer's manager (M5 chain) |
| A-9 | Snapshot past `expires_at`, not locked | Purge file and row; audited |
| A-10 | Definition's `form_version` changes | Existing snapshots keep their frozen columns; new runs use the new shape |

**A-1 is the subtle one.** A scheduled report must run with a real permission set, not as a
superuser. It executes with the *owner's* compiled permissions as of run time — so if the owner
loses access to a department, the Monday email quietly narrows, which is correct. A-5 handles the
owner disappearing entirely: a schedule with no live owner is paused, never run as root.

---

## 17. Reports

The IAM catalogue. Every one of these is a definition in `definitions/`.

**Access & permissions**
| Key | Answers |
|---|---|
| `access_review` | Who can do what to which resource, at what scope, granted by whom, when |
| `permission_by_user` | One user's complete effective permission set, with derivation path |
| `permission_by_resource` | Everyone who can touch a resource — the auditor's opening question |
| `role_membership` | Roles, members, and members' other roles |
| `direct_grants` | Grants bypassing roles — the anomalies |
| `privileged_access` | Holders of admin/configure/delete/export permissions |
| `delegations` | Active delegations with expiry |
| `permission_changes` | Grant/revoke history with actor and reason |
| `denied_attempts` | Authorisation failures by user and resource |
| `orphan_permissions` | Permissions granted to nobody; roles with no members |

**Workforce**
| Key | Answers |
|---|---|
| `headcount` | By department, designation, grade, type; headcount and FTE |
| `joiners_leavers` | Movement in a period, with reasons |
| `employee_directory` | Filterable roster, exportable |
| `probation_due` | Confirmations falling due |
| `contract_expiry` | Fixed-term contracts ending in 90 days |
| `document_compliance` | Missing/expiring mandatory documents (M9) |
| `reporting_lines` | Who reports to whom, as of a date |
| `vacancy` | Filled vs budgeted per designation |

**Organisation / configuration / security / compliance**
| Key | Answers |
|---|---|
| `org_structure` | The tree as of a date, with heads |
| `department_changes` | Moves, merges, splits in a period |
| `dormant_accounts` | Idle and never-used accounts |
| `mfa_adoption` | Who has MFA, who does not, by role |
| `password_health` | Age, reset frequency, lockouts |
| `session_anomalies` | Concurrent locations, unusual hours |
| `config_drift` | Settings changed in a period, by whom |
| `police_verification` | Statutory status per employee |
| `qualification_register` | Qualifications vs designation requirements |
| `staff_strength_return` | Board-return shape, `form_version`-pinned |

---

## 18. Dashboard Widgets

| Widget | Content | Permission |
|---|---|---|
| Access review status | Open campaigns, % decided, overdue | `iam.reports.access_review` |
| Scheduled reports | Next run, last status | `iam.reports.schedule` |
| Recent runs | Last 5, with duration | `iam.reports.read` |
| Compliance snapshot | Document/verification/qualification gaps | `iam.reports.compliance` |
| Pinned report | Any report's top rows or a single figure | per-report |

The pinned-report widget is what connects M16 to M17: a dashboard tile is a report definition
rendered small, not a separate query written twice.

---

## 19. Audit Logs

| Event | Severity | Notes |
|---|---|---|
| `iam.report.run` | info | Key, parameters, row count, duration |
| `iam.report.export` | notice | Format, row count; high for reports with masked columns |
| `iam.report.snapshot` | info | |
| `iam.report.schedule.created/updated/deleted` | notice | Recipients recorded |
| `iam.report.settings.changed` | high | Caps and retention are safety controls |
| `iam.access_review.opened/completed` | high | Scope, item count, outcomes |
| `iam.access_review.decided` | notice | Per item, with reason |
| `iam.access_review.revocation_executed` | high | Links to the M4 change |

Reports touching sensitive columns additionally write M15 read-audit rows — running the directory
report with identity numbers visible is a bulk read of identity numbers, and the trail should say so.

---

## 20. Activity Timeline

Per report: runs, exports, schedule changes, settings changes. Per access review: opened, each
decision, execution results, completion. The review timeline is the artefact an auditor asks for
next year — "you say you reviewed this; show me who decided what, and when."

---

## 21. Edge Cases

**EC-1 The report returns 200,000 rows.** Capped at the definition's limit, status `capped`, banner:
*"Showing the first 50,000 of 200,000+. Narrow the range or export instead."* Exports stream and may
exceed the display cap up to the export cap.

**EC-2 A user runs the same report the principal ran, and gets fewer rows.** Correct and expected —
but confusing, so scoped runs show a footer: *"Scoped to Science department (your access)."*
Unexplained row-count differences destroy trust in reporting faster than any bug.

**EC-3 As-of predates the data.** Effective-dated tables return the state as of that date; tables
without history cannot answer it. The definition declares which parameters it can honour, and the
runner disables `as_of` where it would be a lie rather than silently returning today's data.

**EC-4 A schedule's owner loses permission mid-life.** The report narrows (A-1). If the owner loses
the report permission entirely, the schedule pauses and notifies (A-5) — it does not run with stale
authority.

**EC-5 A snapshot's definition changes.** Snapshots freeze their columns (C-4). An old snapshot
renders with its own shape and a note: *"Taken with report version 2; the current version differs."*

**EC-6 Two schedules deliver at the same minute to the same recipient.** Delivery batches per
recipient per 15-minute window into one email with multiple attachments/links.

**EC-7 Review item's grant already revoked by someone else.** Item marked `keep`/`revoke` still
records the decision, but execution is a no-op with `execution_error = 'already revoked'` — recorded,
not hidden.

**EC-8 Revocation fails (e.g. last admin protection, M3).** The item shows failed with the reason,
the review cannot complete until it is resolved or explicitly deferred. Silent partial execution of
an access review is worse than none.

**EC-9 Empty result.** Empty state names the reason and offers the widening action, and — where
emptiness is *good news* ("no dormant accounts") — says so explicitly rather than showing a blank.

**EC-10 PDF of a 30-column report.** Landscape, column priority from the definition, overflow
columns dropped with a note; XLSX offered as the complete alternative.

**EC-11 Tenant with no branding configured.** PDF falls back to name and address; never renders a
broken image or a placeholder logo.

**EC-12 Concurrent access reviews over overlapping scope.** Allowed, but the second warns and shows
the overlap — two reviewers making opposite decisions on one grant is resolved last-write-wins with
both recorded.

---

## 22. Error Handling

| Code | Situation | User sees |
|---|---|---|
| `REPORT_TIMEOUT` | Over `timeout_ms` | *This took too long. Narrow the date range or filter by department.* |
| `REPORT_CAPPED` | Over row cap | *Showing the first N. Export for the full set.* (banner, not an error) |
| `REPORT_PARAM_INVALID` | Zod failure | Field-level messages on the parameter form |
| `REPORT_FORBIDDEN` | No permission | *You don't have access to this report.* + who to ask |
| `REPORT_SCOPE_EMPTY` | Scope resolves to nothing | *You aren't assigned to any department, so this report has nothing to show.* |
| `REPORT_DISABLED` | Disabled for the tenant | *This report is turned off for your school.* |
| `REPORT_CONCURRENCY` | Over limit | *You have 3 reports running. This one is queued.* |
| `SCHEDULE_CRON_INVALID` | Bad cron | *Check the schedule — reports can run at most every 15 minutes.* |
| `REVIEW_EXECUTION_FAILED` | Revoke rejected | *Couldn't remove this access: {reason}. Resolve it or defer the item.* |
| `EXPORT_FAILED` | Render/storage error | *The export failed. The report ran fine — try a different format.* |

`REPORT_SCOPE_EMPTY` is separated from an empty result deliberately: "you have no departments" is a
configuration problem with a fix, and telling the user "no results" hides it.

---

## 23. Acceptance Criteria

- [ ] A new report is added by writing one definition file; no new route, query file or export code.
- [ ] The same definition run by a principal and an HOD returns tenant-wide and department rows
      respectively, with the scope footer shown.
- [ ] No report path can construct a service-role client — enforced by a lint rule with a test.
- [ ] `as_of = 2026-03-31` on `org_structure` returns March's tree, verified against a fixture with
      a known reorganisation.
- [ ] A snapshot taken today renders identically after the definition's columns change.
- [ ] A masked column is absent from the API response, the CSV and the PDF for a viewer without the
      grant — asserted in all three.
- [ ] A 100,000-row report exports to XLSX without exceeding 512 MB of server memory.
- [ ] An access review of 500 grants can be completed, and every `revoke` decision results in an
      actual M4 revocation, audited with the review's `correlation_id`.
- [ ] A failed revocation blocks completion and is visible.
- [ ] A schedule with `last_month` delivers the correct month in two consecutive months.
- [ ] A schedule whose owner is deactivated pauses and notifies within one cycle.
- [ ] The catalogue shows a teacher only the reports they may run.
- [ ] p95 for `headcount` at 2,000 employees is < 1.5 s.

---

## 24. Future Enhancements

| # | Enhancement | Why later |
|---|---|---|
| FE-1 | Cross-module reporting (attendance × staffing) | Those modules do not exist yet |
| FE-2 | Custom report builder emitting a validated AST | Needs the engine proven first; free SQL is never an option |
| FE-3 | Charts and pivots in-report | Tables and exports first; visualisation without trust is decoration |
| FE-4 | Comparative periods (this month vs last) | Definition-level, after the base engine |
| FE-5 | Materialised views for heavy definitions | Only once real p95s identify which |
| FE-6 | Subscriptions ("email me when a threshold trips") | Overlaps M8 alerting; needs a single alerting home |
| FE-7 | Board-return e-filing integration | Depends on external portals |

---

## 25. Next.js Folder Structure

```
src/app/(dashboard)/reports/
  page.tsx                       Catalogue (server, permission-filtered)
  [key]/page.tsx                 Runner shell
  [key]/report-runner.tsx        Client: parameters, results, actions
  snapshots/[id]/page.tsx        Immutable view
  history/page.tsx  views/page.tsx  schedules/page.tsx
  access-review/page.tsx         Campaign list
  access-review/[id]/page.tsx    Review workflow
  statutory/page.tsx

src/app/(dashboard)/settings/reports/page.tsx    Definition policy admin

src/features/reports/
  registry.ts engine.ts actions.ts queries.ts schema.ts
  definitions/*.ts  export/*.ts
  components/ parameter-form.tsx result-table.tsx findings-callout.tsx
```

Parameter forms are generated from the Zod schema in `schema.ts` — the same schema validates on the
server. One declaration, two enforcement points, no drift between what the form allows and what the
action accepts.

---

## 26. Supabase RLS Policies

```sql
alter table iam.report_runs      enable row level security;
alter table iam.report_snapshots enable row level security;
alter table iam.report_views     enable row level security;
alter table iam.report_schedules enable row level security;
alter table iam.access_reviews   enable row level security;

create policy report_runs_read on iam.report_runs
  for select using (
    school_id = (select iam.current_school_id())
    and (run_by = (select auth.uid())
         or (select iam.has_permission('iam.reports.schedule_manage','all')))
  );

create policy report_views_rw on iam.report_views
  for all using (
    school_id = (select iam.current_school_id())
    and (owner_id = (select auth.uid()) or is_shared)
  ) with check (owner_id = (select auth.uid()));

create policy review_items_decide on iam.access_review_items
  for update using (
    exists (select 1 from iam.access_reviews r
            where r.id = review_id
              and r.school_id = (select iam.current_school_id())
              and (select iam.has_permission('iam.reports.access_review','all')))
  );
```

**The important RLS statement about this module is a negative one:** report *data* has no policies of
its own, because reports never read through a privileged path. `runReport()` uses the request-scoped
client, so `headcount` is protected by `staff`'s policies, `access_review` by `iam.grants`'s. A
report cannot leak what its underlying tables do not already leak — which is the single design
decision that makes a reporting engine safe to build in a multi-tenant product.

---

## 27. Performance Optimizations

1. **Cost estimate before run** — a cheap `explain`-derived or count-based estimate drives both the
   shown estimate and the async decision.
2. **Async above 5 s**, with the result in run history.
3. **Keyset paging** in result tables; the browser never holds 50,000 rows.
4. **Streaming exports** — row-by-row to storage; XLSX via a streaming writer.
5. **Snapshot reuse** — an identical definition + parameters + `as_of` within the cache window
   returns the existing snapshot instead of re-running.
6. **Compiled permissions** (M4) make access reports index scans rather than recursive resolution.
7. **`statement_timeout` per run**, set from `report_settings`.
8. **Scheduled runs off-peak** by default, jittered so 400 tenants do not fire at 07:00:00.
9. **Read replica** for scheduled and heavy runs.
10. **Definition-declared indexes** — a definition names the indexes it depends on, and a CI check
    asserts they exist. A report whose index was dropped by a later migration fails the build, not
    production.

---

## 28. Mobile App API Requirements

| Endpoint | Purpose | Notes |
|---|---|---|
| `GET /m/reports` | Catalogue, filtered | Mobile-suitable reports only |
| `POST /m/reports/:key/run` | Run | Always async; result via push |
| `GET /m/reports/runs/:id` | Result | Paged, 25 rows |
| `GET /m/reports/access-reviews` | My review items | The main mobile use case |
| `PATCH /m/reports/access-reviews/:id/items/:itemId` | Decide | Offline-queued with conflict handling |

Access review on mobile is deliberate: reviewers are principals and HODs who will otherwise let a
campaign sit for three weeks. Deciding "keep / revoke" on a phone in a queue is how reviews finish.

Exports are not available on mobile — same reasoning as M15: an uncontrolled copy of the workforce
dataset on a personal device. The mobile app can *trigger* a scheduled delivery to the user's
registered email instead.

---

## Dependency Summary

| Depends on | For | Status |
|---|---|---|
| M4 permission engine | Scope, masking, access reports | Specified (this phase) |
| M1/M5 effective dating | `as_of` reporting | Specified (this phase) |
| M15 audit | Run/export audit, read audit | Specified (this phase) |
| M14 notifications | Delivery, review reminders | Specified; **blocked on F5** |
| F4 file storage | Export artefacts, large snapshots | ⛔ Not built |
| Branding module | PDF letterhead | ✅ Built (`settings/branding`) |
| `pg_cron` | Schedules | Available |

**Blocking:** scheduled *email* delivery needs F5; file exports need F4. In-app run + view + inline
CSV download works without either, so the engine and the access-review workflow can ship in I-5
while delivery follows.
