# D5 — Complete Screen List

**73 screens.** Counted, because "a few screens" is how an admission module gets estimated at six
weeks. Each row names its route, the primary job it does, its permission, and the delivery phase it
lands in (§12).

Legend — **New** = does not exist · **Ext** = extends something built · **Built** = exists today.

---

## 5.1 Dashboard and pipeline

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 1 | Admission dashboard | `/admission` | Watch the number | `admission.dashboard:view` | A-6 | New |
| 2 | Pipeline board | `/admission/pipeline` | Drag a record forward | `admission.pipeline:view` | A-1 | Ext |
| 3 | Pipeline list | `?view=list` | Bulk-operate on many | same | A-1 | Ext |
| 4 | Pipeline calendar | `?view=calendar` | See the week's commitments | same | A-3 | New |
| 5 | Stage quick-view drawer | overlay, deep-linked | Glance without navigating | same | A-1 | New |

## 5.2 Leads

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 6 | Lead list | `/admission/leads` | Work a call list | `admission.leads:view` | A-1 | New |
| 7 | My leads | `?view=mine` | A counsellor's day | same | A-1 | New |
| 8 | Unassigned leads | `?view=unassigned` | Distribute work | `admission.leads:edit` | A-1 | New |
| 9 | Lead detail | `/admission/leads/[id]` | One person's history | `admission.leads:view` | A-1 | New |
| 10 | Lead capture (quick) | modal | 30-second capture | `admission.leads:create` | A-1 | New |
| 11 | Lead import wizard | `/admission/leads/import` | Load a list from an event | `admission.leads:import` | A-6 | New |
| 12 | Import result / errors | `/admission/leads/import/[batchId]` | Fix what failed | same | A-6 | New |
| 13 | Duplicate resolution | modal | Merge or keep both | `admission.leads:merge` | A-1 | New |
| 14 | Sibling linkage | modal | Reuse the family | `admission.leads:edit` | A-1 | New |

## 5.3 Applications

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 15 | Application list | `/admission/applications` | Find and filter | `admission.applications:view` | A-1 | Ext |
| 16 | My worklist | `?view=my-worklist` | What is on me | same | A-1 | New |
| 17 | Walk-in capture | `/admission/applications/new` | Under 4 minutes | `admission.applications:create` | A-1 | Built |
| 18 | Online applications | `?source=online` | Triage self-submitted | same | A-6 | New |
| 19 | Drafts | `?status=draft` | Chase unfinished starts | same | A-6 | New |
| 20 | **Application workspace** | `/admission/applications/[id]` | The module's centre of gravity | same | A-1 | Ext |
| 21 | · Overview tab | `/[id]/overview` | Everything at a glance | same | A-1 | Ext |
| 22 | · Form tab | `/[id]/form` | Read the submitted data | same | A-1 | New |
| 23 | · Documents tab | `/[id]/documents` | Chase and verify | `admission.documents:view` | A-3 | Ext |
| 24 | · Assessment tab | `/[id]/assessment` | Test and interview results | `admission.assessment:view` | A-3 | Ext |
| 25 | · Fees tab | `/[id]/fees` | Money on this record | `admission.fees:view` | A-4 | Ext |
| 26 | · Timeline tab | `/[id]/timeline` | What happened, in order | same | A-1 | Ext |
| 27 | · Audit tab | `/[id]/audit` | Field-level change history | `admission.audit:view` | A-1 | New |
| 28 | Application wizard (12 steps) | `/[id]/edit` | Capture the full form | `admission.applications:edit` | A-1 | New |
| 29 | Withdraw dialog | modal | Reason + seat release | `admission.applications:withdraw` | A-2 | New |
| 30 | Transfer owner | modal | Reassign a counsellor | `admission.applications:edit` | A-1 | New |
| 31 | Bulk stage move | drawer | Move 40 records | `admission.applications:edit` | A-1 | New |

## 5.4 Engagement

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 32 | Follow-ups due | `/admission/engagement/followups` | Today's calls | `admission.engagement:view` | A-3 | Ext |
| 33 | Log follow-up | modal | 15-second entry after a call | `admission.engagement:edit` | A-3 | Ext |
| 34 | Counselling list | `/admission/engagement/counselling` | Sessions and outcomes | same | A-3 | New |
| 35 | Counselling session | `/counselling/[id]` | Record the conversation | same | A-3 | New |
| 36 | Campus visit calendar | `/admission/engagement/visits` | Book and staff visits | same | A-3 | New |
| 37 | Visit booking | modal | Slot, host, party size | same | A-3 | New |
| 38 | Visit check-in | `/visits/[id]/checkin` | Front-desk arrival | same | A-3 | New |

