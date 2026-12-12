# 12 — Delivery Plan

> The build order. Documents 01–11 say what the module is; this says what order it gets built in,
> what each migration contains, what it costs, and what "done" means.

---

## 12.1 Reading order

| If you are… | Read |
|---|---|
| Deciding whether to fund this | §12.7 effort · §12.9 risks · §12.10 acceptance gate |
| Writing the first migration | §12.4 A1–A3 · §12.5 cutover |
| Implementing a phase | its row in §12.6, then the module document |
| Reviewing a PR | §12.8 CI guards |

---

## 12.2 Scale

| | Count |
|---|---:|
| Tables — new | 35 |
| Tables — extended | 6 |
| Migrations | 12 (`0022`–`0033`) |
| Screens | 100 (8 built, 11 extended, 81 new) |
| Server actions | ~70 |
| Report definitions | 17 |
| Dashboard widgets | 23 |
| Scheduled jobs | 3 Edge Functions |
| Default seeded stages | 26 + 5 terminal |
| Default seeded rules | 18 |

---

## 12.3 Start these on day one

Three things have lead times longer than the code that depends on them. Starting them when the
phase that needs them begins is how a six-month project becomes nine.

| # | Item | Lead time | Blocks |
|---|---|---|---|
| 1 | **DLT sender + template registration** (Indian carriers) | **3–6 weeks, external** | Every SMS. 16 mandatory notifications. Transactional SMS without it is *silently dropped* by carriers — the system believes it is sending |
| 2 | **Payment gateway onboarding** (Razorpay/PayU + merchant KYC) | 2–4 weeks | Online application and admission fees (A-6) |
| 3 | **F4 file storage** (buckets, signed URLs, virus scan, quota) | 6–8 engineer-days | All of document upload (A-3) |

Item 1 is not an engineering task. It is paperwork that a human must start in week one of A-1, and it
is the single most common reason an Indian school ERP ships with a notification system that does not
notify.

---

## 12.4 Migrations A1 – A12

Files `0022`–`0033`. Each is independently deployable with a stated rollback.

| # | File | Contains | Depends on | Reversible |
|---|---|---|---|---|
| **A1** | `0022_adm_schema.sql` | `create schema adm`; shared helpers (`normalise_phone`, `set_updated_at`); `rule_sets` + `admission_rules`; `lead_sources` seed; grants and default privileges | — | ✅ drop schema |
| **A2** | `0023_adm_pipeline.sql` | `pipelines` · `pipeline_versions` · `pipeline_stages` · `pipeline_transitions`; published-version immutability trigger; `validate_pipeline_graph()`; **seed the default 26-stage template** | A1 | ✅ |
| **A3** | `0024_adm_lead_application.sql` | `leads` (partitioned) · `lead_activities` (partitioned) · `lead_merges` · `applications` + 8 child tables · `application_stage_history`; **migrate `admission_enquiries` → leads/applications**; class-name backfill with a resolution queue | A2 | ⚠️ data migration; re-runnable, old table retained read-only |
| **A4** | `0025_adm_seats.sql` | `seat_capacity` · `seat_quotas` · `seat_allocations` · `waiting_list`; `check_quota_sum()`; `allocate_seat()` · `release_seat()` · `promote_waiting_list()`; seed capacity from `classes.total_capacity` | A3 | ✅ |
| **A5** | `0026_adm_documents.sql` | Extend `admission_documents`; `adm.application_documents` · `document_files` · `document_reviews`; migrate `admission_enquiry_documents` | A3, **F4** | ⚠️ |
| **A6** | `0027_adm_engagement.sql` | `counselling_sessions` · `visit_slots` · `campus_visits`; migrate `admission_enquiry_followups` → `lead_activities` | A3 | ✅ |
| **A7** | `0028_adm_assessment.sql` | `exam_sittings` · `exam_candidates` · `exam_marks` · `interview_panels` · `interview_panelists` · `interviews` · `interview_scores`; **migrate `details->evaluation->marks` → `exam_marks`** | A3 | ⚠️ data migration |
| **A8** | `0029_adm_decisions.sql` | `offers` · approval wiring to IAM M10; `issue_offer()` · `expire_offers()` | A4 | ✅ |
| **A9** | `0030_adm_money.sql` | `admission_payments`; extend `application_fees`; gateway idempotency index; bridge to `fee_receipts` | A8 | ⚠️ |
| **A10** | `0031_adm_completion.sql` | `completion_steps`; `start_completion()` · `run_step()` · `resume()`; **replace `confirm_admission()`** with the saga entry point (old function retained as a shim for one release) | A9 | ⚠️ |
| **A11** | `0032_adm_wizard_rules.sql` | `wizard_steps` · `wizard_fields`; seed the 12-step default; seed the 18-rule default pack; `evaluate_rules()` | A2 | ✅ |
| **A12** | `0033_adm_portal.sql` | Applicant RLS policies; `public_enquiry_submit()` (definer, rate-limited, captcha); portal read policies; `user_type='applicant'` wiring | A3, IAM M2 | ✅ |

