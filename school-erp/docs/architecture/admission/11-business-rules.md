# D11 — Business Rules

> Every rule here is a row in `adm.admission_rules`, evaluated by one engine (ADR-A6). Nothing below
> is a code branch. A school changes a rule in a settings screen and tests it against a real record
> before publishing.
>
> The **invariants** in `01-business-requirements.md` §3 are the exception: those are not
> configurable, because violating them corrupts data rather than policy.

---

## 11.1 The rule model

```
rule = (subject, operator, value, scope, effect, message, severity)
```

| Part | Meaning |
|---|---|
| `subject` | What is being tested — from a **closed vocabulary** (§11.14) |
| `operator` | `eq · neq · gt · gte · lt · lte · between · in · not_in · exists · not_exists · matches` |
| `value` | JSONB — scalar, array or range |
| `scope` | `class_ids[]` and `quota_codes[]`. Empty = applies to everything |
| `effect` | `block · warn · require_approval · allow` |
| `message` | What the user sees. Written as a sentence with a fix |
| `severity` | `info · warn · error` — drives presentation, not enforcement |

**`effect` is what makes this usable.** Most rule engines offer only allow/deny, so schools turn
rules off entirely the first time reality does not fit. Four effects mean a school can say "flag it",
"escalate it to the principal", or "let it through" without abandoning the rule.

Rules group into `rule_sets` with an `all`/`any` combinator, and a set is attached to a stage entry,
a stage exit, or a transition guard.

---

## 11.2 Age rules

The most-argued rules in Indian admissions, and the ones most often wrong in an ERP because age is
computed against the wrong date.

| Rule | Subject | Default | Notes |
|---|---|---|---|
| Minimum age | `age_months_at_cutoff` | Per class | Nursery 36m, LKG 48m, UKG 60m, Grade I 70m |
| Maximum age | `age_months_at_cutoff` | Per class | Typically min + 18m |
| **Cut-off date** | — | 1 April (session start) | *Not* the application date, *not* today. This is the single most common implementation error |
| Relaxation — sibling | `age_months_at_cutoff` | ±3 months | `effect: require_approval` |
| Relaxation — staff ward | | ±3 months | `require_approval` |
| Relaxation — RTE | | ±6 months | Statutory in several states |
| Relaxation — disability | | ±12 months | `require_approval` |
| Relaxation — transfer-in | | ±6 months | A child moving mid-schooling |
| Hard ceiling | | +24 months over max | `effect: block` — beyond this it is a different class |

```
subject: age_months_at_cutoff
operator: between
value: [70, 88]
scope: { class_ids: [<Grade I>] }
effect: block
message: "Grade I needs a child aged 5y10m–7y4m on 1 April 2026.
          Aarav will be 5y2m. Apply for UKG instead, or request an age relaxation."
```

The message names the child, the computed age, the required band, the cut-off date and both fixes.
"Invalid date of birth" is not a rule message.

**Configurable per board.** CBSE, ICSE and each state board differ, and a school affiliated to one
sometimes admits under another's rules for a transfer.

---

## 11.3 Class-wise rules

| Rule | Subject | Effect |
|---|---|---|
| Class open for admission | `class.admission_open` | `block` |
| Within the admission window | `today` between `opens_on`/`closes_on` | `block` |
| Entrance test required | `class.requires_test` | Adds the stage |
| Interview required | `class.requires_interview` | Adds the stage |
| Minimum prior percentage | `previous.percentage` | `block` or `require_approval` |
| Stream eligibility (XI) | `previous.percentage` per stream | Science 60%, Commerce 50%, Arts 40% |
| Subject prerequisites (XI) | `previous.subjects` contains | `block` |
| Medium of instruction | `previous.medium` | `warn` — a child from a different medium is a decision, not a rejection |
| Required documents | per class | `block` at verification exit |
| Application fee | per class | `block` at test entry |

---

## 11.4 Quota and reservation (ADR-A5)

Quota is a **partition of capacity**, not an attribute of the applicant.

