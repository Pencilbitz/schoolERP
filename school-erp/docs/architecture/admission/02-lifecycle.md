# D2 — Admission Lifecycle

> Everything in this document is the **default pipeline template**, seeded on tenant creation. It is
> data (ADR-A1). A school may rename, reorder, remove or add stages, and may declare transitions the
> template does not have. What a school may *not* change is the set of eight categories, because the
> funnel, the seat engine and every report key off those.

---

## 2.1 The stage model

```
pipeline               (id, code, name, board, applies_to_classes[], is_default, active_version)
pipeline_version       (id, pipeline_id, version, published_at, published_by, is_locked)
pipeline_stage         (id, version_id, key, label, category, colour, icon, order,
                        owner_role_id, sla_hours, is_start, is_terminal, entry_rules[],
                        exit_rules[], required_documents[], auto_advance, allow_skip)
pipeline_transition    (id, version_id, from_stage, to_stage, label, kind,
                        guard_rules[], effects[], permission, requires_reason,
                        requires_approval_of, is_default_next)
```

An application pins `pipeline_version_id` on creation and never migrates. Editing a published
version creates version N+1; in-flight applications keep running the rules they entered under. This
is the single property that makes a configurable workflow safe (ADR-A1).

**`kind`** classifies a transition for the UI and for reporting:

| kind | Meaning | Example |
|---|---|---|
| `advance` | Forward along the happy path | Counselling → Campus visit |
| `branch` | Forward, but off the default path | Approval → Waiting list |
| `return` | Backward, to redo work | Verification → Document collection |
| `terminate` | To a terminal stage | Any → Withdrawn |
| `revert` | Undo of a terminal or decision state; always audited, always reasoned | Rejected → Verification |

The current implementation has only `advance`, enforced by `guard_enquiry_transitions()`. Adding
`return` is not a weakening of that guard — it is the recognition that the guard was modelling
"transitions must be declared", and then declaring only four.

---

## 2.2 The 26 default stages

Colour is stated as a semantic token, not a hex value; the palette resolves per theme
(`06-ui-layouts.md` §6.2). `SLA` is hours-in-stage before the record is flagged amber, then red at
2×. `Owner` is the role the work routes to by default.

### Category `lead` — someone might apply

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 1 | `visitor` | Website visitor | `slate` | — | — | Anonymous. Created only when tracking is on; carries UTM, page, session. **No PII.** Never shown in the counsellor worklist |
| 2 | `lead` | Lead created | `slate` | 24 | Counsellor | First identifiable contact: a name and one reachable channel. Deduplicated on phone/email (§2.7) |

### Category `enquiry` — intent captured

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 3 | `enquiry_walkin` | Walk-in enquiry | `sky` | 48 | Counsellor | Created at the desk. Class of interest required |
| 4 | `enquiry_online` | Online enquiry | `sky` | 24 | Counsellor | Self-submitted. Shorter SLA on purpose: an online enquirer is comparing schools *now* |

> Steps 3 and 4 are the same stage category reached by different **sources**. They are separate
> stages in the template because schools track them separately and staff them differently; a school
> that does not care merges them into one and loses nothing, because `source` is still on the record.

### Category `engagement` — convert interest into an application

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 5 | `follow_up` | Follow up | `amber` | 72 | Counsellor | A stage *and* a recurring activity. The record sits here while calls happen; each call is a `follow_up` activity row with a next-date |
| 6 | `counselling` | Counselling | `amber` | 120 | Counsellor | A scheduled conversation with an outcome (`interested · undecided · not_interested`) and notes |
| 7 | `campus_visit` | Campus visit | `amber` | 168 | Front desk | Scheduled, with a host, a slot, attendance recorded, and a no-show path |

