# M12 — Shift Management

> **Cut-line.** This module defines **shift patterns, rules and assignments** — the master data that
> says what a working day *should* look like. Computing what actually happened (marks, late counts,
> overtime payable) is Phase 4 (Attendance) and Phase 9 (Payroll). Building both here would create
> two sources of truth for the same minute.
>
> | Built here | Deferred |
> |---|---|
> | Shift definitions, breaks, grace, rotation patterns | Attendance marks and punches |
> | Assignment to employees, units and dates | Late/overtime *calculation runs* |
> | Weekly off patterns, roster generation | Payroll consequences |
> | The rule set every calculation reads | Attendance dashboards |

---

## 1. Business Objective

Give attendance, payroll and leave one authoritative answer to "was this person supposed to be here,
between when and when, and what counts as late?"

Nothing of this exists. `staff` has no shift, no working hours, no weekly off. The attendance table
records presence against a date with no expected window, so "late" is currently unanswerable and
overtime is not even representable. A school with a morning and an afternoon session — the normal
case for a large Indian school — cannot express it.

**Value:** one rule set, versioned and effective-dated, that every downstream calculation reads
instead of inventing.

---

## 2. Functional Requirements

**FR-1 Shift definitions.** Code, name, type (`fixed · flexible · split · rotating · night`), start
and end, and whether the end crosses midnight.

**FR-2 Break rules.** Zero or more breaks per shift, each paid or unpaid, fixed or floating, with a
maximum duration.

**FR-3 Grace and tolerance.** Late grace (minutes after start that still counts on time), early-exit
grace, minimum hours for a full day, minimum hours for a half day, and a maximum daily cap.

**FR-4 Late rules.** Graduated: N late marks in a period → a consequence (warning, half-day
deduction, leave deduction). Defined as data; **applied** by Phase 4.

**FR-5 Overtime rules.** Threshold after which extra time counts, rounding, daily and weekly caps,
whether prior approval is required (routing through M10), and multipliers by day type (weekday,
weekly off, holiday).

**FR-6 Weekly off patterns.** Fixed days, alternating (2nd and 4th Saturday — near-universal in
Indian schools), or rotating by cycle.

**FR-7 Rotation.** A named cycle of shifts over N days or weeks, with a start anchor, so a rotating
roster generates rather than being typed.

**FR-8 Assignment.** A shift attaches to an employee, a designation, a department or the tenant, with
effective dates. Nearest and most specific assignment wins.

**FR-9 Roster.** Generate, view and override a per-employee daily roster for a date range, honouring
rotation, weekly offs, holidays and leave.

**FR-10 Exceptions.** A single day's override for one employee with a reason, and a bulk override
for an event (sports day, exam duty).

**FR-11 Effective dating and versioning.** Changing a shift creates a new version from a date; the
old version continues to describe past days, so recomputing March uses March's rules.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | HR manager | to define a morning and afternoon shift | a two-session school is representable | Both defined with distinct windows |
| US-2 | HR manager | 15 minutes' grace | a traffic jam is not a half-day | Grace applied by Phase 4's calculation |
| US-3 | HR manager | 2nd and 4th Saturday off | it matches our actual calendar | Alternating weekly-off pattern |
| US-4 | HR manager | a rotating security roster | night duty rotates fairly | Cycle definition generates the roster |
| US-5 | HOD | to see my department's roster | I can plan cover | Roster grid, scoped by M4 |
| US-6 | HR officer | to override one day for exam duty | reality has exceptions | Bulk exception with reason |
| US-7 | Payroll | overtime rules I can rely on | pay is defensible | Rules versioned and effective-dated |
| US-8 | HR manager | to change a shift from next month | past months still compute correctly | New version from a date; history intact |
| US-9 | Teacher | to see my own shift | I know when I am expected | Self-service view |
| US-10 | Principal | staff without a shift | nobody is unmeasured | Unassigned report |

---

## 4. UI/UX Wireframe Description

