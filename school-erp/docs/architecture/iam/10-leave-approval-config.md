# M10 — Leave & Approval Configuration

> **Cut-line, stated first.** The brief says *Configuration*, and the roadmap puts leave
> transactions in Phase 9 (HR/Payroll). This module therefore builds **the approval routing engine
> and the leave master data** — not balances, accrual, encashment or the leave application itself.
>
> | Built here | Deferred to Phase 9 |
> |---|---|
> | Leave type catalogue and rules | Balance ledger, accrual runs, carry-forward |
> | Approval matrix, delegation, escalation | The leave application form and its workflow |
> | Holiday calendar mapping | Encashment, payroll integration |
> | A **generic** approval engine any module can route through | Leave analytics |
>
> The approval engine is the real deliverable. Leave is its first consumer; purchase requests, fee
> concessions, transfer certificates and salary revisions are the next four, and none of them should
> get their own approval implementation.

---

## 1. Business Objective

Give the ERP one configurable answer to "who must say yes, in what order, and what happens when they
don't" — so that every module needing an approval inherits routing, delegation, escalation and audit
instead of reinventing them.

Nothing of this exists today. There is no approval table, no routing, no delegation, no escalation.
`role_permissions.can_approve` exists as a *capability* flag, which answers "may this person approve
things" but never "must this specific request go to this specific person".

**Value:** an approval engine that survives a reorganisation, a resignation and a two-week absence
without anything stalling silently.

---

## 2. Functional Requirements

**FR-1 Generic approval requests.** Any entity can raise an approval request: `{module, entity_type,
entity_id, payload, requester}`. The engine owns routing, state and history; the module owns meaning.

**FR-2 Approval matrix.** Rules keyed on module, request type, org unit, amount/duration band and
requester attributes, producing an ordered list of approval **steps**.

**FR-3 Approver resolution, five strategies.** Reporting manager (walk N levels up) · unit head ·
a named role holder within a scope · a named person · a dynamic rule (e.g. the class teacher of the
student in question). Resolution happens **at submission** and is stored, so a later reorganisation
does not reroute an in-flight request.

**FR-4 Step semantics.** Sequential or parallel; `all`, `any`, or `quorum(n)` within a step; optional
steps; auto-approve conditions.

**FR-5 Alternate approvers and delegation.** A named alternate per rule, plus M3's delegation
(a person delegating their own approvals for a period, with an exclusion list).

**FR-6 Escalation.** Per step: after N hours with no action, notify → escalate to the next level →
auto-approve or auto-reject at a final deadline. Working-hours-aware, so a Friday evening request
does not escalate over the weekend.

**FR-7 Leave type catalogue.** Code, label, paid/unpaid, annual entitlement, accrual method,
minimum and maximum consecutive days, notice required, whether it needs a document, whether it may
be negative, half-day support, gender or employment-type applicability, encashable, carry-forward
rules. Configuration only — the ledger is Phase 9.

**FR-8 Holiday mapping.** Which holiday calendar applies to which unit, and whether a leave type
counts holidays and weekly-offs as leave days.

**FR-9 Approval inbox.** One queue per approver across every module, with bulk approve/reject,
delegation state, SLA countdown and full request context inline.

**FR-10 Simulation.** Given a hypothetical request, show the resolved chain before anything is
submitted — the "who will this go to?" question, answered.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | HR manager | to define leave types with rules | policy is data, not code | Catalogue with applicability and rules |
| US-2 | HR manager | leave over 5 days to need the principal | long absences get oversight | Duration-banded rule adds a second step |
| US-3 | Teacher | to know who will approve before I apply | no surprises | Simulation shows the chain |
| US-4 | HOD | one inbox for every approval | I do not hunt across modules | Unified inbox with module filters |
| US-5 | HOD | to delegate while I am away | nothing stalls | Delegation with exclusions; both notified |
| US-6 | Principal | requests to escalate if ignored | approvals do not rot | Escalation after N working hours |
| US-7 | HR manager | an alternate when the manager post is vacant | a vacancy is not a blockage | Alternate resolution; vacancy reported |
| US-8 | Admin | approvals unaffected by a reorganisation | in-flight work is stable | Chain frozen at submission (M5 §16) |
| US-9 | Auditor | the full approval history | decisions are accountable | Timeline with actor, time, comment, delegation |
| US-10 | Finance | amount-banded approval | large sums get more eyes | Band rules; the engine is not leave-specific |

