# D1 — Business Requirement Document

---

## 1. Purpose

Admission is the only process in a school that is simultaneously a **sales funnel**, a **compliance
gate**, and a **data-entry event whose output every other module depends on**. Get it wrong and the
consequences are not cosmetic: an over-allocated class cannot be timetabled, a student created
without a parent account cannot be contacted, a missing transfer certificate is a board audit
finding, and a lead nobody followed up is revenue that went to the school down the road.

This module exists to make that process **measurable, enforceable and configurable**:

- **Measurable** — every enquiry has a source, a stage, an owner and an age, so "why did admissions
  fall 12% this year" has an answer other than opinion.
- **Enforceable** — a seat cannot be allocated twice, an under-age child cannot be admitted, an
  admission cannot complete with an unverified birth certificate — unless the school has explicitly
  configured that it may.
- **Configurable** — because no two schools run the same admission process, and the ones paying most
  are the ones with the most idiosyncratic one.

---

## 2. Goals

| # | Goal | Measured by |
|---|---|---|
| G-1 | No seat is ever double-allocated | Zero over-capacity classes; enforced by constraint, not by care |
| G-2 | Every lead has an owner and a next action | % of open leads with a future follow-up date > 95% |
| G-3 | The funnel is visible in one screen | Dashboard shows stage-wise counts, conversion and ageing without a report run |
| G-4 | An admission officer completes a walk-in in under 4 minutes | Time from "new enquiry" to saved record |
| G-5 | A parent completes an online application unaided | Portal completion rate > 70% of starts |
| G-6 | Configuration replaces code changes | A school adds/removes/reorders a stage without a deploy |
| G-7 | Admission decisions are defensible | Every decision carries actor, timestamp, reason and the rule that applied |
| G-8 | The created student needs no clean-up | Zero manual edits to a student record in the 24 h after admission |
| G-9 | Nothing is lost when a step fails | Every completion step is resumable; none silently skipped |
| G-10 | Statutory quota is provably honoured | RTE/reservation fill reportable per class per session |

---

## 3. Business rules

Full, configurable catalogue in `11-business-rules.md`. The **invariants** — the rules that hold
regardless of configuration, because violating them corrupts data rather than policy — are:

| # | Invariant |
|---|---|
| I-1 | An application belongs to exactly one academic session and one class |
| I-2 | A seat allocation is unique per (session, class, seat) — enforced by partial unique index, not by counting |
| I-3 | The sum of quota seats for a class ≤ that class's capacity |
| I-4 | An application may hold at most one live seat allocation |
| I-5 | A student may be created from an application at most once |
| I-6 | Admission number is unique per (school, session) |
| I-7 | A stage transition must exist in the application's pinned pipeline version |
| I-8 | A completed admission is immutable except through a reversal, which is itself an audited transition |
| I-9 | A document marked `verified` records who verified it and when |
| I-10 | Money received is never deleted — a payment is reversed by a refund row, never by an update |

Everything else — ages, quotas, document requirements, approval thresholds, fee amounts, SLA
timings, which stages exist — is tenant configuration.

---

## 4. Admission lifecycle (summary)

Twenty-six steps, grouped into eight **categories** that the product understands and reports on. The
step names are the default template; the categories are fixed (ADR-A1).

| Category | Default steps | Purpose |
|---|---|---|
| `lead` | Website visitor · Lead created | Someone might apply |
| `enquiry` | Walk-in enquiry · Online enquiry | Intent captured, contactable |
| `engagement` | Follow up · Counselling · Campus visit | Convert interest into an application |
| `assessment` | Document collection · Entrance test · Interview | Gather evidence |
| `verification` | Verification | Confirm the evidence is real |
| `decision` | Waiting list · Seat allocation · Admission approval | Say yes, no, or later |
| `onboarding` | Fee collection · Student creation · Parent account · Roll number · Class · Section · House · Transport · Library · ID card · Welcome email | Make them a student |
| `terminal` | Admission completed · Rejected · Withdrawn · Lapsed | Nothing further happens |

Full state machine, transition table, guards, effects, colours, SLAs and the approval matrix are in
`02-lifecycle.md`.

---

## 5. Dependencies

### Upstream — admission cannot work without these