**Dependency graph**

```
A1 ─┬─▶ A2 ─┬─▶ A3 ─┬─▶ A4 ─▶ A8 ─▶ A9 ─▶ A10
    │       │       ├─▶ A5   (needs F4)
    │       │       ├─▶ A6
    │       │       ├─▶ A7
    │       │       └─▶ A12  (needs IAM M2)
    │       └─▶ A11
    └─▶ (rule_sets used by A2's stage gates)
```

### The three migrations that will hurt

**A3's class-name backfill.** `admission_enquiries.class_applied` is free text. Matching it to
`classes.id` per session will not fully succeed: "Grade 1", "Grade I", "I", "Std 1" and a typo all
exist in real data. The migration matches exactly, then case-insensitively, then by a normalisation
map, and **reports everything left into a resolution queue** — never guesses. Expect 5–20% unmatched
on a tenant with history. This is the same discipline the IAM set applies to `staff.profile_id`, and
for the same reason: a wrong guess here puts a child in the wrong class.

**A7's marks migration.** Marks live in `details->'evaluation'->'marks'` keyed by *subject name*, and
subject names in that JSON may not match `admission_exam_subjects.subject_name` exactly. Same
approach: match, report, never guess. Unmatched marks are preserved in the JSON and flagged, because
losing an entrance score is losing the basis of a decision.

**A10's replacement of `confirm_admission()`.** The existing function is called from live code and
does five things atomically. The saga does one thing atomically and nine things resumably. The
cutover keeps the old function as a shim that calls `start_completion()`, so nothing breaks on the
day, and the shim is removed once the completion queue has run clean for a phase.

---

## 12.5 Cutover

**The principle: no deploy changes what a user sees until A-2's flag flip.**

| Step | Action | Rollback |
|---|---|---|
| 1 | Deploy A1–A3. New tables populated by migration; the app still reads `admission_enquiries` | Drop `adm` |
| 2 | **Dual-write**: every enquiry/application mutation writes both the old table and the new. A nightly reconciler compares row counts and key fields, reporting drift | Stop dual-writing |
| 3 | Run for one week. Target: zero reconciliation differences | — |
| 4 | Flip reads to `adm.*` behind `adm_v2_enabled`, per tenant, smallest first | Flip back |
| 5 | Two weeks at 100%, then stop writing the old table | — |
| 6 | Retain `admission_enquiries` read-only for one release, then drop | Not reversible; by then it is proven |

**Dual-write plus a reconciler, not a big-bang migration.** The existing module is in production use;
a one-shot cutover of the table that holds every prospective student is not a risk worth taking for a
week of saved effort. This mirrors the shadow-mode approach that de-risked the IAM permission
cutover, and for the same reason: the interesting failures are the ones nobody wrote a fixture for.

---

## 12.6 Phases