| Quota | Typical | Statutory | Eligibility rule |
|---|---:|:--:|---|
| `general` | remainder | — | — |
| `rte` | 25% of entry class | ✅ | Income ≤ ceiling · residence within neighbourhood radius · category · income certificate verified |
| `management` | 10–15% | — | No eligibility rule; approval route instead |
| `staff` | 3–5% | — | Parent is active staff, verified against `public.staff` |
| `sibling` | 5–10% | — | Sibling is an active student, **verified** — the flag on `application_siblings` gates the claim |
| `alumni` | 2–5% | — | Parent verified as alumni |
| `sports` | 2–5% | — | Certificate at state level or above |
| `ews` | per state | ✅ | Income ceiling + certificate |
| `defence` / `single_girl_child` / `differently_abled` | varies | varies | Certificate-based |

**Rules that govern quotas themselves:**

- Σ quota seats ≤ class capacity (invariant I-3, enforced by trigger).
- **RTE applies only to the entry class** by default (Nursery or Grade I), which is what the statute
  says and what most ERPs get wrong by applying it to every class.
- Unfilled quota seats **overflow** to a configured quota on a configured date
  (`allow_overflow_to`, `overflow_on`) — how a school legitimately recovers unclaimed management
  seats in February. Statutory quotas default to no overflow.
- An applicant claims **one** quota. Eligible for two, they claim the one with the better odds, and
  the UI shows the waiting-list depth of each so that choice is informed.
- A failed quota claim does not reject the application: it falls back to `general` with a warning,
  because a family that wrongly believed they qualified for RTE still wants the seat.

---

## 11.5 Priority rules

Applied when ranking a waiting list or breaking a merit tie. Weighted and ordered, both configurable:

| Priority | Default weight | Notes |
|---|---:|---|
| Sibling studying here | 100 | Verified only |
| Staff ward | 90 | Verified against `staff` |
| Alumni parent | 60 | |
| Distance from school | 40 | Band, not raw km; requires geocoding |
| Entrance test score | 80 | Normalised to 100 |
| Interview score | 50 | |
| Prior academic percentage | 30 | |
| Application date | 10 | The final tie-break — first come, first served, and it is *last* deliberately |
| Girl child | configurable | Off by default; some schools and some states require it |

Ties broken by, in order: composite score → application timestamp → a **deterministic hash of the
application id**. Never `random()` — a waiting list that reorders itself on every page load destroys
trust irrecoverably, and a parent screenshotting rank 4 and seeing rank 6 an hour later is a
complaint that cannot be answered.

---

## 11.6 Merit and cut-off rules

| Rule | Default | Configurable |
|---|---|---|
| Composite formula | `test 60% + interview 30% + prior 10%` | Weights per class |
| Test cut-off | 40% | Per class, per quota |
| Subject-wise minimum | none | e.g. Maths ≥ 33% |
| Interview minimum | 2.5/5 | Per class |
| Below-cut-off admission | `require_approval` | Principal |
| Absent candidates | Rejected or rescheduled | Per sitting |
| Publication | Manual | Auto on marks-complete, optionally |
| Rank scope | Per (class, quota) | Or class-wide |

**Cut-offs are stored per sitting**, not globally, so a second sitting for late applicants can have
its own — and the merit list records which cut-off applied when it was published. Re-deriving last
month's cut-off from today's setting is how a rejection becomes indefensible.

---

## 11.7 Document rules

| Rule | Configuration |
|---|---|
| Mandatory per class | `admission_documents.class_names[]` (existing) |
| Mandatory per quota | `quota_codes[]` — income certificate only for RTE/EWS |
| Accepted formats / max size | Per type |
| Original required | Per type — physical sighting recorded separately from the file |
| Expiry | Per type; e.g. a caste certificate valid 12 months |
| Re-upload limit | 3 attempts, then escalate to a human |
| Waiver | `require_approval`; reason mandatory |
| Verification SLA | 72 h, configurable |
| Field comparison | `verify_fields[]` — which form fields to auto-compare (§6.5) |
| Retention | Per type; TC and birth certificate permanent |

**A rejected document blocks only itself.** The application returns to document collection, but
already-verified documents stay verified (§2.4).

---

## 11.8 Payment rules

