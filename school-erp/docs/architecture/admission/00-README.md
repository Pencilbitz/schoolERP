# Edu Orbiq ERP — Admission Management

**Phase scope:** Admission Management only — lead capture through to a created student with a parent
account, a seat, and a completed admission.
**Explicitly out of scope:** Attendance, Fees (beyond the admission-time payment), Student
Information System (beyond the record admission creates), Examination.

> Companion document sets:
> - `docs/architecture/` — the tenant-app foundation
> - `docs/architecture/iam/` — identity, RBAC, org hierarchy (phase I-1 is built)
> - `docs/architecture/super-admin/` — the vendor console
>
> Where this set and `docs/architecture/02-admission.md` disagree, this set wins; §0.7 lists what is
> superseded.

---

## 0.1 Executive summary

The repo has a working admission module. It is honest, small, and correct within its own model: a
four-stage pipeline (`enquiry → application → evaluation → confirmation`) in one table, with
per-school number sequences, a document checklist, follow-ups, class-wise entrance-exam setup, a
trigger-written history, and a `confirm_admission()` function that converts a record into a student.
For a single school running walk-in admissions on a spreadsheet today, it is a genuine upgrade.

It is also **four stages against a brief that describes twenty-six**, and — more consequentially —
the four stages are a `check` constraint. The brief's first non-negotiable is *"Every workflow must
be configurable. Nothing should be hardcoded."* The current design cannot satisfy that by extension;
it has to be replaced by a configurable stage machine, and everything else in this set follows from
that one decision.

Three defects in the existing model matter more than the missing features, because they cap what can
be built on top:

| Defect | Why it caps the product |
|---|---|
| `class_applied` and `section` are **free text**, not foreign keys | A seat matrix cannot exist. You cannot count applicants against a class you only know by name, so capacity, quota and waiting lists are unimplementable |
| Entrance marks live in `details -> 'evaluation' -> 'marks'` as JSON | No merit list, no rank, no cut-off, no comparison across applicants — the queries that make an entrance test worth running |
| The pipeline is **forward-only**, enforced by trigger | Real admissions go backwards: a rejected document returns to collection, a no-show reschedules an interview. The guard makes the correct behaviour impossible rather than merely unimplemented |

None of these is a bug in what was built. They are the boundary of the model that was chosen, and
this phase changes the model.

---

## 0.2 What this set is grounded in

Everything below was read from the repository on 2026-08-02, not assumed:

`supabase/migrations/0002_academics.sql` · `0004_people.sql` · `0005_admission.sql` ·
`0006_fees.sql` · `0009_rpc.sql` · `0015_academic_setup.sql` ·
`src/features/admission/{actions,constants,queries,schema,settings-actions}.ts` ·
`src/features/admission/workspace/*` · `src/app/(dashboard)/admission/*` ·
`src/app/(dashboard)/settings/admission-{documents,forms,setup}/*`

---

## 0.3 Current-state audit (verified 2026-08-02)

### Built and working

| Capability | Where |
|---|---|
| Four-stage pipeline with forward-only guard | `admission_enquiries.status` + `guard_enquiry_transitions()` |
| Four outcomes (`shortlist · waitlist · confirmed · rejected`) | `admission_enquiries.outcome` |
| Per-school number sequences, race-safe | `admission_settings` + `next_admission_number()` (`update … returning` under row lock) |
| Auto-assigned enquiry / application numbers | `assign_enquiry_numbers()` trigger |
| Required-document master, class-scoped | `admission_documents.class_names[]` |
| Per-record document checklist, 3 states | `admission_enquiry_documents` (`pending · soft_copy · collected`) |
| Follow-up timeline with next-date | `admission_enquiry_followups` |
| Class-wise entrance exam setup | `admission_exam_subjects` (max/pass marks, duration) |
| Trigger-written decision history | `admission_enquiry_history` + `log_enquiry_history()` |
| Conversion to student, transactional | `confirm_admission()` — `for update` lock, unique-violation handling |
| Confirmed record is immutable and undeletable | `guard_enquiry_transitions()` / `guard_enquiry_delete()` |
| Application fee per class | `application_fees` |
| Receipts linked to an enquiry | `fee_receipts.enquiry_id` |
| Admission form PDF designer + templates | `document_templates`, `/settings/admission-forms` |
| Custom fields | `custom_field_definitions` + `custom_fields jsonb` |
| Admission window flags | `academic_sessions.admission_enabled`, `classes.admission_open` |
| Pipeline board and record workspace | `/admission`, `/admission/[id]` with 5 tabs |

