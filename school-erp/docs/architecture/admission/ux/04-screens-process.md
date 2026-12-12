# 04 — Screen Specifications: Process

Seven screens covering verification, engagement, assessment, capacity, decision, money and the
pre-commit preview. Same 15-point template.

---

# S6 · Document Verification

### 1. Purpose
Decide whether a document is acceptable, in seconds, on the tenth one in a row.

### 2. User journey
Verifier opens the queue at 10:00 with 34 documents pending → works down it with the keyboard →
rejects three with reasons that go to parents verbatim → queue empty by 10:40. Without this screen
the same work is 34 record openings and 34 tab switches.

### 3. Navigation
`/admission/documents/verification` — a queue, not a list. Opening one document is
`/documents/[applicationId]/[docId]`, and `J`/`K` move within the queue **without leaving the
viewer**. `Esc` returns to the queue at the same scroll position.

### 4. Layout
Full wireframe in `06-ui-layouts.md` §6.5. Viewer left (60%), decision panel right (40%), document
strip along the bottom showing this applicant's other documents, keyboard hints in the footer.

### 5. Components
`DocumentViewer` (PDF.js + image) · `ViewerToolbar` (zoom, rotate, fit, fullscreen, download) ·
`FieldComparison` · `DecisionPanel` · `ReasonPicker` · `DocumentStrip` · `QueueNav` ·
`BulkVerifyDrawer` · `VerificationTimeline`.

### 6. User actions
| Action | Keys | Clicks | Notes |
|---|---|---:|---|
| Verify | `V` | 1 | Advances to the next document automatically |
| Reject | `R` | 2 | Reason required; picklist + free text |
| Request re-upload | `U` | 2 | A rejection variant that keeps the document open |
| Next / previous | `J` / `K` | 1 | Within the queue |
| Zoom / rotate / fit | `+ − [ ] F` | 1 | Persisted per document type — a certificate always scanned sideways stays rotated |
| Fullscreen | `⇧F` | 1 | |
| Compare to form | auto | 0 | The panel is always there |
| Open the application | `O` | 1 | New tab, queue preserved |
| Bulk verify | — | 3 | From the queue: select many, verify all with one confirmation listing them |
| Bulk reject | — | 4 | Same reason applied to all; each notification still names its own document |
| Waive | `W` | 3 | Requires approval; reason mandatory |

### 7. Validation
Rejection requires a reason code; free text required when the code is `Other`. Bulk reject requires a
reason that is valid for every selected type. Verifying a document whose file failed the virus scan
is blocked with an explanation. Verifying a document on an application that has since been withdrawn
warns before proceeding.

### 8. Success states
The decision panel collapses, a 400 ms green confirmation sweeps the document strip entry, and the
next document loads. The queue count decrements in the header. Toast only for bulk actions — a toast
per document across 34 documents is noise.

### 9. Error states
| Failure | Treatment |
|---|---|
| File will not render | *"Preview unavailable."* + download link + **the decision panel still works** — a verifier with the original in hand can still act |
| Scan pending | Panel disabled with *"Virus scan in progress."* and auto-refresh |
| Scan infected | Document blocked, flagged, applicant asked to re-upload; never previewed |
| Already decided by someone else | *"R. Nair verified this 30 seconds ago."* — skip to next, no double decision |
| Save failed | Decision retained in the panel, retry offered, queue position kept |

### 10. Empty states
- **Queue empty:** *"Nothing to verify. 12 documents were verified today."* — good-news-empty with the day's count.
- **Filtered to nothing:** the filter chips with a clear-all.
- **This applicant has no documents:** *"No documents required for Grade I."*

### 11. Loading states
Viewer shows a page-shaped skeleton at the correct aspect ratio; the decision panel and comparison
render immediately from data already loaded. **The next document in the queue is prefetched** while
the current one is being reviewed — this is what makes the queue feel instant and is the single
highest-impact performance decision on the screen.