### Category `assessment` — gather evidence

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 8 | `document_collection` | Document collection | `violet` | 120 | Clerk | Blocks on the class's required-document set. Entry effect: instantiate the checklist |
| 9 | `entrance_test` | Entrance test | `violet` | 240 | Exam coordinator | Scheduled sitting, hall ticket, per-subject marks, absent path |
| 10 | `interview` | Interview | `violet` | 168 | Panel | Distinct from the test: a panel, a slot, per-panelist scores and a recommendation |

### Category `verification` — confirm the evidence

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 11 | `verification` | Verification | `indigo` | 72 | Verifier | Per-document verify/reject with reason. Rejection creates a `return` to stage 8 for that document only |

### Category `decision` — yes, no, or later

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 12 | `waiting_list` | Waiting list | `orange` | — | Admission head | Ranked per (class, quota). Not a dead end: promotion is automatic on release |
| 13 | `seat_allocation` | Seat allocation | `cyan` | 24 | Admission head | Reserves a seat (`held`) with an expiry. **The only stage that consumes capacity** |
| 14 | `approval` | Admission approval | `cyan` | 48 | Principal | Approval matrix (§2.9). Produces an offer with a deadline |

### Category `onboarding` — make them a student

| # | Key | Label | Colour | SLA | Owner | Notes |
|---:|---|---|---|---:|---|---|
| 15 | `fee_collection` | Fee collection | `emerald` | offer deadline | Accounts | Admission fee against the offer. Part-payment configurable |
| 16 | `student_creation` | Student creation | `emerald` | 1 | System | Saga step 1. The single transactional commit |
| 17 | `parent_account` | Parent account | `emerald` | 24 | System | Saga step 2. Invitation, not a password |
| 18 | `roll_number` | Roll number | `emerald` | 24 | System | Saga step 3 |
| 19 | `class_allocation` | Class allocation | `emerald` | 24 | System | Saga step 4. Confirms the class the seat was held in |
| 20 | `section_allocation` | Section allocation | `emerald` | 48 | Registrar | Saga step 5. Balancing rules (§11) |
| 21 | `house_allocation` | House allocation | `emerald` | 48 | Registrar | Saga step 6. Sibling-follows-sibling by default |
| 22 | `transport_mapping` | Transport mapping | `emerald` | 72 | Transport | Saga step 7. **Emits an event; no module to consume it yet (ADR-A12)** |
| 23 | `library_mapping` | Library mapping | `emerald` | 72 | Library | Saga step 8. Same |
| 24 | `id_card` | ID card | `emerald` | 120 | Front desk | Saga step 9. Renders from a template |
| 25 | `welcome_email` | Welcome email | `emerald` | 24 | System | Saga step 10. **Blocked on F5** |

### Category `terminal` — nothing further happens

| # | Key | Label | Colour | Notes |
|---:|---|---|---|---|
| 26 | `completed` | Admission completed | `green` | All mandatory saga steps done. Immutable except by `revert` |
| — | `rejected` | Rejected | `red` | Reason mandatory. Reachable from assessment, verification and decision |
| — | `withdrawn` | Withdrawn | `zinc` | Applicant pulled out. Reason captured; releases any held seat |
| — | `lapsed` | Lapsed | `zinc` | Offer or SLA expired without response. Set by job, never by hand |
| — | `duplicate` | Duplicate | `zinc` | Merged into another record; carries `merged_into_id` |

**Five terminal stages, not one.** "Rejected", "withdrawn" and "lapsed" are three different business
outcomes with three different follow-up actions and three different lines on the funnel report.
Collapsing them — as a single `rejected` outcome does today — destroys the only number that tells a
school whether it is losing applicants to its own slowness.

---

## 2.3 Colour semantics