## 5.5 Documents

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 39 | Verification queue | `/admission/documents/verification` | Clear a queue fast | `admission.documents:approve` | A-3 | New |
| 40 | **Document viewer** | `/documents/[applicationId]/[docId]` | Compare against the form and decide | `admission.documents:view` | A-3 | New |
| 41 | Rejected / awaiting re-upload | `?status=rejected` | Chase corrections | same | A-3 | New |
| 42 | Expiring documents | `?filter=expiring` | Pre-empt lapses | same | A-3 | New |
| 43 | Bulk verify | drawer | Approve a clean batch | `admission.documents:approve` | A-3 | New |
| 44 | Upload (staff, on behalf) | modal | Counter-submitted paper | `admission.documents:edit` | A-3 | New |

## 5.6 Assessment

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 45 | Test sittings | `/admission/assessment/tests` | Plan the exam day | `admission.assessment:view` | A-3 | New |
| 46 | Sitting detail / roster | `/tests/[id]` | Who is coming, where | same | A-3 | New |
| 47 | Hall ticket generation | `/tests/[id]/hall-tickets` | Issue in bulk | `admission.assessment:print` | A-3 | New |
| 48 | Marks entry | `/tests/[id]/marks` | Enter 200 scores without losing them | `admission.assessment:edit` | A-3 | New |
| 49 | Merit list | `/tests/[id]/merit` | Rank and cut off | same | A-3 | New |
| 50 | Interview calendar | `/admission/assessment/interviews` | Slot allocation | same | A-3 | New |
| 51 | Interview scheduling | modal | Panel, slot, notify | same | A-3 | New |
| 52 | Scoring sheet | `/interviews/[id]` | Panelist records scores | `admission.assessment:edit` | A-3 | New |
| 53 | Panel management | `/assessment/panels` | Who sits on what | `admission.settings:configure` | A-3 | New |

## 5.7 Seats and decisions

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 54 | **Seat matrix** | `/admission/seats` | Can I still sell? | `admission.seats:view` | A-2 | New |
| 55 | Quota configuration | `/admission/seats/quotas` | Partition capacity | `admission.seats:configure` | A-2 | New |
| 56 | Allocations | `/admission/seats/allocations` | Who holds what | `admission.seats:view` | A-2 | New |
| 57 | Waiting list | `/admission/seats/waiting-list` | Rank, promote, release | `admission.seats:edit` | A-2 | New |
| 58 | Manual promotion | modal | Jump the queue, with a reason | `admission.seats:allocate` | A-2 | New |
| 59 | Approval queue | `/admission/decisions/approvals` | Decide in bulk | `admission.decisions:approve` | A-4 | New |
| 60 | Approval detail | `/approvals/[id]` | Decide with context | same | A-4 | New |
| 61 | Offers | `/admission/decisions/offers` | Watch deadlines | `admission.decisions:view` | A-4 | New |
| 62 | Offer letter preview | `/offers/[id]/letter` | Check before sending | same | A-4 | New |
| 63 | Rejections | `/admission/decisions/rejections` | Review and revert | same | A-4 | New |

## 5.8 Fees and onboarding

| # | Screen | Route | Primary job | Permission | Phase | State |
|---:|---|---|---|---|---|---|
| 64 | Payments | `/admission/fees/payments` | Reconcile | `admission.fees:view` | A-4 | Ext |
| 65 | Record payment | modal | Counter collection | `admission.fees:edit` | A-4 | Built |
| 66 | Receipt | `/fees/receipts/[id]` | Print / re-print | `admission.fees:print` | A-4 | Built |
| 67 | Completion queue | `/admission/onboarding` | Finish half-done admissions | `admission.onboarding:view` | A-5 | New |
| 68 | Completion checklist | `/onboarding/[id]` | See and retry each step | `admission.onboarding:edit` | A-5 | New |
| 69 | Failed steps | `/onboarding/failed` | Nothing stuck silently | same | A-5 | New |
| 70 | Student preview | `/onboarding/[id]/preview` | Check before creating | same | A-5 | New |
| 71 | Admission letter | `/onboarding/[id]/letter` | Issue | `admission.onboarding:print` | A-5 | New |
| 72 | ID card | `/onboarding/[id]/id-card` | Render and print | same | A-5 | New |
| 73 | Section / house allocation | drawer | Balance the cohort | `admission.onboarding:edit` | A-5 | New |

## 5.9 Reports

Rendered by the IAM M16 engine — definitions, not pages. One route, many reports.