### 12. Mobile
Full-screen viewer with a bottom sheet for the decision. Pinch to zoom, double-tap to fit, swipe
left/right for next/previous. The comparison panel is a collapsible section above the actions.
Realistically a desk task, but a principal reviewing a rejection on a phone must be able to.

### 13. Tablet
Stacked: viewer 60% top, panel 40% bottom. Landscape keeps the desktop split. Apple Pencil / stylus
annotation is not in scope (§15).

### 14. Accessibility
The viewer is keyboard-complete: zoom, rotate, page and fullscreen all have keys. Each document has
a text alternative naming the type, applicant and status. The comparison panel is a definition list
with mismatches marked in text (`"Date of birth: mismatch"`), not by colour. Reason codes are real
sentences because they are sent to parents. Decisions are announced politely with the document name.
Focus after a decision moves to the next document's heading, not to the top of the page.

### 15. Future
OCR-assisted field extraction to pre-fill the comparison, side-by-side of the current and previous
version on re-upload, annotation and highlight for the rejection reason, and DigiLocker verification
where the document type supports it.

---

# S7 · Counselling

### 1. Purpose
Run and record the conversation that converts interest into an application.

### 2. User journey
Counsellor has a 15:00 session → opens it → sees the family's whole history on one screen → talks →
records the outcome and concerns → sets the next action. Total post-call time: under 60 seconds.

### 3. Navigation
`/admission/engagement/counselling` (list) and `/counselling/[id]` (session). Also reachable from the
application workspace and the calendar. Back returns to whichever list you came from.

