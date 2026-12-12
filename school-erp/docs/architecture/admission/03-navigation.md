# D3 — Navigation

---

## 3.1 Where admission sits

Admission is a **top-level section**, not a page. Today it is a single `/admission` route with a
detail page; that becomes a section with eleven areas.

```
Dashboard
Admission          ← this module
Students
Academics
Attendance
Fees
Communication
Reports
Settings
```

The sidebar entry is visible when the user holds `view` on any node under `admission.*` — computed
from the IAM compiled permission set, so a counsellor who can only see enquiries gets an Admission
entry with one child, not a section full of locked rows.

---

## 3.2 Sidebar hierarchy

```
Admission                                        admission
├── Dashboard                                    admission.dashboard
├── Pipeline                          ⌘1         admission.pipeline
│     board · list · calendar views
├── Leads                                        admission.leads
│     ├── All leads
│     ├── My leads                    (default for counsellors)
│     ├── Unassigned
│     └── Import
├── Applications                      ⌘2         admission.applications
│     ├── All
│     ├── Walk-in
│     ├── Online
│     ├── Drafts                       (applicant-started, unsubmitted)
│     └── My worklist                  (default for most roles)
├── Engagement                                   admission.engagement
│     ├── Follow-ups due
│     ├── Counselling
│     └── Campus visits
├── Documents                                    admission.documents
│     ├── Verification queue
│     ├── Rejected / awaiting re-upload
│     └── Expiring
├── Assessment                                   admission.assessment
│     ├── Entrance tests
│     │     ├── Sittings
│     │     ├── Marks entry
│     │     └── Merit list
│     └── Interviews
│           ├── Calendar
│           ├── Panels
│           └── Scoring
├── Seats                             ⌘3         admission.seats
│     ├── Seat matrix
│     ├── Quotas
│     ├── Allocations
│     └── Waiting list
├── Decisions                                    admission.decisions
│     ├── Pending approval
│     ├── Offers
│     └── Rejections
├── Fees                                         admission.fees
│     ├── Application fees
│     ├── Admission fees
│     └── Payments
├── Onboarding                                   admission.onboarding
│     ├── Completion queue
│     ├── Failed steps           ⚠ badge
│     └── ID cards
├── Reports                                      admission.reports
└── Settings                                     admission.settings
      ├── Pipelines
      ├── Stages & transitions
      ├── Rules
      ├── Documents
      ├── Quotas & capacity
      ├── Entrance exam setup
      ├── Interview panels
      ├── Approval matrix
      ├── Numbering
      ├── Templates
      ├── Notifications
      └── Public form
```

**Counts as badges, not decoration.** Only four entries carry a number, and each is a worklist the
user is expected to empty: Follow-ups due, Verification queue, Pending approval, Failed steps. A
badge on every row trains people to ignore all of them.

---

## 3.3 Route map

| Route | Screen | Permission |
|---|---|---|
| `/admission` | Dashboard | `admission.dashboard:view` |
| `/admission/pipeline` | Pipeline board (default view) | `admission.pipeline:view` |
| `/admission/pipeline?view=list\|calendar` | Alternate renderings of the same data | same |
| `/admission/leads` | Lead list | `admission.leads:view` |
| `/admission/leads/[id]` | Lead detail | `admission.leads:view` |
| `/admission/leads/import` | Import wizard | `admission.leads:import` |
| `/admission/applications` | Application list | `admission.applications:view` |
| `/admission/applications/new` | Walk-in capture (quick form) | `admission.applications:create` |
| `/admission/applications/[id]` | Application workspace | `admission.applications:view` |
| `/admission/applications/[id]/[tab]` | Overview · Form · Documents · Assessment · Fees · Timeline · Audit | tab-specific |
| `/admission/applications/[id]/edit` | 12-step wizard | `admission.applications:edit` |
| `/admission/engagement/followups` | Follow-ups due | `admission.engagement:view` |
| `/admission/engagement/counselling` | Counselling sessions | `admission.engagement:view` |
| `/admission/engagement/visits` | Campus visits | `admission.engagement:view` |
| `/admission/documents/verification` | Verification queue | `admission.documents:approve` |
| `/admission/documents/[applicationId]/[docId]` | Document viewer | `admission.documents:view` |
| `/admission/assessment/tests` | Sittings | `admission.assessment:view` |
| `/admission/assessment/tests/[id]/marks` | Marks entry | `admission.assessment:edit` |
| `/admission/assessment/tests/[id]/merit` | Merit list | `admission.assessment:view` |
| `/admission/assessment/interviews` | Interview calendar | `admission.assessment:view` |
| `/admission/assessment/interviews/[id]` | Scoring sheet | `admission.assessment:edit` |
| `/admission/seats` | Seat matrix | `admission.seats:view` |
| `/admission/seats/quotas` | Quota configuration | `admission.seats:configure` |
| `/admission/seats/waiting-list` | Waiting list | `admission.seats:view` |
| `/admission/decisions/approvals` | Approval queue | `admission.decisions:approve` |
| `/admission/decisions/offers` | Offers | `admission.decisions:view` |
| `/admission/fees/payments` | Payments | `admission.fees:view` |
| `/admission/onboarding` | Completion queue | `admission.onboarding:view` |
| `/admission/onboarding/failed` | Failed saga steps | `admission.onboarding:edit` |
| `/admission/reports` | Report catalogue (IAM M16 engine) | `admission.reports:view` |
| `/admission/reports/[key]` | One report | per-report |
| `/admission/settings/*` | 12 settings screens | `admission.settings:configure` |