---

## 4. UI/UX Wireframe Description

**Approval matrix** (`/settings/approvals`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Approval rules                    [Simulate] [+ Rule]                     │
│ Module: [Leave ▾]                                                         │
├───────────────────────────────────────────────────────────────────────────┤
│ ▾ Casual leave                                                            │
│   Rule 1  ≤ 2 days · any unit                                             │
│           Step 1  Reporting manager (1 level)   · 24 h → escalate         │
│   Rule 2  3–5 days · any unit                                             │
│           Step 1  Reporting manager             · 24 h → escalate         │
│           Step 2  Head of department            · 48 h → escalate         │
│   Rule 3  > 5 days · any unit                                             │
│           Step 1  Reporting manager                                       │
│           Step 2  Head of department                                      │
│           Step 3  Principal (role, campus scope) · 72 h → notify only     │
│ ▾ Medical leave                                                           │
│   Rule 1  any · requires document                                         │
│           Step 1  Reporting manager                                       │
│           Step 2  HR Manager (role)  ⚑ document verification required     │
└───────────────────────────────────────────────────────────────────────────┘
```

Rules are ordered and the **first match wins**; the editor shows which rule a given request would
hit as you type its parameters, because an unreachable rule buried under a broader one is the most
common configuration mistake in any matrix.

**Simulation panel** — enter requester, type, duration, dates → the resolved chain with actual
names, current delegations applied, and any unresolved step flagged in red with the reason
("no reporting manager set").

**Approval inbox** (`/approvals`)

```
┌───────────────────────────────────────────────────────────────────────────┐
│ Approvals                     3 pending · 1 escalating   [Delegate ▾]     │
│ [All][Leave][Documents][Fees]  [Sort: SLA ▾]                              │
├───────────────────────────────────────────────────────────────────────────┤
│ ⏱ 4 h left  Casual leave · Ravi Kulkarni                                  │
│             12–14 Aug (3 days) · Reason: family function                  │
│             Step 1 of 2 · Balance after: 6 days                           │
│             [Approve] [Reject] [Ask for info] [View]                      │
│ ⏱ 22 h      Medical leave · Neha Iyer      📎 certificate attached        │
│ ⚠ ESCALATED Long leave · Suresh Patil · from Asha Menon (no action 72 h)  │
└───────────────────────────────────────────────────────────────────────────┘
```

Every card carries enough context to decide **without opening it** — that is what makes bulk
approval safe rather than reckless.

**Leave types** (`/settings/hr/leave-types`) — catalogue with rules; each type shows how many
approval rules reference it, so deactivating one warns about orphaned routing.

---

## 5. Navigation Flow

```
/approvals                        my inbox
 ├── ?module=leave                filters
 ├── /[id]                        request detail + history
 ├── /delegated                   approvals I have delegated / been delegated
 └── /history                     decided by me

/settings/approvals               matrix
 ├── /[module]                    rules per module
 ├── /simulate                    chain simulation
 └── /escalations                 escalation defaults + working hours
/settings/hr/leave-types          catalogue
/settings/hr/holiday-calendars    calendars and unit mapping
```

---

## 6. Screen List

| # | Screen | Route | Resource |
|---|---|---|---|
| S-1 | Approval inbox | `/approvals` | `approvals.inbox` |
| S-2 | Request detail | `/approvals/[id]` | `approvals.inbox` |
| S-3 | Decision dialog | modal | `approvals.decide` |
| S-4 | Delegated approvals | `/approvals/delegated` | `approvals.delegate` |
| S-5 | Approval matrix | `/settings/approvals` | `approvals.rules` |
| S-6 | Rule editor | modal | `approvals.rules` |
| S-7 | Simulation | `/settings/approvals/simulate` | `approvals.rules` |
| S-8 | Escalation settings | `…/escalations` | `approvals.rules` |
| S-9 | Leave types | `/settings/hr/leave-types` | `settings.leave_types` |
| S-10 | Holiday calendars | `/settings/hr/holiday-calendars` | `settings.holidays` |

---

## 7. Database Tables

```sql
-- The generic engine
create table iam.approval_rules (
  id, school_id, module text not null, request_type text not null,
  name text not null, priority integer not null default 100,   -- first match wins, low = first
  org_unit_id uuid,                        -- null = any
  applies_to_employment_types text[],
  condition jsonb not null default '{}',   -- {duration_days:{gte:3,lte:5}} | {amount:{gt:100000}}
  is_active boolean not null default true,
  auto_approve_condition jsonb,
  created_by, created_at, updated_at
);

create table iam.approval_rule_steps (
  id, rule_id uuid not null references iam.approval_rules(id) on delete cascade,
  step_no smallint not null,
  strategy text not null,        -- reporting_manager|unit_head|role|person|dynamic
  levels_up smallint,            -- reporting_manager
  role_id uuid, scope text,      -- role + scope (e.g. campus)
  person_staff_id uuid,          -- person
  dynamic_key text,              -- dynamic resolver registered in code
  mode text not null default 'all',   -- all|any|quorum
  quorum smallint,
  is_optional boolean not null default false,
  alternate_staff_id uuid,
  sla_hours integer,
  on_timeout text not null default 'escalate',  -- notify|escalate|auto_approve|auto_reject
  escalate_to text,                              -- unit_head|next_level|person|role
  escalate_ref uuid,
  unique (rule_id, step_no)
);

create table iam.approval_requests (
  id, school_id, module text not null, request_type text not null,
  entity_type text not null, entity_id uuid not null,
  requester_staff_id uuid not null, requester_profile_id uuid not null,
  requester_org_unit_id uuid,                -- frozen at submission
  payload jsonb not null,                    -- module-owned summary for the inbox card
  rule_id uuid,                              -- which rule matched
  status text not null default 'pending',    -- pending|approved|rejected|cancelled|expired|info_requested
  current_step smallint not null default 1,
  submitted_at timestamptz not null default now(),
  decided_at timestamptz, decided_by uuid, decision_note text,
  due_at timestamptz,
  unique (module, entity_type, entity_id) where status = 'pending'
);

create table iam.approval_steps (          -- the frozen, resolved chain
  id, request_id uuid not null references iam.approval_requests(id) on delete cascade,
  step_no smallint not null, mode text not null, quorum smallint,
  status text not null default 'waiting',  -- waiting|active|approved|rejected|skipped|escalated
  sla_hours integer, due_at timestamptz,
  activated_at, completed_at,
  unique (request_id, step_no)
);

create table iam.approval_step_approvers (
  id, step_id uuid not null references iam.approval_steps(id) on delete cascade,
  staff_id uuid not null, profile_id uuid not null,
  resolved_via text not null,              -- reporting_manager|unit_head|role|person|alternate|escalation|delegation
  delegated_from uuid,
  decision text,                            -- approved|rejected|abstained
  decided_at timestamptz, note text,
  notified_at timestamptz, reminded_count smallint not null default 0
);

create table iam.approval_events (
  id, request_id, event text not null, step_no smallint,
  actor_id uuid, detail jsonb, created_at
);

create table iam.approval_working_hours (
  school_id uuid primary key, timezone text not null,
  week_start_day smallint, working_days smallint[] not null,
  day_start time not null, day_end time not null,
  exclude_holidays boolean not null default true
);

-- Leave master data (configuration only)
create table public.leave_types (
  id, school_id, code text not null, label text not null,
  is_paid boolean not null default true,
  annual_entitlement numeric(5,1),
  accrual_method text,                      -- none|monthly|quarterly|annual|on_joining
  min_days numeric(4,1), max_consecutive_days numeric(4,1),
  notice_days smallint not null default 0,
  requires_document boolean not null default false,
  document_type_id uuid references public.document_types(id),
  allows_half_day boolean not null default true,
  allows_negative_balance boolean not null default false,
  counts_holidays boolean not null default false,
  counts_weekly_off boolean not null default false,
  applies_to_gender text, applies_to_employment_types text[],
  applies_after_months smallint not null default 0,
  is_encashable boolean not null default false,
  carry_forward_max numeric(5,1),
  colour text, sort_order integer, is_active boolean not null default true,
  unique (school_id, code)
);

create table public.holiday_calendars (id, school_id, name, academic_session_id, is_default);
create table public.holidays (id, school_id, calendar_id, date, name, kind, is_half_day);
create table public.holiday_calendar_units (calendar_id, org_unit_id, primary key (calendar_id, org_unit_id));
```

---

## 8. Relationships

```
iam.approval_rules 1───* iam.approval_rule_steps
iam.approval_requests *───1 iam.approval_rules (matched at submission)
iam.approval_requests 1───* iam.approval_steps 1───* iam.approval_step_approvers
iam.approval_requests 1───* iam.approval_events
iam.approval_step_approvers *───1 staff · profiles
iam.approval_rule_steps *───1 iam.roles · staff · iam.org_units
leave_types *───1 document_types
holiday_calendars 1───* holidays · holiday_calendar_units ───* iam.org_units
```

The engine has **no foreign key to leave** — `entity_type`/`entity_id` are polymorphic on purpose,
which is what lets fees, transfers and purchases route through the same tables (FR-1).

---

## 9. Indexes

| Index | Columns | Rationale |
|---|---|---|
| `approval_requests_pending_idx` | `(school_id, status, due_at) where status = 'pending'` | Inbox and SLA sweep |
| `approval_requests_entity_uq` | `unique (module, entity_type, entity_id) where status = 'pending'` | One live request per entity |
| `approval_requests_requester_idx` | `(requester_staff_id, submitted_at desc)` | "My requests" |
| `approval_step_approvers_inbox_idx` | `(profile_id, decision) where decision is null` | **The inbox query** — one index scan |
| `approval_steps_active_idx` | `(request_id, step_no) where status = 'active'` | Current step |
| `approval_steps_due_idx` | `(due_at) where status = 'active'` | Escalation sweep |
| `approval_rules_match_idx` | `(school_id, module, request_type, priority) where is_active` | Rule matching |
| `approval_events_idx` | `(request_id, created_at)` | Timeline |
| `leave_types_code_uq` | `unique (school_id, code)` | |
| `holidays_date_idx` | `(school_id, calendar_id, date)` | Working-day computation |

---

## 10. Constraints

- `approval_rule_steps.step_no` contiguous from 1, enforced by trigger — a gap silently skips a step.
- `mode='quorum'` requires `quorum between 1 and` the resolved approver count, checked at resolution.
- Exactly one strategy field populated per step, per `strategy`.
- `approval_requests`: only one `pending` request per `(module, entity_type, entity_id)`.
- A step may not be `approved` while an earlier non-optional step is not.
- An approver may not appear twice in the same step.
- **The requester may never be an approver of their own request** — enforced at resolution; if
  resolution produces them, the alternate is used and the substitution is recorded.
- `leave_types.max_consecutive_days >= min_days`; `carry_forward_max <= annual_entitlement`.
- `holidays`: unique `(calendar_id, date)`.
- `approval_events` is append-only.

---

## 11. API Design

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/api/v1/approvals/requests` | Raise `{module, request_type, entity, payload}` — resolves and freezes the chain |
| `GET` | `/api/v1/approvals/inbox` | `?module=&overdue=&delegated=` |
| `GET` | `/api/v1/approvals/requests/{id}` | Detail with the full chain |
| `POST` | `/api/v1/approvals/requests/{id}/decide` | `{decision, note}` |
| `POST` | `/api/v1/approvals/requests/{id}/request-info` | Sends back to the requester |
| `POST` | `/api/v1/approvals/requests/{id}/cancel` | Requester only |
| `POST` | `/api/v1/approvals/requests/bulk-decide` | `{ids[], decision, note}` |
| `POST` | `/api/v1/approvals/simulate` | `{module, request_type, requester, params}` → chain |
| `GET/POST/PATCH` | `/api/v1/approvals/rules` | Matrix CRUD |
| `GET/POST` | `/api/v1/leave-types` · `/holiday-calendars` | Configuration |
| `GET` | `/api/v1/working-days?from=&to=&unit=` | Shared by leave, attendance and payroll |

---

## 12. Server Actions

```
features/approvals/actions.ts
  submitApprovalRequest(input)   → { requestId, chain }
  decide(input) · requestInfo · cancelRequest · bulkDecide
  simulateChain(input)           → ResolvedChain
  saveApprovalRule · deleteApprovalRule · reorderRules
  saveWorkingHours
features/hr/leave-config/actions.ts
  createLeaveType · updateLeaveType · deactivateLeaveType
  createHolidayCalendar · addHoliday · mapCalendarToUnits
```

`submitApprovalRequest` is the contract every consuming module calls. It matches a rule, resolves
every step's approvers **now**, writes the frozen chain, activates step 1, notifies, and returns —
one transaction. Modules never write to `approval_steps` themselves.

---

## 13. Validation Rules

| Input | Rule |
|---|---|
| rule `condition` | validated against a per-module JSON schema; unknown keys rejected |
| rule priority | unique within `(module, request_type)`; reordering is a single transaction |
| step strategy | exactly one reference populated; `role` requires a scope |
| `sla_hours` | 1–720 |
| decision | the actor must be an undecided approver on the **active** step |
| bulk decide | every id must be actionable by the actor; the whole batch fails otherwise |
| leave type | `notice_days` 0–90; `annual_entitlement` 0–365 |
| holiday | date within the academic session; no duplicate per calendar |
| working hours | `day_end > day_start`; at least one working day |

---

## 14. Permission Matrix

| Resource | Owner | Admin | HR Manager | Principal | HOD | Employee |
|---|---|---|---|---|---|---|
| `approvals.inbox` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ own requests |
| `approvals.decide` | ✓ | ▲ | ✓ | ✓ | ✓ | — |
| `approvals.bulk_decide` | ✓ | ▲ | ✓ | ✓ | ▲ | — |
| `approvals.delegate` | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| `approvals.rules` | ✓ | ✓ | ✓ | ▲ view | ▲ view | — |
| `approvals.override` (force decide) | ✓ | ▲ | ▲ | — | — | — |
| `settings.leave_types` | ✓ | ✓ | ✓ | ▲ view | ▲ view | ▲ view |
| `settings.holidays` | ✓ | ✓ | ✓ | ▲ campus | — | ▲ view |

`approvals.override` exists because every approval system eventually needs one — a chain resolved
to a person who has left, on a request that must clear today. It is deliberately narrow, always
reason-bearing, and rendered differently in the timeline so an override never looks like a normal
approval.

---

## 15. Notifications

| Event | Recipients | Channel |
|---|---|---|
| `approval.submitted` | step-1 approvers | in-app, email, push |
| `approval.step_activated` | that step's approvers | in-app, email, push |
| `approval.reminder` | pending approvers | in-app, email at 50% and 80% of SLA |
| `approval.overdue` | approver, their manager | in-app, email |
| `approval.escalated` | new approver, original approver, requester | in-app, email |
| `approval.approved` / `.rejected` | requester, all prior approvers | in-app, email, push |
| `approval.info_requested` | requester | in-app, email |
| `approval.cancelled` | pending approvers | in-app |
| `approval.auto_approved` / `.auto_rejected` | requester, approvers, HR | in-app, email — **always**, an automatic decision must never be silent |
| `approval.delegated` | delegate, delegator | in-app, email |
| `approval.unresolved_step` | HR, admins | in-app, email — a chain that could not resolve |

---

## 16. Automation Rules

| Rule | Trigger | Action |
|---|---|---|
| Chain resolution | on submit | Match rule → resolve every step → freeze → activate step 1 |
| Step advance | on step completion | Activate the next non-optional step, or complete the request |
| Reminder | hourly | 50% and 80% of SLA elapsed (working hours) → remind |
| Escalation | hourly | SLA exceeded → apply `on_timeout` |
| Working-hours arithmetic | always | SLA counts working hours only, per the unit's calendar |
| Delegation application | on activation | If the resolved approver has an active delegation, add the delegate; the original remains able to act |
| Vacancy fallback | on resolution | No manager/head → alternate → escalate → raise `unresolved_step` |
| Requester-is-approver | on resolution | Substitute the alternate; record the substitution |
| Reorganisation | on M5 restructure | Pending chains are **not** rerouted; new requests use the new structure |
| Employee relieved | on M1 status | Their pending approvals reassign to their delegate or escalate |
| Expiry | daily | Requests past a final deadline → `expired`; requester notified |
| Auto-approve | on submit | If `auto_approve_condition` matches, approve immediately with a recorded reason |

---

## 17. Reports

Approval throughput by module, type and approver · Pending approvals by age · SLA compliance
(within, breached, escalated) · Escalation frequency by approver — the report that identifies a
bottleneck person · Auto-approved and auto-rejected requests · Override log · Delegation usage ·
Unresolved-chain incidents · Leave type configuration · Holiday calendar per unit · Working-day
counts by unit and month · Approval matrix export (the document an auditor asks for).

---

## 18. Dashboard Widgets

`my_pending_approvals` (KPI + list, top of every approver's dashboard) · `overdue_approvals` (KPI,
red) · `approvals_decided_7d` (sparkline) · `avg_decision_time` (KPI by module) ·
`escalations_30d` (bar by approver) · `unresolved_chains` (alert card) ·
`active_delegations` (list) · `upcoming_holidays` (list) · `auto_decisions_7d` (KPI).

---

## 19. Audit Logs

`iam.approval_events` is the module's own append-only history: `submitted`, `resolved`,
`step_activated`, `notified`, `reminded`, `approved`, `rejected`, `abstained`, `escalated`,
`delegated`, `info_requested`, `cancelled`, `auto_approved`, `auto_rejected`, `overridden`,
`unresolved`.

`audit_logs` additionally records configuration changes — rules, steps, leave types, holidays,
working hours — because changing *who approves* is a privilege change in everything but name.

---

## 20. Activity Timeline

Per request, one legible chain:

```
09:14  Ravi Kulkarni submitted casual leave, 12–14 Aug (3 days)
09:14  Rule matched: "3–5 days" · 2 steps resolved
09:14  Step 1 → Asha Menon (reporting manager) · due 10 Aug 09:14
11:02  Asha Menon approved — "Cover arranged with Neha"
11:02  Step 2 → Sunita Rao (head of department) · due 11 Aug 11:02
14:30  Reminder sent to Sunita Rao (80% of SLA)
09:00  Escalated to Principal (no action in 48 working hours)
10:15  Principal approved — "Approved, please brief the substitute"
```

Each entry names the resolution strategy, so "why did this go to her?" is answerable from the
timeline alone.

---

## 21. Edge Cases

1. **No rule matches** — request refused at submission with "no approval rule configured for this"; HR notified. Silently auto-approving would be worse.
2. **Chain resolves to nobody** — request held as `unresolved`, HR alerted, and a manual assignment offered. It never auto-approves.
3. **Requester is their own approver** — alternate substituted, substitution recorded.
4. **Approver leaves mid-request** — pending steps reassign to delegate, else escalate.
5. **Reorganisation mid-request** — chain frozen at submission (FR-3); the new structure applies only to new requests.
6. **Delegation created after activation** — delegate is added to the live step; the original may still act.
7. **Both delegate and delegator act simultaneously** — first decision wins, second is told by whom and when.
8. **Quorum unreachable** (3 required, 2 resolved) — flagged at resolution, not at decision time.
9. **Parallel step with one rejection** — configurable: `any` rejection ends the request, or all must reject. Default: one rejection ends it.
10. **Rule edited while requests are pending** — pending chains unaffected; the rule version is recorded on the request.
11. **SLA spanning a holiday** — working-hours arithmetic skips holidays and weekly-offs per the unit's calendar.
12. **Two campuses in different timezones** — SLA computed in the *requester's unit's* timezone (M5 §21.10).
13. **Bulk approve including one the actor cannot act on** — whole batch refused, offending item named.
14. **Duplicate submission** — the partial unique index makes a second pending request for the same entity impossible.
15. **Requester cancels while step 2 is active** — allowed until a final decision; all pending approvers notified.
16. **Auto-approve condition matching everything** — the rule editor warns when a condition matches an unbounded set.
17. **Leave type deactivated with pending approvals** — pending requests complete; no new ones accepted.
18. **Holiday added retroactively** — working-day counts are recomputed for *future* SLAs only; decided requests are not re-litigated.
19. **Escalation loop** (A escalates to B who escalates to A) — resolution walks with a visited set and stops, raising `unresolved`.
20. **Approval for an entity the approver cannot see** (M4 scope) — the inbox card shows the request payload the module supplied, not the underlying record; opening the record still enforces scope. An approver may decide on a summary they are permitted to see.

---

## 22. Error Handling

| Condition | HTTP | Message |
|---|---|---|
| No matching rule | 422 | "No approval rule is configured for 3-day casual leave. Contact HR." |
| Duplicate pending request | 409 | "An approval for this is already in progress." |
| Not an approver | 403 | "You are not an approver for this request." |
| Wrong step | 409 | "This is waiting on step 1; you are an approver for step 2." |
| Already decided | 409 | "Asha Menon approved this at 11:02." |
| Missing reason on reject | 422 | "Give a reason for rejection." |
| Unresolved chain | 422 | Names the step and why (e.g. "no reporting manager set for Suresh Patil") |
| Bulk partial failure | 422 | Nothing applied; every failing item listed |
| Override without permission | 403 | Names the required grant |

---

## 23. Acceptance Criteria

- [ ] The engine is **module-agnostic**: a second consumer (document verification) routes through it with zero engine changes — proven by implementing both.
- [ ] The chain is resolved and frozen at submission; a reorganisation mid-request does not reroute it.
- [ ] First-matching-rule wins, deterministically, verified across an overlapping rule set.
- [ ] A requester is never an approver of their own request, through any resolution path.
- [ ] SLA arithmetic counts working hours only, honouring the unit's calendar, holidays and timezone.
- [ ] Escalation fires exactly once per step and cannot loop.
- [ ] An unresolvable chain never auto-approves; it holds and alerts.
- [ ] Auto-approve and auto-reject always notify.
- [ ] Delegation adds the delegate without removing the delegator; the first decision wins under concurrency (20 parallel decisions produce one).
- [ ] Only one pending request per entity, enforced by the database.
- [ ] `approval_events` is append-only and reconstructs the full decision history.
- [ ] Inbox p95 < 300 ms at 500 pending approvals.
- [ ] Simulation matches actual resolution for 200 generated cases.
- [ ] Leave types, holidays and working days are configuration; **no balance or accrual logic ships here** (the cut-line holds).

---

## 24. Future Enhancements

Conditional branching (approve → different path by outcome) · approval by email reply and by push
action without opening the app · out-of-office auto-delegation from a calendar · load balancing
across a pool of approvers · ML-suggested decisions from history · e-signature on approvals ·
multi-currency amount bands · approval templates shared across tenants in a trust · a visual
drag-and-drop chain builder · SLA credits and penalties.

---

## 25. Next.js Folder Structure

```
src/
├── app/(dashboard)/approvals/
│   ├── page.tsx  inbox.tsx  approval-card.tsx  decision-dialog.tsx
│   ├── [id]/page.tsx  request-detail.tsx  chain-timeline.tsx
│   ├── delegated/page.tsx
│   └── history/page.tsx
├── app/(dashboard)/settings/approvals/
│   ├── page.tsx  matrix-editor.tsx  rule-form.tsx  step-editor.tsx
│   ├── simulate/page.tsx  chain-preview.tsx
│   └── escalations/page.tsx
├── app/(dashboard)/settings/hr/
│   ├── leave-types/page.tsx  leave-type-form.tsx
│   └── holiday-calendars/page.tsx  calendar-editor.tsx
├── features/approvals/
│   ├── queries.ts  actions.ts  schema.ts  types.ts
│   ├── engine.ts        match rule → resolve steps → freeze
│   ├── resolvers/       reporting-manager, unit-head, role, person, dynamic
│   ├── sla.ts           working-hours arithmetic
│   ├── escalation.ts
│   └── components/
├── features/hr/leave-config/
└── supabase/functions/approval-sweeper/   reminders, escalation, expiry
```

---

## 26. Supabase RLS Policies

```sql
-- I see a request if I raised it, am an approver on it, or hold the oversight grant.
create policy approval_requests_select on iam.approval_requests
for select to authenticated
using (
  school_id = (select public.current_school_id())
  and (
    requester_profile_id = (select auth.uid())
    or exists (
      select 1 from iam.approval_step_approvers a
      join iam.approval_steps s on s.id = a.step_id
      where s.request_id = iam.approval_requests.id and a.profile_id = (select auth.uid())
    )
    or (select iam.can('approvals.oversight'))
  )
);

-- Decisions go through a definer function; no direct update policy exists.
revoke update on iam.approval_steps, iam.approval_step_approvers from authenticated;
```

`iam.decide_approval()` is `security definer`: it verifies the actor is an undecided approver on the
**active** step, applies the decision, evaluates the step's mode, advances or completes the request,
writes events and enqueues notifications — atomically. Splitting that across client-issued updates
is how approvals end up half-advanced.

---

## 27. Performance Optimizations

The inbox is one index scan on `(profile_id) where decision is null`, joined to a request row that
already carries a denormalised `payload` — the card renders without touching the underlying leave,
fee or purchase record · rule matching is bounded (rules per module are few) and cached per tenant ·
the frozen chain means resolution runs once per request, never per view · SLA sweeps use a partial
index on `due_at where status='active'` · working-day computation is memoised per unit and month ·
`approval_events` partitioned yearly · bulk decisions run in one transaction with a single
notification batch rather than N round trips.

---

## 28. Mobile App API Requirements

Approvals are the strongest mobile use case in this phase: a principal approving leave from a
corridor is the realistic workflow.

`GET /api/v1/approvals/inbox?compact=true` returns cards ≤ 2 KB each with everything needed to
decide. `POST /approvals/requests/{id}/decide` accepts an idempotency key so a flaky network cannot
double-decide.

**Push actions** — approve and reject directly from the notification, with the rejection path
requiring the app to open (a reason is mandatory and must not be typed into a notification field by
accident). Actions carry a signed, short-lived token bound to the request and the approver.

Offline: the inbox caches, decisions queue with idempotency keys, and on reconnect a decision whose
request was already decided elsewhere reports "already decided by X at Y" rather than failing
opaquely. Badge counts update via silent push so the app icon is trustworthy.