**Counted: 23 capabilities built.** This is not a greenfield module.

### Partial

| Capability | What is missing |
|---|---|
| Documents | No verifier, no rejection reason, no re-upload loop, no expiry, no file storage (F4) |
| Entrance exam | Setup exists; no scheduling, no hall ticket, no marks entry screen, no merit list |
| Outcomes | `waitlist` is a label with no rank, no offer, no expiry, no auto-promotion |
| Capacity | `classes.total_capacity` and `sections.capacity` exist but nothing reads them |
| Application fee | Amount per class exists; no gateway, no online payment, no refund |
| History | Records stage and outcome changes only — not field edits, not who verified what |
| Custom fields | Stored, but not validated, not required-able, not conditional |
| Approval | One permission check (`can_access('admissions', true)`); no matrix, no multi-step, no delegation |

### Missing

The brief's lifecycle has 26 steps. Mapped against what exists:

| # | Brief step | Status |
|---:|---|---|
| 1 | Website visitor | ⛔ no public surface at all |
| 2 | Lead created | ⛔ no lead entity, no source attribution, no UTM, no dedupe |
| 3 | Walk-in enquiry | ✅ `/admission/new` |
| 4 | Online enquiry | ⛔ no applicant-facing portal |
| 5 | Follow up | ✅ `admission_enquiry_followups` |
| 6 | Counselling | ⛔ |
| 7 | Campus visit | ⛔ |
| 8 | Document collection | ◐ checklist only |
| 9 | Entrance test | ◐ setup only |
| 10 | Interview | ⛔ not modelled separately from the test |
| 11 | Verification | ⛔ no verifier, no reject-with-reason |
| 12 | Waiting list | ◐ label only |
| 13 | Seat allocation | ⛔ |
| 14 | Admission approval | ◐ single permission check |
| 15 | Fee collection | ◐ offline receipt only |
| 16 | Student creation | ✅ `confirm_admission()` |
| 17 | Parent account | ⛔ |
| 18 | Roll number | ◐ `generate_roll_numbers()` exists, not wired to admission |
| 19 | Class allocation | ◐ free text |
| 20 | Section allocation | ◐ free text |
| 21 | House allocation | ⛔ `houses` table exists, unused here |
| 22 | Transport mapping | ⛔ no transport module |
| 23 | Library mapping | ⛔ no library module |
| 24 | ID card | ⛔ |
| 25 | Welcome email | ⛔ blocked on F5 |
| 26 | Admission completed | ⛔ no terminal state distinct from `confirmed` |

**Built 4 · Partial 8 · Missing 14.**

Two of the missing steps — **transport (22)** and **library (23)** — depend on modules that are
phases 8 and 10 of the product roadmap and do not exist. This set specifies the *hooks* admission
exposes for them and stops there; see §0.6.

---

## 0.4 The central design decision — the stage machine is data

The brief lists 26 lifecycle steps and then says nothing may be hardcoded. Those two statements are
in tension, and resolving it is the whole architecture.

**Modelled literally**, 26 steps become 26 status values in a `check` constraint, 26 screens, and a
transition function with 26 branches. Every school that does not run an entrance test, or does run a
group activity, or calls counselling "orientation", needs a code change. That is precisely the trap
the current 4-stage constraint is already in — just six times larger.

**Modelled properly**, a stage is a row:

```
stage      = (key, label, category, colour, order, entry_rules, exit_rules, sla, owner_role)
transition = (from_stage, to_stage, guard[], effect[], permission, requires_reason)
```

and a pipeline is a **named, versioned set of stages and transitions** that a tenant selects or
edits. The 26 steps in the brief become the **default template** — the pipeline a new school gets on
day one — not the schema.