| Token | Meaning | Used by |
|---|---|---|
| `slate` | Not yet engaged | lead |
| `sky` | Engaged, no commitment | enquiry |
| `amber` | Active nurture, clock running | engagement |
| `violet` | Evidence being gathered | assessment |
| `indigo` | Under review by us | verification |
| `orange` | Waiting on capacity | waiting list |
| `cyan` | Awaiting our decision | seat, approval |
| `emerald` | Committed, being onboarded | onboarding |
| `green` | Done | completed |
| `red` | Ended unfavourably | rejected |
| `zinc` | Ended neutrally | withdrawn, lapsed, duplicate |

Colour never carries meaning alone (WCAG 2.2 AA): every badge pairs the token with the stage label
and, where the record is overdue, an explicit ageing chip (`4d overdue`).

---

## 2.4 Transition table

`G` = guard rules that must pass; `E` = effects that run on success. Guards are rule-engine
expressions (ADR-A6), so every one of them is tenant-editable.

| From | To | Kind | Guards | Effects | Permission |
|---|---|---|---|---|---|
| `visitor` | `lead` | advance | contact captured | create lead; dedupe check | system |
| `lead` | `enquiry_walkin` / `enquiry_online` | advance | class of interest set; session open | assign counsellor; start SLA | `admission.enquiry.create` |
| `lead` | `duplicate` | terminate | match ≥ threshold | merge; carry activities | `admission.lead.merge` |
| `enquiry_*` | `follow_up` | advance | — | schedule first follow-up | `admission.enquiry.edit` |
| `enquiry_*` | `document_collection` | branch | school allows skipping engagement | instantiate checklist | `admission.application.edit` |
| `follow_up` | `counselling` | advance | — | create counselling session | `admission.enquiry.edit` |
| `follow_up` | `campus_visit` | branch | — | create visit booking | `admission.visit.create` |
| `follow_up` | `lapsed` | terminate | no contact in N days (config) | release nothing; notify owner | system (job) |
| `counselling` | `campus_visit` | advance | outcome recorded | create visit | `admission.enquiry.edit` |
| `counselling` | `document_collection` | branch | outcome = interested | instantiate checklist | `admission.application.edit` |
| `campus_visit` | `document_collection` | advance | visit attended **or** skip allowed | instantiate checklist | `admission.application.edit` |
| `campus_visit` | `follow_up` | return | no-show | reschedule prompt; SLA reset | `admission.visit.edit` |
| `document_collection` | `entrance_test` | advance | all mandatory docs `uploaded`+; application fee paid (if configured) | allocate test slot; issue hall ticket | `admission.application.edit` |
| `document_collection` | `verification` | branch | test not required for this class | — | `admission.application.edit` |
| `entrance_test` | `interview` | advance | marks entered **and** ≥ cut-off | allocate interview slot; notify panel | `admission.exam.edit` |
| `entrance_test` | `rejected` | terminate | marks < cut-off | reason = "below cut-off"; notify | `admission.decision.reject` |
| `entrance_test` | `entrance_test` | return | absent | reschedule to next sitting | `admission.exam.edit` |
| `interview` | `verification` | advance | all panelists scored | compute composite | `admission.interview.edit` |
| `interview` | `rejected` | terminate | recommendation = reject | reason mandatory | `admission.decision.reject` |
| `verification` | `seat_allocation` | advance | every mandatory doc `verified` | — | `admission.verification.edit` |
| `verification` | `document_collection` | return | any doc `rejected` | notify applicant with the reason | `admission.verification.edit` |
| `verification` | `waiting_list` | branch | no seat available in the claimed quota | assign rank | `admission.seat.allocate` |
| `seat_allocation` | `approval` | advance | seat `held` successfully | start hold expiry clock | `admission.seat.allocate` |
| `seat_allocation` | `waiting_list` | branch | allocation failed — quota full | assign rank | `admission.seat.allocate` |
| `waiting_list` | `seat_allocation` | advance | a seat released **and** this record is rank 1 in its bucket | hold seat; notify | system (job) |
| `waiting_list` | `lapsed` | terminate | session admission window closed | release | system (job) |
| `approval` | `fee_collection` | advance | approval matrix satisfied | issue offer with deadline; send letter | `admission.decision.approve` |
| `approval` | `rejected` | terminate | — | reason mandatory; release seat | `admission.decision.reject` |
| `approval` | `waiting_list` | branch | approved but no seat | rank | `admission.decision.approve` |
| `fee_collection` | `student_creation` | advance | admission fee paid (or waiver approved) | **begin saga** | `admission.completion.run` |
| `fee_collection` | `lapsed` | terminate | offer deadline passed unpaid | release seat; **promote waiting list** | system (job) |
| `student_creation` … `welcome_email` | next | advance | previous step succeeded | run step; record result | system |
| `welcome_email` | `completed` | advance | all **mandatory** steps done | close SLA; final audit event | system |
| any non-terminal | `withdrawn` | terminate | — | reason mandatory; release seat; promote list | `admission.application.withdraw` |
| `rejected` / `withdrawn` / `lapsed` | prior stage | revert | reason ≥ 10 chars | re-open; re-acquire seat if available | `admission.decision.revert` |
| `completed` | `student_creation` | revert | reason ≥ 10 chars; principal approval | flag student record; audit critical | `admission.completion.revert` |