| Dependency | Needed for | State |
|---|---|---|
| Academic session, classes, sections | Everything. An application applies *to* a class in a session | ✅ built |
| Class capacity, section capacity | Seat matrix | ◐ columns exist, unread |
| Houses | House allocation | ✅ built (`houses`), unused |
| IAM permissions | Who may approve, verify, allocate | ✅ I-1 built; scope needs I-2 |
| IAM audit wrapper | Every decision (ADR-A11) | ✅ I-1 built |
| Custom fields | School-specific application fields | ✅ built |
| Document templates | Offer letter, admission letter, ID card | ✅ built (PDF designer) |
| File storage (F4) | Document upload | ⛔ |
| Delivery engine (F5) | Every notification | ⛔ |
| Payment gateway | Online fee | ⛔ |

### Downstream — these depend on admission

| Consumer | What it needs |
|---|---|
| Student Information System | The student record, complete and correct |
| Fees | The student, their fee category, concessions claimed at admission |
| Attendance | Class and section allocation |
| Timetable | Accurate per-section headcount |
| Transport | The route/stop the applicant declared (ADR-A12, event) |
| Library | Membership for the new student (ADR-A12, event) |
| Communication | Parent contact details and consent captured at admission |

**The asymmetry matters.** Admission's upstream dependencies are mostly built; its downstream
consumers are mostly not. That means admission is being built *before* its customers, so the
integration contract (the `student.admitted` event, ADR-A12) is the deliverable — not the
integrations.

---

## 6. Success criteria

| # | Criterion | Threshold |
|---|---|---|
| S-1 | Over-allocation is impossible | 0 occurrences under a concurrent-confirmation load test |
| S-2 | Walk-in enquiry capture | < 4 min, ≤ 6 required fields |
| S-3 | Full application (12-step wizard) | < 12 min with documents; resumable |
| S-4 | Pipeline board at 50,000 applications | p95 < 800 ms |
| S-5 | Dashboard load | p95 < 1.5 s |
| S-6 | A stage added/removed by config | No deploy, in-flight applications unaffected |
| S-7 | Conversion saga | Every step retryable; failure visible within 60 s |
| S-8 | Duplicate detection | ≥ 90% of true duplicates surfaced before creation |
| S-9 | Waiting list promotion on offer expiry | Automatic, within one job cycle, audited |
| S-10 | Quota fill reporting | Per class, per session, per quota, live |
| S-11 | Every decision explainable | Actor + timestamp + reason + rule shown in the timeline |
| S-12 | Applicant portal | Complete an application on a 360 px phone on 3G |

---

## 7. User personas

| Persona | Volume | What they do all day | What breaks them today |
|---|---|---|---|
| **Front desk / admission counsellor** | 1–6 per school | Answer walk-ins and calls, capture enquiries, chase follow-ups, book visits | Re-typing sibling details; no list of "who do I call today"; no visibility of what the last person promised |
| **Admission head** | 1 | Owns the number. Watches the funnel, reallocates seats, decides borderline cases | Cannot see conversion by source; cannot tell whether the drop is leads or closure |
| **Document verifier / clerk** | 1–3 | Checks certificates against originals | A three-state checklist that cannot express "received and wrong" |
| **Interview panel / teacher** | 5–20, seasonally | Conduct interviews, record marks and remarks | Paper; marks re-typed later, often wrong |
| **Principal** | 1 | Final approval, quota and management-seat decisions | Approves from a list with no context; no record of why |
| **Accounts** | 1–2 | Collects application and admission fees, issues receipts | Fee state not visible from the application |
| **Parent / applicant** | Hundreds–thousands | Enquire, apply, upload, pay, track | No self-service at all; every status check is a phone call |
| **Registrar / data entry** | 1–2 | Converts admitted applicants into students | Manual re-entry; the exact work step 16–26 exists to delete |
| **School owner / trustee** | 1 | Wants the season's number, by branch | Reports built by hand in Excel each Monday |

---

## 8. Stakeholders

| Stakeholder | Interest | Success looks like |
|---|---|---|
| School management | Fill seats, hit revenue | Funnel visible, conversion improving |
| Admission team | Get through the day | Fewer clicks, no re-typing, a clear worklist |
| Parents | Certainty and speed | Know where they stand without calling |
| Board / regulator (CBSE, state) | Age, RTE, documentation compliance | Reportable, provable, exportable |
| Finance | Fee realisation at admission | Payment state on every application |
| Academic team | Balanced, timetable-able sections | Capacity respected, sections balanced |
| Vendor (Edu Orbiq) | A module that sells | Configurable enough that the next school needs no code |