| Consequence | Effect |
|---|---|
| A school that skips the entrance test | Deletes two stages from its pipeline. No code change |
| A school that adds a "Group Activity" round | Adds a stage between test and interview. No code change |
| A CBSE school and an IB school in the same tenant | Two pipelines, selected by class or by board |
| Reversing a transition | A transition row with `from: verification, to: document_collection` — allowed because it was declared, not because a guard was weakened |
| Reporting across schools | One funnel query over `stage.category`, not 26 status literals |

**What makes this safe rather than mushy:** a pipeline is *versioned*, and an application is pinned
to the version it entered on. Editing a live pipeline creates version N+1; applications already in
flight keep running the rules they started under. Without that, a school that reorders its stages
mid-season corrupts every in-flight application — which is exactly how configurable-workflow systems
usually fail.

**Categories are the fixed part.** Every stage, whatever it is called, belongs to one of eight
categories the product understands: `lead · enquiry · engagement · assessment · verification ·
decision · onboarding · terminal`. Reports, dashboards, funnels and the seat engine key off the
*category*, so they keep working when a school renames or reorders stages. The vocabulary is
configurable; the semantics are not.

---

## 0.5 Architecture decision records

**ADR-A1 — The pipeline is data, versioned, not a `check` constraint.**
*Decision:* `admission_pipelines` / `pipeline_stages` / `pipeline_transitions`, versioned; an
application pins `pipeline_version_id`.
*Why:* §0.4. *Cost:* every stage read is a join, and a misconfigured pipeline is now possible.
Mitigated by validation on publish (§11) and by shipping a correct default template.

**ADR-A2 — Lead and Application are different entities.**
*Decision:* `admission_leads` (a person who might apply) is separate from `admission_applications`
(a submitted intent to join a class in a session).
*Why:* they have different lifecycles, different owners, different retention and different
cardinality — one lead can produce three applications (two siblings, or one child re-applying next
year), and most leads produce none. Today both are the same row, which is why a sibling enquiry has
to be typed twice.
*Cost:* a conversion step, and lead→application is not always 1:1.

**ADR-A3 — Class and section are foreign keys, not text.**
*Decision:* `class_id` / `section_id` referencing `classes` / `sections`; the text columns are
retained for one release and backfilled.
*Why:* without this there is no seat matrix, no capacity, no quota, no waiting list — four of the
brief's headline features. Free text also silently forks "Grade 1", "Grade I" and "Class 1".
*Cost:* a backfill that will not match everything; unmatched rows are reported, never guessed
(the same rule the IAM set applies to `staff.profile_id`).

**ADR-A4 — A seat is reserved, not counted.**
*Decision:* `seat_allocations` holds a row per reserved seat with a state
(`held · offered · accepted · released`) and an expiry, and the seat matrix is a view over it.
*Why:* counting confirmed admissions to decide whether a seat is free is a race. Two clerks
confirming the last seat simultaneously both see "1 available". A reservation row with a unique
partial index cannot double-allocate.
*Cost:* held seats must be reaped when offers expire (a job), and a crash mid-flow leaves a hold —
which is why holds carry an expiry rather than living forever.

**ADR-A5 — Quota is a partition of capacity, not a flag on the applicant.**
*Decision:* `seat_quotas (class, quota_type, seats, priority)` sums to the class capacity;
an application declares the quota it claims and the seat engine allocates within that bucket.
*Why:* "RTE 25%, management 15%, staff 5%, sibling priority, general remainder" is a capacity
partition. Modelling it as an applicant attribute makes "are there RTE seats left?" unanswerable.
*Cost:* the partitions must reconcile to capacity; enforced by constraint, with an explicit
"unallocated remainder" bucket rather than a silent gap.

**ADR-A6 — Every stage gate is a rule row, evaluated by one engine.**
*Decision:* `admission_rules (scope, subject, operator, value, effect, message)` evaluated by
`admission.evaluate_rules(application, stage)`; age limits, document completeness, fee state,
marks cut-off and quota eligibility are all rules.
*Why:* the brief lists 14 configurable rule families. Fourteen bespoke validators is fourteen places
to be inconsistent, and none of them explainable to an admissions officer.
*Cost:* a rule DSL, however small, is a thing to maintain. Kept deliberately non-Turing-complete:
no loops, no user-supplied SQL, a closed operator set.