**Two notes on the reverse paths.**

`verification → document_collection` returns the *record* but only the *rejected document* becomes
actionable again; documents already verified stay verified. Sending the whole checklist back because
one certificate was blurry is how schools end up re-collecting nine documents to fix one.

`completed → student_creation` exists because admissions do get reversed — wrong child, duplicate,
parent changed their mind after paying. Making it impossible does not prevent it; it just means the
correction happens by hand in the database, unaudited. It requires principal approval and writes a
critical audit event.

---

## 2.5 Automation

| # | Trigger | Action |
|---|---|---|
| A-1 | Stage entered | Start SLA clock; assign owner from `pipeline_stage.owner_role_id` (round-robin within role, or sticky to the lead's existing owner) |
| A-2 | SLA breached (1×) | Amber flag; notify owner |
| A-3 | SLA breached (2×) | Red flag; notify owner's manager (IAM M5 reporting line) |
| A-4 | Lead untouched for N days | → `lapsed`; configurable, default 30 |
| A-5 | Follow-up date reached | Task appears in the owner's worklist at 07:00 local |
| A-6 | Document uploaded | → `under_review`; notify verifier queue |
| A-7 | Document rejected | Notify applicant with reason; return that document to `pending` |
| A-8 | All mandatory documents verified | Auto-advance if `auto_advance` is on for the stage |
| A-9 | Entrance test marks entered for a whole sitting | Compute rank; apply cut-off; bulk-advance or reject with reason |
| A-10 | Seat released (withdrawal, lapse, rejection) | Promote rank 1 of that (class, quota) bucket; notify; start their offer clock |
| A-11 | Offer deadline in 48 h | Reminder to parent + owner |
| A-12 | Offer deadline passed | → `lapsed`; release seat; fire A-10 |
| A-13 | Seat hold expiry passed without approval | Release hold; return record to `verification` |
| A-14 | Payment received (gateway webhook or receipt) | Mark fee state; auto-advance if that was the only blocker |
| A-15 | Saga step fails | Retry with backoff ×3, then flag; the record stays visible and resumable, never silently stuck |
| A-16 | Admission completed | Emit `student.admitted` with declared transport/library/hostel requirements (ADR-A12) |
| A-17 | Class fills to 90% capacity | Notify admission head; flag the class on the seat matrix |
| A-18 | Quota bucket fills | Stop offering that quota on the public form |
| A-19 | Duplicate suspected on create | Block save; show candidates; require an explicit "not a duplicate" acknowledgement |
| A-20 | Session admission window closes | All `waiting_list` → `lapsed`; final funnel snapshot taken |

**A-10 is the one that pays for the module.** Automatic waiting-list promotion on release is the
difference between a seat that refills in an hour and one that refills in three weeks, or never.

---

## 2.6 Notifications

Recipient roles resolve at send time (never a frozen address list). Mandatory events cannot be
disabled by tenant preference — they are the ones whose absence causes harm or dispute.

| Event | To | Channel | Mandatory |
|---|---|---|---|
| Enquiry received | Applicant | Email + SMS | ✅ |
| Enquiry assigned | Counsellor | In-app | ✅ |
| Follow-up due today | Owner | In-app (worklist) | ☐ |
| Counselling / visit scheduled | Applicant + host | Email + SMS + calendar | ✅ |
| Visit reminder (24 h) | Applicant | SMS | ☐ |
| Document requested | Applicant | Email + SMS | ✅ |
| Document rejected | Applicant | Email + SMS, **with the reason** | ✅ |
| All documents verified | Applicant | Email | ☐ |
| Test scheduled + hall ticket | Applicant | Email (PDF) + SMS | ✅ |
| Test result | Applicant | Email | ✅ |
| Interview scheduled | Applicant + panel | Email + SMS + calendar | ✅ |
| Waiting list position assigned | Applicant | Email | ✅ |
| Waiting list promoted | Applicant | Email + SMS + call task | ✅ |
| **Offer issued** | Applicant | Email (offer letter PDF) + SMS | ✅ |
| Offer expiring in 48 h | Applicant + owner | Email + SMS | ✅ |
| Offer lapsed | Applicant + admission head | Email + in-app | ✅ |
| Payment received | Applicant + accounts | Email (receipt) | ✅ |
| Admission approved | Applicant | Email (admission letter) + SMS | ✅ |
| Parent account invitation | Parent | Email + SMS | ✅ |
| Welcome pack | Parent | Email | ✅ |
| Rejected | Applicant | Email, reason included | ✅ |
| Withdrawn confirmation | Applicant | Email | ✅ |
| Saga step failed | Registrar + admission head | In-app + email | ✅ |
| Class 90% full | Admission head | In-app | ☐ |
| Daily funnel digest | Admission head, principal | Email 08:00 | ☐ |

**All of this is blocked on F5.** In-app works today; nothing leaves the building. Given that
sixteen of these are mandatory, the module is not shippable to a real school without F5, and the
Indian DLT registration inside it has a multi-week external lead time. It is the first thing to
start, not the last (§12.3).

---

## 2.7 Duplicate detection

Runs on lead creation, enquiry creation and application submission — the three doors.

| Signal | Weight |
|---|---|
| Exact phone match | 45 |
| Exact email match | 35 |
| Student name (trigram ≥ 0.8) + DOB exact | 40 |
| Student name (trigram ≥ 0.8) + parent name (≥ 0.8) | 25 |
| Aadhaar / government ID exact | 60 |
| Same parent phone + different child name | 15 → **sibling** candidate, not duplicate |

Score ≥ 60 blocks with candidates shown; 30–59 warns; the parent-phone-only signal proposes a
**sibling link** instead, which is the case that today causes the whole family's details to be
re-typed.

`pg_trgm` is already installed (used by `0013_search.sql`), so the name matching costs an index, not
a dependency.

---

## 2.8 Stage entry and exit rules

Every stage declares `entry_rules[]` and `exit_rules[]` as rule-engine references. Defaults:

| Stage | Entry requires | Exit requires |
|---|---|---|
| `enquiry_*` | Name + one contact channel + class of interest | — |
| `document_collection` | Class fixed (documents are class-scoped) | All mandatory docs at ≥ `uploaded` |
| `entrance_test` | Age eligibility passed | Marks recorded or `absent` |
| `interview` | Test cut-off met, if a test applies | Every panelist scored |
| `verification` | At least one document uploaded | Every mandatory doc `verified` |
| `seat_allocation` | Quota declared; verification complete | Seat `held` |
| `approval` | Live seat hold | Approval matrix satisfied |
| `fee_collection` | Live offer | Fee paid or waiver approved |
| `student_creation` | Fee cleared; no live duplicate flag | Student row exists |
| `completed` | Every mandatory saga step `done` | — (terminal) |

`allow_skip` on a stage lets a privileged role bypass it **with a reason**, recorded as a
`stage.skipped` audit event. Schools ask for this constantly (the trustee's grandchild does not sit
the entrance test); the choice is between modelling it with an audit trail or having it happen
through direct database edits.

---

## 2.9 Approval matrix

Approval is not a permission, it is a **route**: who must approve depends on what is being approved.
Implemented on the IAM M10 approval engine, so admission defines rules rather than a workflow.

| Decision | Condition | Approver(s) | Order |
|---|---|---|---|
| Standard admission | Within capacity, general quota, fee at list price | Admission head | 1 |
| Management quota | `quota = management` | Admission head → Principal → Trustee | serial |
| RTE admission | `quota = rte` | Admission head → Principal | serial |
| Staff ward | `quota = staff` | HR head → Principal | serial |
| Sibling priority | `quota = sibling` | Admission head | 1 |
| Fee concession at admission | Any waiver > 0 | Accounts head → Principal (if > X%) | serial, threshold-driven |
| Over-capacity admission | Class at 100% | Principal → Trustee | serial |
| Age relaxation | Outside the configured band | Principal | 1 |
| Below cut-off admission | Marks < cut-off | Exam coordinator → Principal | serial |
| Admission reversal | From `completed` | Principal | 1, reason mandatory |
| Waiting-list jump | Manual promotion out of rank order | Admission head → Principal | serial, reason mandatory |

**Rules that hold across all of them:**
- Any approver may reject; a rejection ends the route and returns the record with the reason.
- Approvers are resolved by role at request time, not frozen at rule-creation time.
- An approver cannot approve their own submission (separation of duties, IAM M4 SoD).
- Every approval and rejection is audited with actor, timestamp, reason and the rule that routed it.
- Escalation on SLA breach follows the IAM M5 reporting line; nothing waits forever.

---

## 2.10 The conversion saga (steps 16–26)

One transactional commit, then nine compensable steps (ADR-A8).

| # | Step | Mandatory | Transactional | Compensation | Blocked by |
|---:|---|:--:|:--:|---|---|
| 1 | Create student | ✅ | ✅ **the commit point** | Delete student (only if no downstream rows) | — |
| 2 | Create/link parent account | ✅ | — | Revoke invitation | IAM M2 |
| 3 | Assign roll number | ☐ | — | Release number | — |
| 4 | Confirm class allocation | ✅ | — | Release seat | — |
| 5 | Allocate section | ☐ | — | Clear | — |
| 6 | Allocate house | ☐ | — | Clear | — |
| 7 | Emit transport requirement | ☐ | — | — | Transport module |
| 8 | Emit library requirement | ☐ | — | — | Library module |
| 9 | Generate ID card | ☐ | — | Delete artefact | F4 |
| 10 | Send welcome email | ☐ | — | — | F5 |

Each step is a row in `admission_completion_steps` with `status ∈ (pending, running, done, failed,
skipped)`, an attempt count, an error and a timestamp. The record advances to `completed` when every
**mandatory** step is `done`; optional steps that are blocked by a missing module show as `skipped`
with the reason **on the checklist**, visible to the registrar.

That visibility is the point. "ID card pending — file storage not configured" is a state a school can
act on. A silently absent ID card is a complaint in three weeks.

---

## 2.11 Lifecycle diagram

```mermaid
stateDiagram-v2
    [*] --> visitor
    visitor --> lead
    lead --> enquiry_walkin
    lead --> enquiry_online
    lead --> duplicate

    enquiry_walkin --> follow_up
    enquiry_online --> follow_up
    follow_up --> counselling
    follow_up --> campus_visit
    follow_up --> lapsed
    counselling --> campus_visit
    counselling --> document_collection
    campus_visit --> document_collection
    campus_visit --> follow_up : no-show

    document_collection --> entrance_test
    document_collection --> verification : no test
    entrance_test --> interview
    entrance_test --> entrance_test : absent
    entrance_test --> rejected : below cut-off
    interview --> verification
    interview --> rejected

    verification --> document_collection : doc rejected
    verification --> seat_allocation
    verification --> waiting_list : no seat

    waiting_list --> seat_allocation : promoted
    waiting_list --> lapsed : window closed
    seat_allocation --> approval
    seat_allocation --> waiting_list
    approval --> fee_collection : offer issued
    approval --> rejected
    approval --> waiting_list

    fee_collection --> student_creation
    fee_collection --> lapsed : offer expired
    student_creation --> onboarding_saga
    onboarding_saga --> completed

    completed --> [*]
    rejected --> [*]
    withdrawn --> [*]
    lapsed --> [*]
    duplicate --> [*]
```

`onboarding_saga` collapses stages 17–25 in the diagram; each is a real stage with its own row.

---

## 2.12 Edge cases

| # | Case | Behaviour |
|---:|---|---|
| EC-1 | Two clerks confirm the last seat simultaneously | One succeeds. The reservation's partial unique index rejects the second with *"That seat was just taken — the applicant has been placed at waiting-list rank 1."* Not a raw constraint error |
| EC-2 | Applicant applies to two classes | Two applications, one lead. Both visible on the lead; accepting one prompts to withdraw the other |
| EC-3 | Siblings applying together | One lead (shared parent), two applications, linked. Parent details entered once |
| EC-4 | Parent pays after the offer lapsed | Payment accepted, record flagged `lapsed_but_paid` for manual decision. Money is never silently refused, and never silently keeps a seat |
| EC-5 | Class capacity reduced below current allocations | Allowed, warned, existing allocations retained; the class shows negative availability until it drains. Reducing capacity must not evict a child |
| EC-6 | Quota seats increased mid-season | Waiting list for that quota is re-evaluated and promotions fire |
| EC-7 | Admission window closes with offers outstanding | Live offers honour their deadline past the window; new offers are blocked |
| EC-8 | Document verified, then found forged | `revert` on that document to `rejected` with reason; if the admission completed, that is the `completed → student_creation` reversal, principal-approved |
| EC-9 | Applicant's date of birth corrected, breaching the age rule | Re-runs age validation; if it now fails, the record is flagged, not auto-rejected. A human decides |
| EC-10 | Pipeline edited mid-season | New version; in-flight applications keep the old one. The stage board shows both versions' stages, grouped by category |
| EC-11 | Stage removed that in-flight applications sit in | Blocked at publish: *"14 applications are in Counselling. Move them, or keep the stage."* |
| EC-12 | Student created but parent account fails (Auth down) | Student exists, saga step 2 `failed`, retried automatically ×3 then flagged. The child is admitted; only the login is pending |
| EC-13 | Test marks entered for an absent candidate | Blocked; mark them present first. Prevents the common data error of scoring the wrong row |
| EC-14 | Same phone for 40 applicants (a consultant or a hostel) | Duplicate detection warns but does not block after the third acknowledgement; the number is added to a per-tenant allow-list |
| EC-15 | Applicant withdraws after paying | Withdrawal recorded, seat released, refund raised as a fees-module task. Admission never edits the payment row (invariant I-10) |
| EC-16 | Session has no classes configured | Enquiry creation blocked with a link to academic setup, not an empty dropdown |
| EC-17 | Offer issued for a class whose admission was subsequently closed | Offer stands. Closing admission stops new offers, not existing ones |
| EC-18 | Two applications for the same child from two sources | Duplicate detection at 60+; merge carries activities, documents and payments to the survivor |