### 4. Layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Counselling · Aarav Sharma · Grade I          15:00 · 30 min   [Complete]  │
├───────────────────────────────────────────┬──────────────────────────────────┤
│ SESSION NOTES                             │ FAMILY                           │
│ Outcome  ( ) Interested                   │ Rajesh Sharma  +91 98765 43210 ✆ │
│          ( ) Undecided                    │ Referral — S. Kapoor             │
│          ( ) Not interested               │ Sibling: Ananya, Grade IV ↗      │
│          ( ) No show                      │ ──────────────────────────────── │
│                                           │ HISTORY                          │
│ Concerns  ☑ Fee                           │ 12 Apr  Campus visit — attended  │
│           ☑ Distance                      │ 08 Apr  Call — interested        │
│           ☐ Curriculum                    │ 05 Apr  Enquiry — website        │
│           ☐ Timing                        │ ──────────────────────────────── │
│                                           │ WHAT THEY ASKED LAST TIME        │
│ Notes    [ rich text ..................]  │ "Is there a bus from Baner?"     │
│                                           │  — 08 Apr, unresolved  ⚠         │
│ Next action  [ Send fee structure    ▾ ]  │ ──────────────────────────────── │
│ Next date    [ 18 Apr              📅 ]   │ [Log call] [Book visit] [Email]  │
└───────────────────────────────────────────┴──────────────────────────────────┘
```

**"What they asked last time" is the feature.** A counsellor who opens with *"You asked about the
Baner bus — there is a 7:20 pickup"* converts at a rate a generic follow-up does not. It surfaces
unresolved questions from prior activities.

### 5. Components
`SessionHeader` · `OutcomeRadioGroup` · `ConcernChecklist` (tenant-configurable) · `RichTextEditor` ·
`NextActionPicker` · `DatePicker` · `FamilyPanel` · `ActivityTimeline` · `UnresolvedQuestions` ·
`QuickActionBar`.

### 6. User actions
Complete session (1 click after the outcome is chosen), record outcome, tick concerns, write notes,
set next action and date, log a call inline, book a campus visit, send an email/SMS from a template,
reschedule, mark no-show, convert to application (1 click — carries everything captured).

### 7. Validation
Outcome required to complete. `Not interested` requires a reason. A next date is required unless the
outcome is `Not interested`. Next date must be in the future and within the admission window — a
follow-up scheduled after the session closes warns.

### 8. Success states
*"Session recorded. Next follow-up 18 Apr."* The record's stage advances if the pipeline says so, and
the timeline updates optimistically.

### 9. Error states
Save failure retains everything and retries. A session opened after the applicant withdrew shows a
banner and read-only fields. Double-booking the counsellor warns at scheduling, not at completion.

### 10. Empty states
No sessions today: *"No counselling sessions scheduled. [Book one]"*. No history on a new lead:
*"First contact — nothing recorded yet."* No configured concerns: the checklist is hidden entirely
rather than shown empty.

### 11. Loading states
Header and family panel from cache (instant); history and unresolved questions stream. The notes
editor is interactive immediately — a counsellor must be able to start typing while the panel loads,
because the parent is already talking.

### 12. Mobile
Single column: outcome → concerns → notes → next action. Family and history collapse into a top
accordion. A floating call button. Notes support voice dictation via the native keyboard. Designed for
a counsellor recording immediately after a call in a corridor.

### 13. Tablet
Two columns as desktop, narrower right panel. Landscape preferred.

### 14. Accessibility
Outcome is a real `radiogroup` with arrow-key navigation. The rich text editor exposes formatting via
keyboard and has a plain-text fallback. Unresolved questions are a list with `aria-label` conveying
age and status. Timestamps use `<time>`.

### 15. Future
Call recording with transcript attached, sentiment on notes, suggested next action from outcome
patterns, and a shared family view when siblings are applying together.

---

# S8 · Interview

### 1. Purpose
Schedule interviews without clashes, and let a panel score them on a device in the room.

### 2. User journey
Coordinator opens the calendar → drags six applicants into Thursday's slots → panels notified. On
Thursday a panelist opens their list on a tablet → scores each child → submits. The composite is
computed and the record advances.

### 3. Navigation
`/admission/assessment/interviews` with three view modes in the URL (`?view=calendar|kanban|list`).
Scoring is `/interviews/[id]`. A panelist's default is `?panel=me&date=today`.

### 4. Layout — three views, one dataset

**Calendar** (default): week grid, panels as columns, slots as blocks, unscheduled applicants in a
left tray. Drag from tray to slot.

**Kanban**: columns `To schedule · Scheduled · Completed · No show`, cards draggable between them.

**List**: table with date, time, applicant, class, panel, status, score, recommendation.

**Scoring sheet:**
```
┌──────────────────────────────────────────────────────────────────────────┐
│ ← Aarav Sharma · Grade I · 11:20        Panel: Nair, Kapoor, Iyer        │
├────────────────────────────────┬─────────────────────────────────────────┤
│ CRITERIA            YOUR SCORE │ APPLICANT                               │
│ Communication   ○○○●○   4 / 5  │ DOB 12 Mar 2020 · 6y 4m                 │
│ Confidence      ○○●○○   3 / 5  │ Previous: Little Scholars, CBSE          │
│ Curiosity       ○○○○●   5 / 5  │ Entrance test: 84% · rank 12 of 96      │
│ School readiness○○○●○   4 / 5  │ Sibling: Ananya, Grade IV               │
│ ────────────────────────────── │ ─────────────────────────────────────── │
│ Your total          4.0 / 5    │ PANEL PROGRESS                          │
│                                │ ✓ R. Nair    4.2   recommend            │
│ Recommendation                 │ ● You        4.0   —                    │
│ (•) Recommend ( ) Hold ( ) Rej │ ○ M. Iyer    pending                    │
│                                │                                         │
│ Remarks [ ........................ ]                                     │
│                          [Save draft]  [Submit my score]                 │
└──────────────────────────────────────────────────────────────────────────┘
```

**Panel progress shows others' scores only after you submit yours.** Anchoring is real: a panelist who
sees a colleague's 4.2 before scoring gravitates toward it, and the second opinion stops being
independent. Before submission the column shows only who has and has not scored.

### 5. Components
`InterviewCalendar` · `KanbanBoard` · `DataTable` · `SlotPicker` · `PanelSelector` · `ScoringSheet` ·
`CriteriaRating` · `RecommendationRadio` · `PanelProgress` · `ConflictWarning`.

### 6. User actions
Schedule (drag, or 3 clicks), reschedule (drag), cancel with reason, mark no-show, bulk-schedule a
class into a day's slots, notify panel and applicant, score, submit, view merit context, request a
second round.

### 7. Validation
Slot capacity respected; double-booking a panelist warns with the clash named. Scheduling outside the
admission window warns. Submitting a score requires every criterion and a recommendation. A panelist
cannot score an interview they are not on. `Reject` requires remarks. Composite is computed only when
the panel's minimum number of scorers have submitted.

### 8. Success states
Scheduling: the card animates into the slot; toast with `Undo`. Scoring: *"Score submitted. 2 of 3
panelists done."* Panel complete: the composite appears and the record advances if the pipeline
auto-advances.

### 9. Error states
Slot taken while dragging → snaps back with *"That slot was just filled."* Score save failure keeps
the sheet and retries; drafts are local so nothing is lost. Interview opened after withdrawal shows a
banner and read-only fields.

### 10. Empty states
No panels configured → the calendar is replaced by *"Set up an interview panel to start scheduling."*
with a link. No interviews today for a panelist → *"Nothing scheduled for you today."* Unscheduled
tray empty → *"Everyone is scheduled."*

### 11. Loading states
Calendar grid renders with skeleton blocks in slot positions. The scoring sheet renders criteria
immediately (config) and streams the applicant context. Drafts restore from local storage before the
network resolves.

### 12. Mobile
Calendar → agenda list (today, tomorrow, this week). Scoring is the primary mobile surface: one
criterion per row, large tap targets for the rating, sticky submit. Offline-capable — school Wi-Fi in
an interview room is unreliable, and a panel losing an afternoon of scores is unrecoverable.

### 13. Tablet
**The primary scoring device.** Landscape: criteria left, applicant context right, both fully visible.
Ratings sized for touch. Swipe between candidates in the panel's list.

### 14. Accessibility
Calendar is a grid with `aria-rowindex`/`aria-colindex` and full keyboard scheduling (select
applicant, arrow to slot, `↵`) — drag is never the only way. Ratings are radio groups with number
labels, not stars alone. Panel progress is a list with status in text. Score submission announces the
new panel count.

### 15. Future
Auto-scheduling against panel availability and applicant preference, video interviews with in-app
recording, calibration reports showing panelist severity drift, and a structured question bank.

---

# S9 · Seat Matrix

### 1. Purpose
Answer "can I still sell, and to whom" in under three seconds.

### 2. User journey
Head of admissions opens it every morning. Sees UKG has 25 free but the RTE quota is 6 short with 41
days left. Clicks the RTE cell → the waiting list for that bucket → promotes three.

### 3. Navigation
`/admission/seats` · `⌘3`. Cells link to filtered application lists. Sub-routes: `/quotas`,
`/allocations`, `/waiting-list`.

### 4. Layout
Full wireframe in `06-ui-layouts.md` §6.4. Class rows × quota columns, with `Cap · Adm · Held · Free`
as the leading numeric block and a projection callout beneath.

**On the brief's "interactive seat map":** a literal seat-plan grid of 60 numbered squares per class
is rejected. Indian school admission does not allocate a *specific* seat — it allocates one of N
places in a class under a quota. Drawing 60 squares implies a seat number that carries meaning it
does not have, and at 12 classes it is 720 squares nobody can scan. The **class × quota matrix with
fill bars** is the honest representation of the same data, and it answers the question faster.
Where a school genuinely does allocate physical seats (an exam hall), that is the sitting roster
screen, which does render a seat plan.

### 5. Components
`SeatMatrixGrid` · `QuotaBar` · `FillProjection` · `WaitingListDrawer` · `CapacityEditor` ·
`QuotaEditor` · `FilterBar` · `HeatMapToggle`.

### 6. User actions
| Action | Clicks | Notes |
|---|---:|---|
| Drill into any cell | 1 | The filtered application list behind it |
| Open the waiting list for a bucket | 1 | Drawer, ranked |
| Promote from the waiting list | 2 | Rank 1 is one click; out-of-order requires a reason |
| Adjust capacity | 3 | Warns if below current allocations; never evicts (EC-5) |
| Adjust a quota | 3 | Blocked if the sum would exceed capacity |
| Release an expired hold | 2 | Also automatic (A-13) |
| Toggle heat map | 1 | Fill percentage as colour, numbers retained |
| Filter by class type / gender / category | 2 | |
| Export | 2 | Board-meeting-ready PDF with the filter line |

### 7. Validation
Σ quota ≤ capacity, enforced live in the editor with the remaining count shown as you type. Capacity
below current allocations warns and requires confirmation. Manual promotion out of rank order
requires a reason and routes for approval.

### 8. Success states
Promotion: *"Diya Patel promoted to a seat in LKG (RTE). Offer sent, expires 19 Apr."* The matrix
updates in place; the waiting list re-ranks visibly.

### 9. Error states
Concurrent allocation loss: *"That seat was just taken — the applicant has been placed at
waiting-list rank 1."* — never a raw constraint error (EC-1). Capacity edit conflict shows the
current value and asks again. Quota sum violation is prevented, not reported.

### 10. Empty states
No capacity configured: *"No seat capacity set for 2026-27. [Set capacity]"* with a bulk editor
prefilled from `classes.total_capacity`. No quotas: the matrix shows only the total columns and
offers to add quotas. Nothing waiting: *"No one is waiting for a seat."*

### 11. Loading states
Grid skeleton with correct row and column counts (from the class list, which is cached). Numbers fill
in as the aggregate resolves. The projection line appears last. Realtime updates arrive without a
reload — a seat released elsewhere animates the cell.

### 12. Mobile
One card per class: capacity summary at the top, quotas as stacked bars beneath, tap to expand.
Shortfall warnings float to the top of the list regardless of class order.

### 13. Tablet
Full table with horizontal scroll and a sticky class column.

### 14. Accessibility
Real table semantics with row and column headers, so a screen reader announces
*"UKG, RTE, 9 of 15 filled, 6 short"*. The heat map is a colour layer over numbers that are always
present. Fill bars carry `aria-valuenow`/`valuemax`. The projection callout is a live region updated
at most once per minute.

### 15. Future
Scenario modelling ("if I move 5 seats from General to RTE…"), historic fill curves overlaid to show
whether this season is ahead or behind, and cross-campus seat transfer once the org tree is in
production.

---

# S10 · Approval

### 1. Purpose
Decide, with enough context to defend the decision later.

### 2. User journey
Principal opens the queue with 8 pending → reviews each with full context → approves 6, rejects 1
with a reason, delegates 1 while travelling. Under five minutes.

### 3. Navigation
`/admission/decisions/approvals` (queue, the principal's landing page) and `/approvals/[id]`.
Also reachable from the notification centre and from any application's workspace.

### 4. Layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Approvals · 3 of 8              Aarav Sharma · Grade I · Management quota   │
├────────────────────────────────────────────┬─────────────────────────────────┤
│ WHY THIS NEEDS YOU                         │ APPROVAL ROUTE                   │
│ Management quota admission                 │ ✓ R. Nair    Admission head      │
│ Rule: "Management quota → head → principal │   14 Apr 11:02                   │
│ → trustee"                                 │   "Parent is a long-standing     │
│                                            │    donor. Recommend."            │
│ APPLICANT                                  │ ● You        Principal           │
│ Test 84% · rank 12/96 · Interview 4.2/5    │ ○ S. Desai   Trustee             │
│ Documents 8/8 verified                     │ ──────────────────────────────── │
│ Age 6y4m ✓  ·  Sibling: Ananya, Grade IV   │ SEAT                             │
│ Fee ₹85,000 · concession ₹12,750 (15%)     │ Grade I management: 4 of 8 used  │
│                                            │ Held until 21 Apr                │
│ ⚠ Concession above 10% threshold           │ ──────────────────────────────── │
│                                            │ [Delegate] [Ask a question]      │
│ Decision                                                                      │
│ [ Approve ]  [ Reject ]     Comment [ ................................. ]     │
│                                            ◂ Previous   Next ▸  (K / J)       │
└────────────────────────────────────────────┴─────────────────────────────────┘
```