**ADR-A7 — The offer is the contract, and it expires.**
*Decision:* an approved application produces an `admission_offers` row with an amount, a deadline
and a state. A seat is held only while the offer is live; expiry releases it and promotes the
waiting list.
*Why:* without an expiring offer, a waiting list cannot move, and every seat held by a parent who
stopped answering the phone is a seat the school cannot sell.
*Cost:* a scheduled job, and a policy decision per tenant about grace periods.

**ADR-A8 — Conversion is a saga with a single commit point, not one function.**
*Decision:* student creation, parent account, roll number, class/section/house allocation, ID card
and welcome email run as ordered, individually-retryable steps recorded in
`admission_completion_steps`; the *student record* commits in one transaction, everything after it
is compensable and resumable.
*Why:* `confirm_admission()` today does five things in one function. Add parent-account creation
(which calls Auth), an email (which calls an external provider) and an ID card (which renders a
file), and a single transaction becomes a transaction that can fail on a network timeout after
having created a student.
*Cost:* a step table and a resume path. Bought back immediately: "admission #4012 is stuck at
welcome email" becomes a visible, retryable state instead of a support ticket.

**ADR-A9 — The applicant-facing portal is a separate surface with its own identity.**
*Decision:* applicants authenticate as `user_type = 'applicant'` (IAM M2), see only their own
application, and write through a narrow allow-list of fields.
*Why:* an admission portal is the only part of this ERP a stranger can reach. It gets its own
rate limits, its own RLS, and no access to any tenant table beyond its own row.
*Cost:* a second auth path and a second set of policies.

**ADR-A10 — Documents are verified, not collected.**
*Decision:* per-document state machine `pending → uploaded → under_review → verified | rejected`,
with verifier, timestamp, reason, and a re-upload loop that returns to `uploaded`.
*Why:* the three-state checklist that exists cannot express "we received it and it is wrong", which
is the state that actually generates work.
*Cost:* more rows and a screen; blocked on F4 for the files themselves.

**ADR-A11 — Everything an admission does is audited through the IAM wrapper.**
*Decision:* no new audit table. Admission emits registered events into `withAudit()` (IAM ADR-I8,
built in I-1). `admission_enquiry_history` is migrated into it.
*Why:* two audit trails means two answers to "what happened", and the one nobody maintains is the
one the auditor reads.

**ADR-A12 — Admission never writes to a module it does not own.**
*Decision:* transport, library, hostel and fee-ledger integration happen by emitting a
`student.admitted` event carrying the requirements the applicant declared. Those modules subscribe.
*Why:* transport and library do not exist. Writing speculative foreign keys into them now guarantees
rework; emitting a documented event does not.
*Cost:* the requirement is captured but not fulfilled until those phases land — which is the honest
state, and is shown as such on the completion checklist rather than hidden.

---

## 0.6 Dependencies on work that does not exist

| ID | Missing | Blocks |
|---|---|---|
| **F4** | File storage (buckets, signed URLs, virus scan, quota) | Document upload — **all of M3**. The checklist can track state, but no file can be attached |
| **F5** | Outbound email / SMS / push (+ Indian DLT registration) | Every notification in this set: offer letters, interview calls, payment reminders, the welcome email. Multi-week external lead time |
| **F-PAY** | Payment gateway integration | Online application fee and admission fee. `school_integrations.secrets` is plaintext today (IAM M8) |
| **IAM I-2** | Row-level scope | A counsellor seeing only their assigned applications. Until then any admission user sees every applicant |
| **IAM M2** | `user_type='applicant'`, invitations | The applicant portal and the parent account |
| **Transport** | Module (roadmap phase 8) | Step 22 |
| **Library** | Module (roadmap phase 10) | Step 23 |

**Stated plainly:** of the brief's 26 steps, **two cannot be built in this phase at all** (transport,
library), and **six are gated on foundation work** (online enquiry, document upload, online payment,
parent account, ID card delivery, welcome email). The remaining eighteen are buildable now. §12
sequences around this rather than pretending otherwise.