**Public, unauthenticated**

| Route | Screen |
|---|---|
| `/apply/[schoolCode]` | Public enquiry form |
| `/apply/[schoolCode]/status` | Track by application number + phone OTP |

**Applicant portal, authenticated as `user_type='applicant'`**

| Route | Screen |
|---|---|
| `/portal` | My applications |
| `/portal/[id]` | Progress tracker |
| `/portal/[id]/form` | Resume the wizard |
| `/portal/[id]/documents` | Upload / re-upload |
| `/portal/[id]/payments` | Pay |
| `/portal/[id]/offer` | View and accept an offer |

---

## 3.4 Breadcrumbs

Pattern: `Admission › {Area} › {Record} › {Tab}`. Every segment is a link except the last.

| Context | Breadcrumb |
|---|---|
| Pipeline board | `Admission › Pipeline` |
| Application workspace | `Admission › Applications › APP-0142 · Aarav Sharma › Documents` |
| From the verification queue | `Admission › Documents › Verification › APP-0142 · Birth certificate` |
| Marks entry | `Admission › Assessment › Entrance tests › 12 Apr, Grade 1 › Marks` |
| Settings | `Admission › Settings › Stages & transitions` |

**The record segment carries identity, not just an id.** `APP-0142 · Aarav Sharma` rather than a
uuid: an admission officer navigates by child, and a breadcrumb that reads `› 8f3a-…` is a
breadcrumb nobody uses.

**Breadcrumbs preserve the route in.** Arriving at an application from the verification queue keeps
`Documents › Verification` in the trail so "back" returns to the queue with its filters intact —
rather than dumping the verifier on the pipeline board, which is what makes queue work miserable.

---

## 3.5 Navigation rules

**NR-1 Permission-resolved, never greyed.** A user does not see a link they cannot open. No locked
rows advertising features they do not have.

**NR-2 Every filter is in the URL.** Stage, class, session, owner, source, date range, quota and
sort are query parameters. A counsellor pastes a link into a ticket and the recipient sees the same
list. Back and forward behave.

**NR-3 Tabs are routes.** `/applications/[id]/documents` is a URL, fetches only its own data, and is
shareable. A tab is never client-side state.

**NR-4 Drawer for glance, page for work.** Clicking a row on a board or queue opens a **quick-view
drawer** (stage, contact, next action, last three activities, primary action). It has a deep link and
a "open full record" affordance. Verifying twenty documents should not be twenty full page loads.

**NR-5 Session context is global and sticky.** The academic-session picker lives in the header, is
persisted per user, and appears in the URL when it differs from the default. Every screen in the
module respects it. A school running two open sessions must never be uncertain which one it is
looking at — the header names it, always.

**NR-6 The worklist is the default landing.** Roles with a queue (counsellor, verifier, panel,
accounts) land on their own worklist, not the dashboard. The dashboard is for people who watch;
everyone else has work.

**NR-7 Stage-driven next action.** Every record screen surfaces exactly one primary action, derived
from the record's stage and the user's permissions. Secondary transitions live behind an overflow.
The single most common admission-UI failure is presenting eleven equal buttons and letting the user
guess.

**NR-8 Blocked actions explain themselves.** A disabled primary action states the blocker and links
to it: *"Verify 2 remaining documents"* → the document tab, filtered.

**NR-9 Cross-module links are one-way and honest.** An admitted application links to the student
record. It never links to Transport or Library until those modules exist; instead the completion
checklist shows the requirement captured and the reason it is unfulfilled.

**NR-10 Command palette.** `⌘K` searches applications, leads and students by name, phone, enquiry
number, application number and admission number, and offers the stage actions available on the
matched record.

**NR-11 Mobile is a different navigation, not a narrower one.** Bottom tab bar: Worklist · Pipeline ·
Search · More. The sidebar tree does not shrink to a phone; it is replaced.

**NR-12 Unsaved-work guard.** The wizard, marks entry and scoring sheets intercept navigation with a
save/discard prompt. Marks entry additionally autosaves per row, because a panel losing an hour of
scores is unrecoverable.

---

## 3.6 Role landing pages

| Role | Lands on | Why |
|---|---|---|
| Admission head | `/admission` dashboard | Owns the number |
| Principal | `/admission/decisions/approvals` | Their queue is decisions |
| Counsellor | `/admission/applications?view=my-worklist` | Their day is a call list |
| Front desk | `/admission/applications/new` | Their day is walk-ins |
| Verifier | `/admission/documents/verification` | Their day is a queue |
| Exam coordinator | `/admission/assessment/tests` | Their day is sittings |
| Interview panel | `/admission/assessment/interviews?panel=me` | Today's slots only |
| Accounts | `/admission/fees/payments?status=pending` | Unpaid offers |
| Registrar | `/admission/onboarding` | The completion queue |
| Applicant | `/portal` | Their applications |

Configurable per role via IAM M3 `roles.landing_page`, which already exists in the role model.