| Phase | Migrations | Scope | Exit criterion |
|---|---|---|---|
| **A-1 Spine** | A1–A3, A11 | `adm` schema · pipeline as data · default 26-stage template · lead/application split · class/section FKs + backfill · wizard config · rule engine · dual-write + reconciler | The model exists, the old data is in it, and the app behaves identically. **Nothing looks different — that is the point** |
| **A-2 Capacity** | A4 | Seat matrix · quotas · reservations with expiry · waiting list with rank · auto-promotion · the flag flip | **A school can no longer over-admit.** The highest-value gap closes |
| **A-3 Process** | A5–A7 | Document verification · counselling · campus visits · test sittings, hall tickets, marks, merit · interviews and scoring | The stages between enquiry and decision become real work items with real queues |
| **A-4 Decision** | A8–A9 | Rule engine wired to stage gates · approval matrix · offers with expiry · admission fee · concessions | Approval stops being one checkbox |
| **A-5 Onboarding** | A10 | Completion saga · parent account · roll number · class/section/house · ID card · welcome email · completion checklist | Steps 16–26. The registrar's manual re-entry disappears |
| **A-6 Reach** | A12 | Public enquiry form · applicant portal · online payment · lead import · dashboard · reports | The top of the funnel, and the numbers |

**Sequencing rules.** A-1 before everything — every later table's RLS references `adm` helpers and
every screen reads the stage machine. A-2 before A-4, because approving admissions without a seat
model is how a school ends up with 68 children in a class of 40. A-6 last, because a public form
pointing at an incomplete pipeline generates applications nobody can process.

---

## 12.7 Effort

One senior full-stack engineer, including schema, RLS, server actions, UI, tests and docs.

| Phase | Days | Largest line items |
|---|---:|---|
| **A-1 Spine** | 22–28 | Pipeline engine + editor UI (7) · **lead/application split and backfill (6)** · dual-write + reconciler (3) · wizard config + 12 steps (6) |
| **A-2 Capacity** | 14–18 | Seat engine with concurrency (4) · matrix UI (3) · quotas (3) · waiting list + promotion (4) |
| **A-3 Process** | 24–30 | Document verification + viewer (6) · marks entry + merit (5) · interviews + scoring (4) · counselling and visits (4) · scheduling (3) |
| **A-4 Decision** | 16–20 | Rule engine + builder + tester (7) · approval wiring (3) · offers + expiry job (4) |
| **A-5 Onboarding** | 14–18 | Completion saga (6) · parent account (3) · allocation + balancing (3) · ID card and letters (3) |
| **A-6 Reach** | 14–20 | Portal (6) · public form + builder (4) · gateway (3) · dashboard + reports (5) |
| **Total** | **104–136** | ≈ **5–7 calendar months** at a sustainable pace |

### The three most likely to be underestimated

1. **A-1's lead/application split and backfill (6 days budgeted, plausibly 10).** The code is
   mechanical; the *data* is not. Deciding what an existing `admission_enquiries` row with status
   `application`, no class match, and marks in JSON should become is a judgement call repeated across
   every tenant with history. The resolution queue is the deliverable, not the migration.

2. **A-2's seat engine (4 days budgeted, plausibly 7).** Allocation itself is 40 lines. Getting the
   concurrency right, proving it with a load test, handling expiry-and-promote as a job that can run
   twice without double-promoting, and writing the error messages that make a lost race
   comprehensible to a clerk — that is the week.

3. **A-3's document viewer (6 days budgeted, plausibly 9).** The field-comparison panel (§6.5) is the
   feature that makes verification fast, and it needs per-document-type field mapping, tolerant
   comparison (dates in four formats, names with initials), and a UI that stays usable when the
   comparison is wrong.

**Excluded:** F4 (6–8 d), F5 (8–12 d + DLT lead time), payment gateway onboarding. These are
prerequisites, not part of the estimate.

---

## 12.8 CI guards

Extends the four guards built in IAM I-1 (`scripts/ci/`, `npm run ci`).