**"Why this needs you" is first.** An approver's first question is always *why is this in front of
me* — and it is the question every approval UI answers last, usually not at all.

### 5. Components
`ApprovalHeader` · `WhyPanel` · `ApplicantSummary` · `ApprovalTimeline` · `DecisionBar` ·
`CommentBox` · `DelegateDialog` · `QueueNav` · `SignaturePad` (where configured).

### 6. User actions
Approve (1 click), reject (2 — reason required), comment, ask a question (returns it to the requester
without rejecting — the missing action in most approval systems), delegate with an expiry, escalate,
bulk approve from the queue with a confirmation listing every record, next/previous with `J`/`K`.

**Digital signature**, where the tenant enables it: a drawn or stored signature captured at the moment
of approval, stamped into the generated letter with the approver's name, role and timestamp. It is a
record of assent, not a cryptographic signature, and the UI says so — claiming otherwise would be
misleading.

### 7. Validation
Rejection requires a reason ≥ 10 characters. Self-approval is blocked (separation of duties) with the
rule named. Approving without a live seat hold warns. Bulk approval refuses records whose route
differs from the rest and lists them.

### 8. Success states
*"Approved. Offer issued to Aarav Sharma, expires 21 Apr."* Auto-advance to the next in the queue.
The timeline stamps immediately. Bulk: a per-record result list.