---

## 0.7 What this set supersedes

| Older | Status |
|---|---|
| `docs/architecture/02-admission.md` | **Superseded.** The 4-stage pipeline becomes the default template's spine; the document is retained as the record of v1 |
| `admission_enquiries.status` check constraint | **Replaced** by `pipeline_stages` (ADR-A1). Existing values migrate to the default template's stage keys |
| `admission_enquiry_history` | **Migrated** into the IAM audit trail (ADR-A11) |
| `admission_documents` / `_enquiry_documents` | **Extended**, not replaced — the master survives, the per-record table gains a real state machine |

---

## 0.8 Document index

| # | Document | Brief deliverable |
|---|---|---|
| 01 | `01-business-requirements.md` | D1 |
| 02 | `02-lifecycle.md` | D2 |
| 03 | `03-navigation.md` | D3 |
| 04 | `04-dashboard.md` | D4 |
| 05 | `05-screens.md` | D5 |
| 06 | `06-ui-layouts.md` | D6 |
| 07 | `07-application-wizard.md` | D7 |
| 08 | `08-data-model.md` | D8 |
| 09 | `09-er-diagram.md` | D9 |
| 10 | `10-folder-structure.md` | D10 |
| 11 | `11-business-rules.md` | D11 |
| 12 | `12-delivery-plan.md` | migrations, phases, effort, acceptance gate |
| 13 | `13-reference-parity.md` | **Audit of the Flutter reference app** — field catalogue, flows, validations, and the gaps 00–12 missed |
| 14 | `14-form-designer.md` | **CKEditor designer, merge fields, templates, versions, print** — absent from 00–12 |
| — | `ux/` | Premium UI/UX set (design system, shell, 27 screen specs, components, interaction patterns) |

> **Read 13 and 14 before implementing.** Documents 00–12 were written from the Next.js repo and the
> brief; they did not account for the Flutter reference at `/Users/mac/Flutter Code /schoolerp`,
> which contains a working form designer, a merge-field system and a six-tab record form that none of
> them mention. §13.2 lists the six capabilities that were missing entirely.

---

## 0.9 Cross-cutting UI contract

Inherited from `docs/architecture/iam/00-README.md` §0.9 rather than restated. Every list screen
ships URL-backed filters and sort, saved views, column control, a bulk bar, import, export, print,
and four distinct states (empty · loading · error · permission-denied). Every detail screen ships a
header with status and primary actions, tabbed sub-routes each with its own URL, a quick-view drawer,
an audit drawer, an activity timeline, notes and attachments. Every destructive or privileged action
names its consequence and takes a reason where it affects another person. Everything is responsive to
360 px, renders light and dark, meets WCAG 2.2 AA, and respects `prefers-reduced-motion`.

Deviations specific to admission are named in `06-ui-layouts.md`, not repeated per screen.

---

## 0.10 Delivery order

Six increments. Full detail, migrations and effort in `12-delivery-plan.md`.

| Phase | Scope | Outcome |
|---|---|---|
| **A-1 Spine** | Pipeline as data · default 26-stage template · lead/application split · class/section FKs + backfill | The model exists; the existing 4 stages run as a template, behaviour unchanged |
| **A-2 Capacity** | Seat matrix · quotas · reservations with expiry · waiting list with rank | **A school can stop over-admitting.** The highest-value gap closes |
| **A-3 Process** | Counselling · campus visits · interviews · entrance test scheduling, marks and merit list · document verification | The stages between enquiry and decision become real work items |
| **A-4 Decision** | Rule engine · approval matrix · offers with expiry · admission fee · conversion saga | Approval stops being one checkbox |
| **A-5 Onboarding** | Parent account · roll number · class/section/house allocation · ID card · welcome email · completion checklist | Step 16→26 |
| **A-6 Reach** | Public enquiry form · applicant portal · online payment · lead import · analytics | The top of the funnel |

**Sequencing rule:** A-1 before everything. A-2 before A-4, because approving admissions without a
seat model is how a school ends up with 68 children in a class of 40.

**Effort:** 104–136 engineer-days for one senior full-stack engineer — §12.7.