| # | Screen | Route | Phase |
|---:|---|---|---|
| 74 | Report catalogue | `/admission/reports` | A-6 |
| 75 | Report runner | `/admission/reports/[key]` | A-6 |

Definitions: enquiry register · application register · admission register · funnel · source
performance · counsellor performance · seat and quota fill · waiting-list movement · document
compliance · entrance test analysis · interview analysis · fee collection · rejection analysis ·
withdrawal analysis · daily/weekly/season summary · statutory RTE return · board strength return.

## 5.10 Settings

| # | Screen | Route | Primary job | Phase | State |
|---:|---|---|---|---|---|
| 76 | Pipelines | `/admission/settings/pipelines` | Choose or clone a process | A-1 | New |
| 77 | **Stage & transition editor** | `/settings/pipelines/[id]` | Design the process visually | A-1 | New |
| 78 | Pipeline version history | `/settings/pipelines/[id]/versions` | See and diff what changed | A-1 | New |
| 79 | Rules | `/admission/settings/rules` | Age, quota, documents, fees | A-4 | New |
| 80 | Rule tester | `/settings/rules/test` | Try a rule against a real record before publishing | A-4 | New |
| 81 | Document types | `/admission/settings/documents` | What is required, per class | A-3 | Built |
| 82 | Capacity & quotas | `/admission/settings/capacity` | Seats per class, per quota | A-2 | New |
| 83 | Entrance exam setup | `/admission/settings/exam` | Subjects, marks, cut-offs | A-3 | Built |
| 84 | Approval matrix | `/admission/settings/approvals` | Who signs what | A-4 | New |
| 85 | Numbering | `/admission/settings/numbering` | Prefixes and padding | A-1 | Built |
| 86 | Templates | `/admission/settings/templates` | Offer, admission letter, ID card | A-4 | Built |
| 87 | Notifications | `/admission/settings/notifications` | Channels and recipients | A-5 | New |
| 88 | Public form builder | `/admission/settings/public-form` | Fields, branding, embed code | A-6 | New |
| 89 | Custom fields | `/admission/settings/custom-fields` | School-specific data | A-1 | Built |
| 90 | Sources | `/admission/settings/sources` | Track where leads come from | A-1 | New |

## 5.11 Public and applicant portal

| # | Screen | Route | Phase | State |
|---:|---|---|---|---|
| 91 | Public enquiry form | `/apply/[schoolCode]` | A-6 | New |
| 92 | Enquiry confirmation | `/apply/[schoolCode]/thanks` | A-6 | New |
| 93 | Status tracker (OTP) | `/apply/[schoolCode]/status` | A-6 | New |
| 94 | Portal — my applications | `/portal` | A-6 | New |
| 95 | Portal — progress tracker | `/portal/[id]` | A-6 | New |
| 96 | Portal — resume the wizard | `/portal/[id]/form` | A-6 | New |
| 97 | Portal — documents | `/portal/[id]/documents` | A-6 | New |
| 98 | Portal — payments | `/portal/[id]/payments` | A-6 | New |
| 99 | Portal — offer and acceptance | `/portal/[id]/offer` | A-6 | New |
| 100 | Portal — notifications | `/portal/notifications` | A-6 | New |

---

## 5.12 Count and honesty check

| | Count |
|---|---:|
| Staff-facing screens | 90 |
| Public and portal screens | 10 |
| **Total** | **100** |
| Of which built today | 8 |
| Of which extend something built | 11 |
| Of which are new | 81 |

**Eight screens exist.** The brief's screen list names 23 things; a real implementation of the
26-step lifecycle it also asks for is 100. Both numbers should be on the table before anyone commits
to a date.

---

## 5.13 The five screens that decide whether this module is good

Everything else is table stakes. These five are where an admission ERP is won or lost, and each gets
a full layout in `06-ui-layouts.md`:

1. **Application workspace (#20)** — where staff spend 80% of their time. If moving a record forward
   takes more than one obvious click, nothing else matters.
2. **Seat matrix (#54)** — the screen the head of admissions opens first every morning. It must
   answer "can I still sell, and to whom" in under three seconds.
3. **Document viewer (#40)** — a queue screen. Verifying 200 documents at 40 seconds each is a
   different product from verifying them at 8 seconds each.
4. **Marks entry (#48)** — 200 rows of numeric input where losing an hour of work is unrecoverable.
   Per-row autosave, keyboard-only operation, no modal.
5. **Stage & transition editor (#77)** — the screen that makes ADR-A1 real. If configuring a
   pipeline is harder than asking support to change the code, the whole design collapses.