**Shifts** (`/settings/hr/shifts`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Shifts                                              [+ Shift]             │
├───────────────────────────────────────────────────────────────────────────┤
│ Morning        MOR   07:30 – 13:30   Fixed   1 break (30 m unpaid)   142  │
│                Grace 15 m · Half-day ≥ 3 h · Full ≥ 5.5 h                 │
│ Afternoon      AFT   12:30 – 18:30   Fixed   1 break (30 m unpaid)    64  │
│ General        GEN   09:00 – 17:00   Fixed   1 break (45 m unpaid)    38  │
│ Night Security NGT   20:00 – 06:00   Night ⏰ crosses midnight          4  │
│ Rotating Sec.  RSEC  cycle of 3 (MOR→AFT→NGT), 7-day blocks             6  │
└───────────────────────────────────────────────────────────────────────────┘
```

The `⏰ crosses midnight` marker is not decoration: it changes every date calculation downstream, and
an editor that hides it produces silent off-by-one-day errors in payroll.

**Shift editor** — tabs: `Timing · Breaks · Grace & rules · Overtime · Weekly off`. A live preview
strip renders the day as a timeline (work, break, grace zones) so the configuration is visible rather
than inferred from six number fields.

**Roster** (`/hr/roster`) — employees down, dates across, cells coloured by shift, with weekly offs,
holidays and approved leave shown distinctly. Filter by department, shift, unassigned. Click a cell
to override; drag across cells to bulk override.

**Assignment** — a rules list showing precedence: tenant default → department → designation →
employee, with an "effective shift" preview for a chosen employee and date that names which rule won.

---

## 5. Navigation Flow

```
/settings/hr/shifts
 ├── (index)              catalogue
 ├── /[id]                editor (timing, breaks, rules, overtime)
 ├── /assignments         precedence rules
 └── /rotations           cycle definitions
/hr/roster
 ├── ?from=&to=&unit=     grid (URL state)
 ├── /generate            generation wizard
 └── /exceptions          overrides log
/settings/profile         employee's own shift (read-only)
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Shift catalogue | `/settings/hr/shifts` | `settings.shifts` |
| S-2 | Shift editor | `…/[id]` | `settings.shifts` |
| S-3 | Assignment rules | `…/assignments` | `settings.shifts` |
| S-4 | Rotation cycles | `…/rotations` | `settings.shifts` |
| S-5 | Roster grid | `/hr/roster` | `hr.roster` |
| S-6 | Roster generation | `…/generate` | `hr.roster.generate` |
| S-7 | Exception dialog | modal | `hr.roster.override` |
| S-8 | Exceptions log | `…/exceptions` | `hr.roster` |
| S-9 | My shift | `/settings/profile` | self |
| S-10 | Unassigned report | `…/shifts?filter=unassigned` | `settings.shifts` |

---

## 7. Database Tables

```sql
create table public.hr_shifts (
  id, school_id, code text not null, name text not null,
  shift_type text not null,                 -- fixed|flexible|split|rotating|night
  start_time time, end_time time,
  crosses_midnight boolean not null default false,
  flexible_core_start time, flexible_core_end time,   -- flexible
  min_hours_full numeric(4,2), min_hours_half numeric(4,2),
  max_hours_day numeric(4,2),
  late_grace_minutes smallint not null default 0,
  early_exit_grace_minutes smallint not null default 0,
  weekly_off_pattern jsonb not null default '{"kind":"fixed","days":[0]}',
  colour text, is_active boolean not null default true, sort_order integer,
  effective_from date not null default current_date, effective_to date,
  version smallint not null default 1, supersedes_id uuid,
  unique (school_id, code, version)
);

create table public.hr_shift_breaks (
  id, shift_id uuid not null references public.hr_shifts(id) on delete cascade,
  name text, start_time time, end_time time,
  duration_minutes smallint, is_paid boolean not null default false,
  is_floating boolean not null default false, sort_order smallint
);

create table public.hr_late_rules (
  id, school_id, shift_id uuid, period text not null,     -- week|month|term
  occurrence_from smallint not null, occurrence_to smallint,
  consequence text not null,                -- none|warning|half_day|leave_deduction|salary_deduction
  deduction_value numeric(6,2), leave_type_id uuid references public.leave_types(id)
);

create table public.hr_overtime_rules (
  id, school_id, shift_id uuid,
  threshold_minutes smallint not null default 30,
  rounding_minutes smallint not null default 15,
  max_daily_minutes smallint, max_weekly_minutes smallint,
  requires_approval boolean not null default true,
  multiplier_weekday numeric(3,2) not null default 1.0,
  multiplier_weekly_off numeric(3,2) not null default 1.5,
  multiplier_holiday numeric(3,2) not null default 2.0,
  is_active boolean not null default true
);

create table public.hr_rotation_cycles (
  id, school_id, code text, name text,
  cycle_length smallint not null, unit text not null,      -- day|week
  anchor_date date not null, is_active boolean not null default true
);
create table public.hr_rotation_steps (
  id, cycle_id uuid not null references public.hr_rotation_cycles(id) on delete cascade,
  step_no smallint not null, shift_id uuid not null, unique (cycle_id, step_no)
);

create table public.hr_shift_assignments (
  id, school_id,
  scope text not null,                      -- tenant|org_unit|designation|staff
  org_unit_id uuid, designation_id uuid, staff_id uuid,
  shift_id uuid, rotation_cycle_id uuid,    -- exactly one
  effective_from date not null, effective_to date,
  priority smallint not null default 0,     -- higher wins on equal specificity
  created_by, created_at
);

create table public.hr_roster_days (        -- generated; the resolved answer per person per day
  school_id, staff_id, work_date date,
  shift_id uuid, is_weekly_off boolean not null default false,
  is_holiday boolean not null default false, holiday_id uuid,
  expected_start timestamptz, expected_end timestamptz,
  expected_minutes smallint,
  source text not null,                     -- rule|rotation|exception|leave
  exception_id uuid, generated_at timestamptz not null default now(),
  primary key (staff_id, work_date)
);

create table public.hr_roster_exceptions (
  id, school_id, staff_id uuid, org_unit_id uuid,   -- one or bulk
  work_date date not null, shift_id uuid, is_off boolean not null default false,
  reason text not null, batch_id uuid, created_by, created_at
);
```

---

## 8. Relationships

```
schools 1───* hr_shifts 1───* hr_shift_breaks · hr_late_rules · hr_overtime_rules
hr_rotation_cycles 1───* hr_rotation_steps ───* hr_shifts
hr_shift_assignments *───1 hr_shifts | hr_rotation_cycles
hr_shift_assignments *───1 iam.org_units | designations | staff
staff 1───* hr_roster_days ───1 hr_shifts
hr_roster_exceptions ──overrides──→ hr_roster_days
hr_roster_days *───1 holidays (M10)
```

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `shifts_code_version_uq` | `unique (school_id, code, version)` | Versioning |
| `shifts_active_idx` | `(school_id, effective_from desc) where is_active` | Current version lookup |
| `assignments_resolve_idx` | `(school_id, scope, effective_from desc)` | Precedence resolution |
| `assignments_staff_idx` | `(staff_id) where staff_id is not null` | Direct assignment |
| `roster_days_pk` | `primary key (staff_id, work_date)` | **The hot path** — Phase 4 reads this per punch |
| `roster_days_date_idx` | `(school_id, work_date)` | Grid render, daily jobs |
| `roster_days_shift_idx` | `(school_id, shift_id, work_date)` | Shift-wise headcount |
| `exceptions_date_idx` | `(school_id, work_date)` | Override application |
| `rotation_steps_idx` | `(cycle_id, step_no)` | Cycle walk |

`hr_roster_days` is the table attendance will join on for every punch of every employee every day.
It is primary-keyed on exactly that lookup and is partitioned by year.

---

## 10. Constraints

- Exactly one of `shift_id` / `rotation_cycle_id` on an assignment; exactly one scope reference matching `scope`.
- `min_hours_half <= min_hours_full <= max_hours_day`.
- `crosses_midnight` must be true when `end_time <= start_time`, enforced by trigger — the single most common configuration error in shift systems.
- Break windows must fall inside the shift; total break duration < shift duration.
- `hr_late_rules`: `occurrence_from <= occurrence_to`; ranges within a `(shift, period)` may not overlap (exclusion constraint).
- Overtime multipliers between 1.0 and 3.0; caps ≥ threshold.
- `hr_rotation_steps.step_no` contiguous from 1.
- Assignment windows for the same scope+target may not overlap (exclusion on a daterange).
- `hr_roster_days` is written only by the generator and the exception applier.
- A shift referenced by any assignment or roster day cannot be deleted — deactivate and version instead.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `GET/POST/PATCH` | `/api/v1/shifts` | Catalogue; PATCH creates a new version when timing rules change |
| `GET/POST` | `/api/v1/shifts/{id}/breaks` · `/late-rules` · `/overtime-rules` | |
| `GET/POST` | `/api/v1/rotation-cycles` | |
| `GET/POST/DELETE` | `/api/v1/shift-assignments` | Precedence rules |
| `GET` | `/api/v1/shift-assignments/resolve?staff=&date=` | Which rule wins, and why |
| `POST` | `/api/v1/roster/generate` | `{from, to, unit?, staff?}` → counts |
| `GET` | `/api/v1/roster?from=&to=&unit=` | Grid |
| `GET` | `/api/v1/roster/{staff_id}?from=&to=` | One person |
| `POST` | `/api/v1/roster/exceptions` | Single or bulk `{staff[]|unit, dates[], shift_id|off, reason}` |
| `GET` | `/api/v1/me/roster?from=&to=` | Self-service |
| `GET` | `/api/v1/shifts/unassigned` | Staff with no effective shift |

`/resolve` returning *why* is the debugging tool that stops "the roster is wrong" tickets from
becoming archaeology.

---

## 12. Server Actions

```
features/hr/shifts/actions.ts
  createShift · updateShift(→ new version) · deactivateShift
  saveBreaks · saveLateRules · saveOvertimeRules
  createRotationCycle · saveRotationSteps
  createAssignment · endAssignment
  generateRoster(input)        → { days, staff, skipped }
  addRosterException · bulkRosterException · removeException
```

`updateShift` is deliberately **version-creating** when timing, grace or break rules change, and a
plain update only for cosmetic fields (name, colour, sort order). Editing the times of a shift that
has already been used to compute attendance would rewrite history silently.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| `code` | 2–20, `[A-Z0-9_-]`, unique per tenant |
| times | `start_time` required for fixed/night; flexible requires core window inside the outer window |
| grace | 0–120 minutes |
| `min_hours_*` | 0–24, ordered as in §10 |
| breaks | inside the shift; non-overlapping; total < shift duration |
| late rules | non-overlapping occurrence ranges per period |
| overtime | threshold 0–480; caps ≥ threshold; multipliers 1.0–3.0 |
| rotation | cycle length 2–28; steps = cycle length; anchor not in the future |
| assignment | window non-overlapping for the same target; effective_from ≥ today unless backdating is permitted |
| generation range | ≤ 366 days per run |
| exception | reason ≥ 5 chars; date within an open payroll period unless overridden |

---

## 14. Permission Matrix

| Resource | Owner | Admin | HR Manager | Principal | HOD | Employee |
|---|---|---|---|---|---|---|
| `settings.shifts` | ✓ | ✓ | ✓ | ▲ view | ▲ view | ▲ view |
| `settings.shifts.rules` (late/OT) | ✓ | ✓ | ✓ | — | — | — |
| `hr.roster` (view) | ✓ | ✓ | ✓ | ✓ campus | ✓ dept | ✓ own |
| `hr.roster.generate` | ✓ | ✓ | ✓ | ▲ campus | — | — |
| `hr.roster.override` | ✓ | ✓ | ✓ | ▲ campus | ▲ dept | — |
| `settings.shifts.assign` | ✓ | ✓ | ✓ | ▲ campus | — | — |

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `shift.assigned` / `.changed` | employee, manager | in-app, email |
| `shift.version_created` | HR, payroll | in-app |
| `roster.generated` | requester | in-app with counts |
| `roster.exception_added` | affected employees, manager | in-app, push |
| `roster.bulk_exception` | all affected, HR | in-app, email |
| `shift.unassigned_staff` | HR | weekly digest |
| `roster.generation_failed` | HR, IT | in-app, email |
| `shift.rules_changed` | HR, payroll, principal | in-app, email — pay-affecting |

Employees are told when their expected hours change. A roster changed without notice is
indistinguishable, from the employee's side, from an unfair late mark.

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Roster generation | nightly, 60 days ahead | Generate missing `hr_roster_days` for active staff |
| Rotation advance | on generation | Walk the cycle from the anchor; assign the step's shift |
| Weekly off application | on generation | Apply the pattern (fixed / alternating / rotating) |
| Holiday application | on generation | Mark holiday days from the unit's calendar (M10) |
| Leave application | on leave approval (Phase 9) | Mark the roster day as leave; the expected window remains for reference |
| Exception application | on exception | Overwrite the generated day; `source='exception'` |
| Reassignment | on placement change (M1) | Regenerate future roster days for that employee |
| Version cutover | on `effective_from` | Future roster days regenerate against the new version; past days untouched |
| Unassigned sweep | weekly | Active staff with no effective shift → report and notify HR |
| Stale roster cleanup | yearly | Days older than 3 years archived to cold storage |

Regeneration only ever touches **future** days. That single rule is what keeps payroll reproducible.

---

## 17. Reports

Shift master with rules · Staff by shift · Unassigned staff · Roster for a date range (per employee
and per unit) · Roster exceptions with reasons · Rotation schedule preview · Weekly-off calendar per
unit · Expected hours by employee and month (the input payroll reconciles against) · Shift coverage
by hour (how many staff are expected on site at 11:00) · Shift change history · Rule version history.

---

## 18. Dashboard Widgets

`staff_by_shift` (donut) · `unassigned_staff` (KPI, should be zero) · `on_duty_now` (KPI from the
roster, not from attendance) · `coverage_by_hour` (area chart) · `exceptions_this_week` (list) ·
`roster_generated_through` (KPI — the date the roster is generated to, so a gap is visible before it
bites) · `rules_changed_30d` (feed).

---

## 19. Audit Logs

Shifts, breaks, late rules, overtime rules, rotations and assignments are all audited via
`withAudit()`. Version creation records the supersession explicitly.

Roster **generation** is not audited per day — 248 staff × 60 days is 14,880 rows and would drown
the log. One audit row per generation run with the range, filters, counts and duration; individual
days carry `generated_at` and `source`. Exceptions *are* audited individually, because each is a
human decision with a reason.

---

## 20. Activity Timeline

Per shift: created, versioned, rules changed, deactivated — with the effective date of each. Per
employee: shift assigned, changed, exceptions applied — merged into the M1 employee timeline so
"why was I marked late on 14 August?" is answerable from one place.

---

## 21. Edge Cases

1. **Night shift crossing midnight** — `expected_start`/`expected_end` are `timestamptz`, so a 20:00–06:00 shift on the 14th ends on the 15th. The roster day is keyed on the *start* date; Phase 4 must join on that, and the column comment says so.
2. **DST** — India has none, but campuses abroad might; expected times are computed in the unit's timezone (M5) and stored as absolute timestamps.
3. **Shift edited after attendance was computed** — refused as an edit; a new version is created from a future date.
4. **Backdated assignment** — permitted only with `hr.roster.override` and a reason; regenerates the affected past days and flags them for recomputation by Phase 4.
5. **Employee with two overlapping assignments** — the exclusion constraint prevents it at the same specificity; across specificities, the most specific wins (staff > designation > unit > tenant), then priority, then latest `effective_from`.
6. **Employee with no assignment at any level** — no roster day generated; appears in the unassigned report. **Not** defaulted to a general shift, because a silent default produces silently wrong pay.
7. **Rotation anchor before the employee joined** — the cycle position is computed from the anchor regardless; the employee simply starts mid-cycle.
8. **Holiday falling on a weekly off** — marked as weekly off; not double-counted.
9. **Leave on a holiday** — the roster day stays a holiday; leave is not consumed (rule owned by the leave type, M10 `counts_holidays`).
10. **Bulk exception across a department of 60** — one batch id, chunked, resumable, one notification per employee and one summary to HR.
11. **Exception on a date already processed by payroll** — refused unless the period is reopened; the message names the period.
12. **Alternating Saturday pattern across a month boundary** — computed from an ISO week ordinal anchored on the tenant's `week_start`, not from "the nth Saturday of the month", which drifts.
13. **Split shift with a 4-hour gap** — modelled as two work blocks via breaks with `is_paid=false`; the editor's timeline preview makes the gap visible.
14. **Flexible shift with no fixed start** — grace is meaningless; the editor disables it and says why.
15. **Generation for 60 days × 2,000 staff** — 120,000 rows; chunked, upserted, and idempotent, so a re-run repairs rather than duplicates.
16. **Employee relieved mid-range** — future roster days beyond `relieved_on` are deleted on status change.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| End ≤ start without `crosses_midnight` | 422 | "This shift ends before it starts. Tick 'crosses midnight' if that is intended." |
| Overlapping assignment | 409 | Names the conflicting assignment and its window |
| Break outside shift | 422 | "The lunch break (13:00–13:30) falls outside 07:30–13:30." |
| Overlapping late-rule ranges | 422 | Names both ranges |
| Editing a used shift | 409 | "This shift has been used for attendance. Save creates version 2 from a date you choose." |
| Exception on a closed period | 409 | "August payroll is closed. Reopen it or choose another date." |
| Generation range too large | 422 | "Generate at most 366 days at a time." |
| Delete referenced shift | 409 | "142 staff are assigned to this shift." |
| No effective shift | 200 + warning | Reported, never silently defaulted |

---

## 23. Acceptance Criteria

- [ ] A night shift crossing midnight produces `expected_end` on the following calendar day, verified for a 20:00–06:00 shift.
- [ ] `crosses_midnight` is enforced by trigger, not by the form.
- [ ] Assignment precedence resolves staff > designation > unit > tenant, then priority, then latest — verified across a matrix of overlapping rules, with `/resolve` naming the winner.
- [ ] An employee with no assignment gets **no roster day** and appears in the unassigned report — never a defaulted shift.
- [ ] Editing timing on a used shift creates a version; past days keep the old version's rules.
- [ ] Regeneration touches only future days; a test asserts past rows are byte-identical afterwards.
- [ ] Roster generation is idempotent: running it twice produces the same rows and no duplicates.
- [ ] Alternating weekly off is computed from an anchored week ordinal and stays correct across month and year boundaries for 24 months.
- [ ] Holidays and weekly offs never double-count.
- [ ] Generation of 2,000 staff × 60 days completes in under 60 s, chunked, resumable.
- [ ] `hr_roster_days` lookup for one staff/date is a single primary-key hit.
- [ ] **No attendance calculation ships in this module** — the cut-line holds; a grep for punch/mark logic finds none.

---

## 24. Future Enhancements

Shift-swap requests between employees routed through M10 · self-service shift preference with
constraint solving · demand-based rostering from timetable load · fatigue rules (minimum rest
between shifts, maximum consecutive nights) · geofenced shift start · compressed work weeks ·
shift bidding · integration with the class timetable so a teacher's expected presence derives from
their periods · AI roster optimisation for coverage versus cost.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/settings/hr/shifts/
│   ├── page.tsx  shifts-table.tsx
│   ├── [id]/page.tsx  shift-editor.tsx  day-timeline-preview.tsx
│   ├── assignments/page.tsx  assignment-rules.tsx  resolve-preview.tsx
│   └── rotations/page.tsx  cycle-editor.tsx
├── app/(dashboard)/hr/roster/
│   ├── page.tsx  roster-grid.tsx  exception-dialog.tsx
│   ├── generate/page.tsx
│   └── exceptions/page.tsx
├── features/hr/shifts/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── resolver.ts      assignment precedence (pure, shared with SQL contract test)
│   ├── generator.ts     roster generation, chunked and idempotent
│   ├── patterns.ts      weekly-off and rotation arithmetic
│   └── components/
└── supabase/functions/roster-generator/    nightly 60-day horizon
```

---

## 26. Supabase RLS Policies

```sql
create policy shifts_select on public.hr_shifts
for select to authenticated
using (school_id = (select public.current_school_id()));

create policy shifts_write on public.hr_shifts
for all to authenticated
using (school_id = (select public.current_school_id()) and (select iam.can('settings.shifts','edit')))
with check (school_id = (select public.current_school_id()));

create policy roster_select on public.hr_roster_days
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and (
    staff_id = (select public.my_staff_id())
    or (select iam.in_scope('hr.roster','view','staff', staff_id, null, null, null))
  )
);