---

## 9. Pain points this module targets

Ordered by how often they are the reason a school changes ERP:

1. **Over-admission.** Classes filled past capacity because "how many seats are left" was a count of
   a spreadsheet, computed twice by two people. → ADR-A4 reservations.
2. **Leads that evaporate.** No owner, no next action, no ageing. The enquiry that came in on
   Tuesday is remembered on Friday, if at all. → owner + SLA + worklist.
3. **Re-typing.** The same child's details entered at enquiry, at application, at admission and
   again into the student record. Siblings typed from scratch. → one record that grows; sibling
   linkage.
4. **Documents in limbo.** "Submitted" and "correct" are different things and the system cannot tell
   them apart. → ADR-A10 verification state machine.
5. **Waiting lists that do not move.** A parent who stopped answering holds a seat until someone
   remembers. → ADR-A7 expiring offers with automatic promotion.
6. **Undefensible decisions.** "Why did that child get in and mine not?" answered from memory. →
   rule engine + reason capture + audit.
7. **The Excel gap between admitted and enrolled.** The registrar's manual re-entry, where errors
   are introduced into the record every downstream module trusts. → ADR-A8 conversion saga.
8. **Statutory quota panic in March.** RTE fill discovered to be short when the return is due. →
   quota as capacity partition, reportable live.
9. **No online front door.** Every status enquiry is a phone call to a person who is with a walk-in.
   → applicant portal.
10. **Process that does not match the school.** The ERP's four stages against the school's nine. →
    ADR-A1.

---

## 10. Constraints and assumptions

**Constraints**
- Multi-tenant shared schema, RLS on `school_id`. Admission adds no new tenancy axis.
- Millions of rows across tenants: leads are the highest-volume entity in the product after
  attendance, and most never convert. Partitioning and retention are designed in (§8, §12), not
  retrofitted.
- Indian context is first-class: RTE 25%, board affiliation rules (CBSE/ICSE/state), Aadhaar as an
  identity document under DPDP, DLT-registered SMS, academic year starting April.
- No code may hardcode a stage, a document, an age or a quota.

**Assumptions, stated so they can be challenged**
- A school runs one admission season at a time per session, but may have two sessions open (current
  and next). The data model allows both; the UI defaults to the admission-enabled session.
- Class capacity is per class, and section capacity is per section; a class's capacity is not
  necessarily the sum of its sections' (schools open sections as they fill).
- An applicant applies to one class. Applying to two classes is two applications, deliberately —
  they have different seats, fees and outcomes.
- Siblings are linked, not merged. Two children are two applications sharing a parent.

---

## 11. Out of scope, and where it goes

| Not here | Where |
|---|---|
| Fee ledger, instalments, dues, fines | Fees module. Admission collects the *application* and *admission* fee and emits the event |
| Attendance from day one | Attendance module |
| Student profile management after admission | SIS |
| Examination and results | Examination module |
| Transport route assignment | Transport module (phase 8); admission captures the requirement |
| Library membership | Library module (phase 10); admission captures the requirement |
| Hostel allocation | Hostel module; admission captures the requirement |
| Alumni, transfer-out, TC issue | SIS lifecycle |

---

## 12. Future scope

| # | Enhancement | Why later |
|---|---|---|
| FE-1 | Lead scoring from engagement signals | Needs a season of data first |
| FE-2 | WhatsApp Business as a channel | Depends on F5 and a BSP contract |
| FE-3 | Auto-scheduling of interview slots against panel availability | Needs the interview module proven manually first |
| FE-4 | Merit list with configurable weighted composite (test + interview + prior marks) | A-3 ships the components; weighting is a rule pack |
| FE-5 | Multi-campus / trust-level admission with seat transfer between campuses | Depends on IAM M5 org tree in production |
| FE-6 | Aadhaar / DigiLocker document verification | Regulatory and vendor dependency; DPDP consent design already in place |
| FE-7 | Predictive seat-fill and drop-off forecasting | Needs history |
| FE-8 | Marketing attribution to spend (cost per admission) | Needs a spend source |
| FE-9 | Applicant chat with the counsellor in-portal | After the portal proves itself |
| FE-10 | Bulk offer generation with staggered deadlines | A-4 primitive already supports it; the UI is the work |