| Rule | Default | Configurable |
|---|---|---|
| Application fee | Per class | Amount, waivable |
| Application fee refundable | No | |
| Application fee gates | Test entry | Or submission, or nothing |
| Admission fee | Per class + quota | RTE typically zero |
| Part payment | Off | Minimum % if on |
| Payment deadline | = offer deadline | |
| Late payment grace | 0 days | `require_approval` beyond |
| Concession at admission | `require_approval` | Threshold-driven (§2.9) |
| Modes accepted | Cash, cheque, DD, card, UPI, netbanking, gateway | |
| Cheque clearance | Provisional until cleared; seat held, not confirmed | |
| Refund on withdrawal | Slab by date | Raised as a fees-module task; admission never edits the payment (I-10) |
| Gateway idempotency | On `gateway_payment_id` | Not configurable — it is a correctness property |

**Cheque payments hold, they do not confirm.** A seat released because a cheque bounced three weeks
after the child started attending is a situation no school recovers from gracefully.

---

## 11.9 Approval rules

Full matrix in `02-lifecycle.md` §2.9. Configuration surface:

| Configurable | Notes |
|---|---|
| Which decisions need approval | Any transition may carry `requires_approval_rule_id` |
| Approver roles per decision | Resolved at request time, never frozen |
| Serial or parallel | Serial default |
| Threshold-driven routes | Concession > X% adds the principal |
| SLA and escalation | Escalates up the IAM M5 reporting line |
| Delegation | IAM M10 — time-boxed, never a role copy |
| Self-approval | Forbidden (IAM M4 SoD). Not configurable |
| Reason requirement | Per decision; mandatory for every rejection and every override |

---

## 11.10 Seat and capacity rules

| Rule | Default | Notes |
|---|---|---|
| Class capacity | From `classes.total_capacity` | |
| Section capacity | From `sections.capacity` | |
| Reserved buffer | 0 | Seats withheld from allocation (management discretion) |
| Over-capacity admission | `require_approval` | Principal → Trustee |
| Seat hold duration | 168 h (7 days) | Per class |
| Offer response window | 7 days | Per class, per quota |
| Waiting list depth | Unlimited | Or capped, with a message |
| Auto-promotion | On | The rule that makes waiting lists work (A-10) |
| Manual promotion | `require_approval` + reason | Out-of-rank promotion is visible, always |
| Capacity reduction below allocations | Warn, allow, never evict | EC-5 |
| Section balance | Even by headcount | Or by gender ratio, or by merit spread |
| House balance | Sibling follows sibling, then even | |

---

## 11.11 SLA rules

| Stage | Default | Breach at 1× | Breach at 2× |
|---|---:|---|---|
| Lead | 24 h | Notify owner | Notify manager |
| Enquiry (online) | 24 h | Notify owner | Notify manager |
| Enquiry (walk-in) | 48 h | Notify owner | Notify manager |
| Follow-up | 72 h | Amber | Red + manager |
| Counselling | 120 h | Amber | Red |
| Campus visit | 168 h | Amber | Red |
| Document collection | 120 h | Remind applicant | Notify owner |
| Verification | 72 h | Notify verifier | Notify head |
| Seat allocation | 24 h | Notify head | Notify principal |
| Approval | 48 h | Notify approver | Escalate |
| Fee collection | offer deadline | Reminder | Lapse |
| Onboarding steps | 24 h each | Notify registrar | Notify head |

**SLA pauses when the ball is in the applicant's court** — awaiting documents, awaiting payment.
Otherwise a counsellor is measured on a parent's holiday, and the metric becomes noise everyone
ignores.

---

## 11.12 Data quality rules

| Rule | Effect |
|---|---|
| Duplicate score ≥ 60 | `block` with candidates |
| Duplicate score 30–59 | `warn` |
| Same parent phone, different child | Propose a **sibling link**, not a duplicate |
| Phone format | E.164 after normalisation; `block` on invalid |
| Pincode | 6 digits, not starting 0; `block` |
| Email | Deliverable syntax; `warn` on a known-typo domain (`gmial.com`) |
| Name = parent name | `warn` — usually an autofill error (EC-14) |
| DOB in the future | `block` |
| DOB > 25 years ago | `warn` |
| Last class > class applied for | `warn` — repeats happen |
| Emergency contact = primary contact | `block` |
| Aadhaar already on another live application | `block` |

---

## 11.13 Notification rules