### 9. Error states
Already decided by a parallel approver → *"S. Desai approved this 2 minutes ago."* and skip. Seat
lapsed while queued → *"The seat hold expired. Approving will place this applicant on the waiting
list."* — the decision still available, the consequence stated. Delegation to someone lacking the
permission is refused with the reason.

### 10. Empty states
*"No approvals pending."* with the count decided today. Filtered to nothing: chips with clear-all.

### 11. Loading states
Header and "why" panel first (they are small and decisive), then applicant summary, then route. The
next record in the queue is prefetched.

### 12. Mobile
Single column: why → summary → route → sticky decision bar at the bottom. Swipe for next/previous.
This is a genuinely mobile screen — principals approve between meetings — so it gets full parity, not
a reduced version.

### 13. Tablet
Two columns as desktop. Signature capture is best here.

### 14. Accessibility
The route is an ordered list with each step's state in text. Decision buttons are never
icon-only. Reason field is required with `aria-required` and linked error text. Queue position is
announced on navigation (*"Approval 3 of 8"*). Signature capture has a typed-name alternative — a
drawn signature is not operable by keyboard, so an equivalent must exist.

### 15. Future
Batch approval with per-record exceptions surfaced first, an approval SLA dashboard, mobile push with
approve-from-notification for low-risk routes, and precedent lookup ("how have we decided similar
cases?").

---

# S11 · Payment

### 1. Purpose
Take money correctly and prove it was taken.

### 2. User journey
Parent arrives with a cheque → accounts opens the application's fee tab → records the payment →
receipt prints. Or: parent pays online from the portal and the record updates itself.

### 3. Navigation
`/admission/fees/payments` (reconciliation list) and the application workspace's Fees tab (single
record). Portal equivalent at `/portal/[id]/payments`.