| Guard | Script | Catches |
|---|---|---|
| **G1** smoke | existing | 5xx and poisoned bodies on every new admission route, for four roles |
| **G2** boundaries | existing | Zod schemas in `'use server'`; values from `'use client'` |
| **G4** audit coverage | existing | An admission mutation with no registered audit event |
| **G5** permission contract | existing | `iam.can()` vs `can()` on the new `admission.*` resources |
| **G6** RLS presence | existing | Any `adm.*` table without RLS and a policy |
| **G8** pipeline graph | new — `admission-pipeline-check.mjs` | Every seeded template: one start, ≥1 terminal, every stage reachable and escapable, no unknown effect type, no orphan |
| **G9** seat concurrency | new — load test in CI | 50 concurrent allocations against 10 seats produce exactly 10 allocations and 40 waiting-list entries. **Zero over-allocation** |
| **G10** rule vocabulary | new | Every `admission_rules.subject` is in the closed list (§11.14) |

G9 is the one that matters most. Invariant I-2 is the module's central promise, it is enforced by a
partial unique index, and an index that is quietly dropped by a later migration fails silently and
catastrophically. A load test asserts the *behaviour*, not the index.

---

## 12.9 Risk register

| # | Risk | Likelihood | Impact | Mitigation |
|---|---|:--:|:--:|---|
| R1 | Class-name backfill mis-maps applications | **High** | **Critical** | Never guess; resolution queue; per-tenant sign-off before the flag flip |
| R2 | Seat over-allocation under concurrency | Med | **Critical** | Reservation rows + partial unique index + `for update`; G9 |
| R3 | DLT registration not started early; A-5/A-6 slip a month | **High** | High | §12.3 — start in week 1 |
| R4 | Configurable pipeline mis-configured by a tenant, stranding applications | Med | High | Publish-time graph validation (§6.7); G8; versions pinned |
| R5 | The 26-stage default overwhelms a small school | **High** | Med | Ship a **simple 8-stage template** as well, and default new tenants to it. The 26-stage template is the *maximum*, not the recommendation |
| R6 | Scope cut mid-phase; half a lifecycle in production | Med | High | Phase boundaries are usable products. Cut a phase, never half a phase |
| R7 | F4 slips; A-3 blocked | Med | High | A-3's non-document work (counselling, visits, tests, interviews) is independent; sequence documents last within the phase |
| R8 | Marks migration loses entrance scores | Low | **Critical** | Match, report, never guess; original JSON retained |
| R9 | Dual-write drift goes unnoticed | Med | High | Nightly reconciler with a hard alert; the flag flip is gated on zero drift for a week |
| R10 | Rule engine grows into a query language | Med | Med | Closed subject and operator vocabulary; G10; adding a subject needs an ADR |
| R11 | Applicant portal becomes an attack surface | Med | High | ADR-A9: own auth, own RLS, own rate limits, definer function for anonymous writes, no tenant table reachable |
| R12 | Payment webhook processed twice | Med | High | `uq_payment_gateway` — a correctness property, not a configuration |

R1, R2 and R8 are the three that produce a **silently wrong** result. They get the review time.

---

## 12.10 Acceptance gate

Demonstrated, with the test named — not "implemented".

**Correctness**
- [ ] 50 concurrent allocations against 10 seats yield exactly 10 allocations, 40 waiting-list rows, zero over-allocation. *(G9)*
- [ ] Σ quota seats > class capacity is rejected by the database. *(trigger test)*
- [ ] An application cannot hold two live seats, nor two live offers. *(partial unique index tests)*
- [ ] A transition not present in the application's pinned pipeline version is refused.
- [ ] Publishing a pipeline that strands live applications is blocked, and the message names the count.
- [ ] Editing a live pipeline creates version N+1; in-flight applications keep the old rules.
- [ ] Every `adm.*` table has RLS with ≥1 policy. *(G6)*
- [ ] Every admission mutation is audited with a registered event. *(G4)*
- [ ] Every gated admission route returns 200/403/404 — never 500 — for four roles. *(G1)*