| Configurable | Not configurable |
|---|---|
| Channel per event (email/SMS/WhatsApp/push) | The 16 mandatory events (§2.6) |
| Template content and language | That a rejection carries its reason |
| Quiet hours | Transactional/OTP delivery |
| Digest frequency for staff | |
| Reminder cadence before deadlines | |
| Sender identity (DLT-registered) | DLT registration itself — carrier requirement |

---

## 11.14 The subject vocabulary

The closed list the rule engine can test. Adding one is a code change *and* an ADR — which is the
point: an open subject list is a query language, and a query language in a settings screen is an
injection surface.

```
Applicant     age_months_at_cutoff · age_years · gender · social_category · religion
              nationality · has_disability · distance_km · pincode

Application   class_id · session_id · quota_code · source_id · applied_via
              submitted_at · days_in_stage · stage_key · is_draft

Family        parent_annual_income · parent_is_staff · parent_is_alumni
              sibling_verified · sibling_count · guardian_present

Academic      previous.percentage · previous.board · previous.medium
              previous.class · previous.subjects

Assessment    exam.percent · exam.subject_percent · exam.rank · exam.attendance
              interview.score · interview.recommendation · merit.composite

Documents     documents.mandatory_uploaded · documents.mandatory_verified
              documents.rejected_count · documents.expired_count

Money         fee.application_paid · fee.admission_paid · fee.balance
              fee.concession_percent

Seats         seat.available_in_quota · seat.class_fill_percent
              waiting_list.depth · waiting_list.rank

Time          today · session.opens_on · session.closes_on · offer.respond_by
              days_until_close
```

---

## 11.15 Default rule pack

Seeded on tenant creation so a new school is usable immediately, and editable from minute one.

| # | Rule | Effect |
|---:|---|---|
| 1 | Age within the class band at the 1 April cut-off | `block` |
| 2 | Age relaxation ≤ 3 months for verified siblings | `require_approval` |
| 3 | Class must be open and within the window | `block` |
| 4 | All mandatory documents verified before seat allocation | `block` |
| 5 | Application fee paid before the entrance test | `block` |
| 6 | Test score ≥ 40% to proceed to interview | `block` |
| 7 | Below-cut-off admission | `require_approval` |
| 8 | Sibling quota requires a verified sibling | `block` |
| 9 | Staff quota requires verified active staff | `block` |
| 10 | RTE requires an income certificate and residence proof | `block` |
| 11 | RTE only in the entry class | `block` |
| 12 | Admission fee paid before student creation | `block` |
| 13 | Concession > 25% | `require_approval` |
| 14 | Over-capacity admission | `require_approval` |
| 15 | Duplicate score ≥ 60 | `block` |
| 16 | Emergency contact ≠ primary contact | `block` |
| 17 | Offer expires 7 days after issue | automatic |
| 18 | Seat hold expires 7 days after allocation | automatic |

---

## 11.16 Rule testing

A rule that cannot be tested before publishing will be published wrong. `/admission/settings/rules/test`
takes a rule (or set) and a real application, and shows:

- the subject's resolved value on that record (`age_months_at_cutoff = 62`)
- pass or fail, and why (`62 not between 70 and 88`)
- the message the user would see
- how many **currently open applications** the rule would newly block

That last line is the one that prevents an accident: publishing a stricter age rule in February and
discovering it has blocked 40 in-flight applications is a bad afternoon. The rule editor says so
before publish, in the same way the pipeline editor refuses to strand applications in a deleted
stage (§6.7).

---

## 11.17 Precedence

When rules conflict:

1. **Invariants win.** Nothing configurable overrides §3.
2. **`block` beats `require_approval` beats `warn` beats `allow`** — the strictest applicable effect
   applies.
3. **More specific scope wins**: a rule scoped to (class + quota) beats one scoped to class, which
   beats an unscoped one.
4. Among equally specific rules, **lower `sort_order` wins**.
5. An inactive rule never applies, and its deactivation is audited.

Every evaluation records which rule produced the outcome, so the timeline can say *"Blocked by
'Grade I age band' — 62 months, requires 70–88"* rather than "not eligible". That single sentence is
the difference between an admission officer who trusts the system and one who works around it.