### 4. Layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Fees · Aarav Sharma · APP-0142                              [Record payment] │
├──────────────────────────────────────────────────────────────────────────────┤
│ FEE SUMMARY                                  │ PAYMENT TIMELINE               │
│ Admission fee              ₹85,000           │ 14 Apr  ₹2,500  Application    │
│ Caution deposit            ₹10,000           │         RCP-0231 · cash    🖨  │
│ ────────────────────────────────────         │ 18 Apr  ₹25,000 Part payment   │
│ Sub-total                  ₹95,000           │         RCP-0288 · UPI     🖨  │
│ Concession (15% sibling)  −₹12,750           │         ⓘ approved by S.Desai  │
│   approved by S. Desai, 14 Apr               │                                │
│ Scholarship                     —            │ ────────────────────────────── │
│ Waiver                          —            │ OFFER                          │
│ ────────────────────────────────────         │ Expires 21 Apr · 3 days ⚠      │
│ Payable                    ₹82,250           │ Balance must clear by then     │
│ Paid                       ₹27,500           │                                │
│ ────────────────────────────────────         │ [Send reminder] [Extend ▾]    │
│ Balance                    ₹54,750  ⚠        │                                │
└──────────────────────────────────────────────────────────────────────────────┘
```

Every line that reduces the payable names **who approved it and when**. A concession without an
approver on the face of the document is the single most common audit finding in school fee handling.

### 5. Components
`FeeSummary` · `PaymentTimeline` · `RecordPaymentDialog` · `ReceiptPreview` · `ConcessionDialog` ·
`RefundDialog` · `GatewayStatus` · `ReconciliationTable` · `PrintButton`.

### 6. User actions
Record a payment (3 clicks: amount, mode, reference), print or re-print a receipt, apply a concession
(routes for approval), apply a scholarship or waiver, initiate a gateway payment (sends a link),
issue a refund (never edits the original — a new row), extend the offer deadline, send a reminder,
reconcile a bank statement line against a payment.

### 7. Validation
Amount > 0 and ≤ balance unless overpayment is permitted (then it warns and records a credit). Mode
requires a reference for cheque/DD/UPI/netbanking. Cheque records the bank and date and marks the
payment **provisional** until cleared — the seat is held, not confirmed. Concession above the
threshold routes for approval before it applies. Refund cannot exceed what was received.
**A payment is never editable after save**; corrections are a reversal plus a new entry.

### 8. Success states
*"₹25,000 recorded. Receipt RCP-0288."* with `Print` and `Email` offered immediately. Balance updates
in place; if the balance reaches zero the record advances and the next action changes to
*"Create student"*.

### 9. Error states
| Failure | Treatment |
|---|---|
| Gateway timeout | Payment shown `Pending — awaiting confirmation`, never `Failed`. Auto-reconciles on webhook |
| Duplicate webhook | Silently idempotent; the UI never shows two payments |
| Cheque bounced | Recorded as a reversal with reason; seat returns to `held`, owner notified |
| Amount exceeds balance | Warn with the overpayment amount and require confirmation |
| Offer expired mid-payment | Money accepted, record flagged `lapsed_but_paid` for a human decision (EC-4) — never refused silently |
| Receipt print failure | Receipt exists; re-print always available from the timeline |

### 10. Empty states
No fee configured for the class: *"No admission fee set for Grade I. [Configure]"*. No payments yet:
*"No payments recorded."* + `[Record payment]` + `[Send payment link]`.

### 11. Loading states
Summary renders from cached amounts; the timeline streams. Gateway status polls with a visible
`Checking…` rather than an indeterminate spinner. Receipt PDF generates with a progress state and a
download-centre fallback for slow renders.

### 12. Mobile
Summary as a card stack, timeline beneath. Recording a payment is a bottom sheet with a numeric
keypad for the amount. Receipt shares via the native share sheet rather than printing.

### 13. Tablet
Two columns as desktop. Suitable for a front-desk counter device.

### 14. Accessibility
Currency amounts carry `aria-label` with the value spelled out (`"eighty-two thousand two hundred and
fifty rupees"`) — screen readers mangle `₹82,250`. The summary is a definition list; the timeline an
ordered list. Warning states are text plus icon. Receipt preview has an accessible text version.