-- Roster days are written only by the generator (definer) and the exception applier.
revoke insert, update, delete on public.hr_roster_days from authenticated;
```

Shifts are readable by every tenant user — an employee must be able to see the definition of the
shift they are held to. Rules that carry pay consequences (late, overtime) are gated separately.

---

## 27. Performance Optimizations

`hr_roster_days` is the pre-computed answer, so Phase 4's per-punch lookup is one primary-key hit
rather than a rule evaluation — that materialisation is the entire performance argument for this
module · generation is chunked at 5,000 rows per transaction and idempotent via upsert · the table
is partitioned by year with 3-year hot retention · the grid query selects a narrow projection and
virtualises both axes · assignment resolution is memoised per (staff, date-range) during a generation
run rather than resolved per day · weekly-off and rotation arithmetic is pure integer maths on an
anchored ordinal, no date-library calls in the inner loop · shift definitions are tenant-invariant
between edits and cached with a version key.

---

## 28. Mobile App API Requirements

`GET /api/v1/me/roster?from=&to=` — the single most-used endpoint here. Returns date, shift name,
expected window, off/holiday/leave flags; ≤ 40 bytes per day, so a month is under 2 KB.

Cached aggressively with a `roster_version` per employee bumped on regeneration or exception, so the
app refetches only when something actually changed. A push notification accompanies any exception
affecting the next 7 days — a roster change the employee learns about on arrival is the failure mode
this module exists to prevent.

`GET /api/v1/roster?unit=&date=` for a manager's day view, compact projection, scoped by M4.
Widget/complication support returns just today's expected window so a home-screen widget costs one
tiny request. No attendance marking here — that endpoint belongs to Phase 4 and this module
deliberately does not expose one.