**Migration**
- [ ] Dual-write reconciler reports zero differences for seven consecutive days.
- [ ] Every unmatched class name and unmatched exam subject is listed for human resolution; none guessed.
- [ ] No entrance mark is lost: pre- and post-migration counts match, with the original JSON retained.
- [ ] `confirm_admission()` shim produces a completion saga indistinguishable from the direct path.

**Lifecycle**
- [ ] All 26 default stages, and every transition in §2.4, are exercisable end to end on a seeded tenant.
- [ ] Offer expiry releases the seat and promotes waiting-list rank 1 within one job cycle, audited.
- [ ] A rejected document returns only that document to the applicant; verified ones stay verified.
- [ ] A failed saga step is retried ×3, then surfaced in the failed queue — never silently stuck.
- [ ] An admission reversal from `completed` requires principal approval and writes a critical audit event.
- [ ] Duplicate detection surfaces ≥ 90% of seeded true duplicates and proposes sibling links for shared parent phones.

**Rules**
- [ ] Every one of the 18 default rules fires on a fixture that should trip it.
- [ ] `effect: warn` and `require_approval` do not block; `block` does.
- [ ] The rule tester reports how many open applications a change would newly block, before publish.
- [ ] Every `subject` is in the closed vocabulary. *(G10)*

**Performance**
- [ ] Pipeline board at 50,000 applications: p95 < 800 ms.
- [ ] Application list with filters at 50,000: p95 < 500 ms.
- [ ] Dashboard shell < 1 s; each widget < 2 s; 400 concurrent loads p95 < 2 s.
- [ ] Seat matrix p95 < 300 ms.
- [ ] Verification queue p95 < 400 ms.
- [ ] Marks entry saves a row in < 200 ms and never loses a keystroke on a dropped connection.

**Product**
- [ ] A walk-in enquiry is captured in under 4 minutes with ≤ 6 required fields.
- [ ] The 12-step wizard is completable on a 360 px phone, resumable across devices.
- [ ] A school adds, removes and reorders a stage with no deploy and no effect on in-flight records.
- [ ] Every list screen meets the §0.9 UI contract.
- [ ] Every rejection and every override carries a reason, visible in the timeline with the rule that applied.

---

## 12.11 What is deliberately not built

| Not built | Why | Where it goes |
|---|---|---|
| Transport route allocation | Module does not exist | Roadmap phase 8; admission emits the requirement (ADR-A12) |
| Library membership | Module does not exist | Roadmap phase 10; same |
| Hostel room allocation | Module does not exist | Same |
| Fee ledger, instalments, dues | Fees module owns it | Admission collects two fees and bridges to `fee_receipts` |
| Attendance from day one | Attendance module | — |
| Student profile management | SIS | Admission creates the record and stops |
| Custom report builder | IAM M16 FE-2 | Definitions only |
| WhatsApp channel | Needs F5 and a BSP contract | FE-2 |
| Lead scoring model | Needs a season of data | FE-1 |
| Aadhaar / DigiLocker verification | Regulatory + vendor dependency | FE-6 |

---

## 12.12 Open decisions

Four things this set does not decide, because they are the customer's call:

1. **Which default template a new tenant gets** — the 26-stage full lifecycle or the 8-stage simple
   one. Recommendation: **simple by default** (R5). A school that needs the full process will ask;
   a school given 26 stages on day one will abandon the module.
2. **Whether a school may admit over capacity at all**, or only with approval. Modelled as
   `require_approval`; some schools will want a hard block.
3. **Refund slabs on withdrawal after payment** — legally varies by state and by the school's own
   published policy. Modelled as configurable slabs with no default.
4. **Whether the applicant portal is included in the base plan or is a paid add-on.** It is the
   highest-visibility feature and the one with the most support cost; that is a pricing decision, and
   the subscription plan model (`subscription_plans.modules`) already supports gating it.