### 15. Future
Full gateway reconciliation against bank statements, instalment plans at admission, auto-refund on
withdrawal per the slab policy, UPI QR displayed at the counter, and multi-currency for
international applicants.

---

# S12 · Student Preview

### 1. Purpose
Show exactly what will be created, before it is created.

### 2. User journey
Registrar reaches the completion step → opens the preview → checks the name spelling, the admission
number, the class and the parent email → confirms → the saga runs.

### 3. Navigation
`/admission/onboarding/[id]/preview`, reached from the completion queue and from the application's
primary action. Exits to the completion checklist, which is where the saga's progress is watched.

### 4. Layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Student preview · Aarav Sharma            Nothing has been created yet  ⓘ  │
├───────────────────────────────────┬──────────────────────────────────────────┤
│  ┌───────────┐  Aarav Sharma      │ WILL BE CREATED                          │
│  │           │  Grade I · Section │  ✓ Student record                        │
│  │   photo   │  ADM-2026-0412     │  ✓ Parent login  rajesh@example.com      │
│  │           │  ▦ QR   ‖‖ Barcode │      an invitation is sent, not a password│
│  └───────────┘                    │  ✓ Roll number   assigned on section     │
│                                   │  ✓ Class         Grade I                 │
│  DOB    12 Mar 2020               │  ✓ Section       A  (28/40)              │
│  Father Rajesh Sharma             │  ✓ House         Aravalli (sibling)      │
│  Mother Priya Sharma              │  ─────────────────────────────────────   │
│  Phone  +91 98765 43210           │ CAPTURED, NOT YET FULFILLED              │
│  Email  rajesh@example.com        │  ⏸ Transport  Baner pickup               │
│  Address Baner, Pune 411045       │      Transport module not installed       │
│                                   │  ⏸ Library    membership                 │
│  ⚠ Middle name is blank on the    │      Library module not installed         │
│    application. Add it now?       │  ─────────────────────────────────────   │
│                                   │ ⏸ ID card · Welcome email                │
│  [Edit application]               │      file storage / email not configured  │
│                                   │                                          │
│                    [Cancel]   [Create student and complete admission]        │
└───────────────────────────────────┴──────────────────────────────────────────┘
```

**Three groups, honestly separated**: what will be created, what was captured but cannot yet be
fulfilled because a module does not exist, and what is blocked on infrastructure. A preview that
lists ten green ticks and silently omits the ID card produces a complaint three weeks later.

### 5. Components
`StudentCard` · `QRPreview` · `BarcodePreview` · `CreationChecklist` · `BlockedItemList` ·
`WarningList` · `ConfirmBar` · `PhotoCropper`.

### 6. User actions
Confirm and create (1 click, the primary), cancel, edit the application (returns to the wizard at the
flagged field), change section or house before creating, re-crop the photo, override the generated
admission number (permission-gated, reason recorded).

### 7. Validation
Blocking: admission number unique for the session; no existing student already linked; fee cleared or
waived; every mandatory document verified; class and section have room. Non-blocking warnings: blank
middle name, missing photo, parent email absent (the invitation cannot be sent), section at capacity.

### 8. Success states
The button becomes a progress state, then the completion checklist opens showing each saga step
resolving in order. The student record link appears the moment step 1 commits — the child exists,
even while the welcome email is still queued.

### 9. Error states
Saga step failure shows on the checklist with the error, the attempt count and a `Retry` — never a
generic failure. Admission number collision is caught before creation with the next free number
offered. If step 1 itself fails nothing is created and the preview returns intact.

### 10. Empty states
Not applicable — this screen only exists for a record that has reached completion. If opened for a
record that has not, it redirects to the workspace with an explanation.

### 11. Loading states
The card renders from application data (already loaded); QR and barcode render client-side instantly;
the "will be created" list resolves section capacity and house assignment asynchronously with inline
skeletons.

### 12. Mobile
Card first, then the three lists, then a sticky confirm bar. The confirm requires a deliberate
press-and-hold or a two-step confirm on mobile — an accidental tap creating a student record is not
cheaply undone.

### 13. Tablet
Two columns as desktop.

### 14. Accessibility
QR and barcode have text alternatives stating what they encode. The three lists are separate
`<section>`s with headings, so the blocked group is discoverable rather than visually inferred.
Warnings are announced politely on load. The confirm button names its consequence in its accessible
label (`"Create student record and complete admission for Aarav Sharma"`).

### 15. Future
Batch preview for bulk completion at season end, a printable admission pack (letter + ID card + fee
schedule) generated in one action, and a diff against the previous year's record when a sibling
already exists.
