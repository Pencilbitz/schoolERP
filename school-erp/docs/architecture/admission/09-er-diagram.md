# D9 — Entity Relationship Diagram

---

## 9.1 The spine

Five entities carry the module. Everything else hangs off one of them.

```
                        ┌──────────────────┐
                        │  public.schools  │   tenancy root — every table keys on it
                        └────────┬─────────┘
                                 │
      ┌──────────────────────────┼──────────────────────────┐
      ▼                          ▼                          ▼
┌───────────┐            ┌───────────────┐        ┌────────────────────┐
│ adm.leads │            │public.academic│        │  adm.pipelines     │
│           │            │   _sessions   │        │  + versions        │
│ a person  │            └───────┬───────┘        │  + stages          │
│ who might │                    │                │  + transitions     │
│  apply    │            ┌───────▼───────┐        └─────────┬──────────┘
└─────┬─────┘            │public.classes │                  │
      │ 1:N              │  + sections   │                  │ pinned
      │                  └───────┬───────┘                  │ version
      ▼                          │                          │
┌─────────────────────────────────────────────────────────────────────┐
│                      adm.applications                               │
│   lead_id · class_id · section_id · session_id                      │
│   pipeline_version_id · stage_id · quota_code · status              │
│   student_id (set once, at completion)                              │
└──┬────┬────┬────┬────┬────┬────┬────┬────┬────┬────┬────┬───────────┘
   │    │    │    │    │    │    │    │    │    │    │    │
   │    │    │    │    │    │    │    │    │    │    │    └─▶ completion_steps
   │    │    │    │    │    │    │    │    │    │    └──────▶ amendments
   │    │    │    │    │    │    │    │    │    └───────────▶ stage_history
   │    │    │    │    │    │    │    │    └────────────────▶ admission_payments
   │    │    │    │    │    │    │    └─────────────────────▶ offers
   │    │    │    │    │    │    └──────────────────────────▶ seat_allocations
   │    │    │    │    │    └─────────────────────────────  ▶ interviews
   │    │    │    │    └───────────────────────────────────▶ exam_candidates
   │    │    │    └────────────────────────────────────────▶ application_documents
   │    │    └─────────────────────────────────────────────▶ requirements / siblings
   │    └──────────────────────────────────────────────────▶ academics / medical / addresses
   └───────────────────────────────────────────────────────▶ application_parties
                                     │
                                     ▼  on completion
                            ┌──────────────────┐
                            │ public.students  │  ─── the module's output
                            └────────┬─────────┘
                                     │
                            ┌────────▼─────────┐
                            │ public.profiles  │  parent account (IAM M2 invitation)
                            └──────────────────┘
```

---

## 9.2 Relationships in full

| Parent | Child | Cardinality | On delete | Why |
|---|---|---|---|---|
| `schools` | every `adm.*` table | 1:N | cascade | Tenancy |
| `leads` | `applications` | 1:N | set null | **One lead, many applications** — two siblings, or one child re-applying next year. The lead survives the application |
| `leads` | `lead_activities` | 1:N | cascade | Activities have no life of their own |
| `leads` | `leads` (`merged_into_id`) | 1:1 | set null | Merge preserves the loser as a tombstone |
| `lead_sources` | `leads` | 1:N | set null | Deleting a source must not delete leads |
| `academic_sessions` | `applications` | 1:N | restrict | **Restrict, not cascade.** Deleting a session with applications is always a mistake |
| `classes` | `applications` | 1:N | restrict | Same |
| `sections` | `applications` | 1:N | set null | Section allocation is reversible |
| `houses` | `applications` | 1:N | set null | Same |
| `pipeline_versions` | `applications` | 1:N | restrict | An application's rules cannot be deleted out from under it |
| `pipeline_versions` | `pipeline_stages` | 1:N | cascade | Stages belong to a version |
| `pipeline_stages` | `pipeline_transitions` | 1:N ×2 | cascade | From and to |
| `pipeline_stages` | `applications` | 1:N | restrict | Cannot delete a stage holding live records (EC-11) |
| `applications` | `application_parties` | 1:N | cascade | Parents/guardians belong to the application |
| `applications` | `application_addresses` | 1:2 | cascade | Permanent + current |
| `applications` | `application_academics` | 1:N | cascade | |
| `applications` | `application_medical` | 1:1 | cascade | |
| `applications` | `application_siblings` | 1:N | cascade | |
| `applications` | `application_requirements` | 1:N | cascade | Transport/hostel/library |
| `applications` | `application_documents` | 1:N | cascade | |
| `application_documents` | `document_files` | 1:N | cascade | Versions of the same document |
| `application_documents` | `document_reviews` | 1:N | cascade | Append-only decision history |
| `applications` | `exam_candidates` | 1:N | cascade | One per sitting attempted |
| `exam_candidates` | `exam_marks` | 1:N | cascade | One per subject |
| `applications` | `interviews` | 1:N | cascade | Reschedules are new rows |
| `interviews` | `interview_scores` | 1:N | cascade | One per panelist |
| `seat_capacity` | `seat_quotas` | 1:N | cascade | Capacity partition |
| `seat_capacity` | `seat_allocations` | 1:N | cascade | |
| `applications` | `seat_allocations` | 1:N, **one live** | cascade | History of holds; `uq_allocation_live_application` |
| `applications` | `waiting_list` | 1:N, one per bucket | cascade | |
| `applications` | `offers` | 1:N, **one live** | cascade | Re-offers after a lapse are new rows |
| `offers` | `admission_payments` | 1:N | set null | Payment survives offer withdrawal |
| `admission_payments` | `admission_payments` (`refund_of_id`) | 1:N | — | I-10: refunds are rows |
| `fee_receipts` | `admission_payments` | 1:1 | set null | Bridge to the fees module |
| `applications` | `completion_steps` | 1:N | cascade | The saga |
| `applications` | `students` | **1:1** | set null | `uq_application_student`. The output |
| `students` | `application_siblings` | 1:N | set null | Sibling verification against real students |
| `rule_sets` | `admission_rules` | 1:N | cascade | |
| `rule_sets` | `pipeline_stages` / `_transitions` | 1:N | set null | Entry, exit, guard |
| `profiles` | almost everything (`*_by`) | 1:N | set null | **Never cascade.** An actor leaving must not delete the record of what they did |

---

## 9.3 The seven relationships worth arguing about

**1. `leads 1:N applications`, not 1:1.**
The current model has one row for both. Splitting them is what makes a sibling enquiry cheap (one
lead, two applications, parent details typed once) and what makes "we spoke to this family three
times last year" visible when they come back. The cost is a conversion step; the benefit is that the
top of the funnel and the middle stop fighting over one row's status column.

**2. `applications N:1 pipeline_versions` with `on delete restrict`.**
This is the relationship that makes a configurable workflow safe. An application holds its rules.
A school reordering stages in March cannot change what the 312 in-flight applications are running.

**3. `applications 1:N seat_allocations` with a partial unique on live states.**
Not 1:1, because an application may hold a seat, lapse, and be re-allocated after a promotion — that
is three rows and one history. The partial unique index is what prevents two of them being live at
once, and is the enforcement point for invariant I-4.

**4. `applications 1:1 students`, enforced by a partial unique index rather than a shared PK.**
A shared primary key would be tidier but wrong: a student can exist without an application (bulk
import, legacy migration, transfer-in), and an application usually never becomes a student.

**5. `application_parties` is one table with a `role`, not `father`/`mother`/`guardian` columns.**
Because the fourth case always arrives — a grandparent, an uncle, two guardians after a separation,
an emergency contact who is none of the above. Columns force a schema change per family structure;
rows do not. The partial unique index on `(application_id, role)` for `father`/`mother` keeps the
common case sane.

**6. `document_reviews` is append-only and separate from `application_documents`.**
The document holds current state; reviews hold every decision ever made. A certificate rejected
twice and then accepted is three rows, which is precisely what a dispute needs and what an
overwritten status column destroys.

**7. `exam_marks` is a table keyed by `(candidate, subject)`.**
Replacing `details->'evaluation'->'marks'`. This is what makes a merit list, a rank, a cut-off and a
subject-wise analysis ordinary SQL instead of JSON gymnastics.

---

## 9.4 Cross-module boundaries

```
   ADMISSION                     │  OTHER MODULES
─────────────────────────────────┼──────────────────────────────────────
   applications ────────────────▶│  students          (creates, 1:1)
   application_parties ─────────▶│  profiles          (invites parent)
   admission_payments ──────────▶│  fee_receipts      (bridges to Fees)
   applications.class_id ───────▶│  classes           (reads)
   applications.section_id ─────▶│  sections          (reads, writes at allocation)
   applications.house_id ───────▶│  houses            (reads, writes at allocation)
   application_requirements ────▶│  Transport         ⛔ event only (ADR-A12)
   application_requirements ────▶│  Library           ⛔ event only
   every mutation ──────────────▶│  iam.audit_log     (ADR-A11)
   every permission check ──────▶│  iam.can()
   every notification ──────────▶│  notification outbox  ⛔ blocked on F5
   every report ────────────────▶│  IAM M16 report engine
   every dashboard tile ────────▶│  IAM M17 widget framework
```

**Admission writes to exactly three tables it does not own**: `students` (it creates them),
`profiles` (via the IAM invitation API, not directly), and `fee_receipts` (via the fees module's
function). Everything else is a read or an event. That boundary is what lets Transport and Library
arrive later without touching this module.

---

## 9.5 Mermaid ER

```mermaid
erDiagram
    SCHOOLS ||--o{ LEADS : has
    SCHOOLS ||--o{ APPLICATIONS : has
    SCHOOLS ||--o{ PIPELINES : has

    PIPELINES ||--o{ PIPELINE_VERSIONS : "versioned as"
    PIPELINE_VERSIONS ||--o{ PIPELINE_STAGES : contains
    PIPELINE_STAGES ||--o{ PIPELINE_TRANSITIONS : "from/to"
    PIPELINE_VERSIONS ||--o{ APPLICATIONS : "pinned by"

    LEAD_SOURCES ||--o{ LEADS : attributes
    LEADS ||--o{ LEAD_ACTIVITIES : logs
    LEADS ||--o{ APPLICATIONS : "converts to"

    ACADEMIC_SESSIONS ||--o{ APPLICATIONS : "applies in"
    CLASSES ||--o{ APPLICATIONS : "applies to"
    SECTIONS |o--o{ APPLICATIONS : "allocated to"
    HOUSES   |o--o{ APPLICATIONS : "allocated to"

    APPLICATIONS ||--o{ APPLICATION_PARTIES : has
    APPLICATIONS ||--o{ APPLICATION_ADDRESSES : has
    APPLICATIONS ||--o{ APPLICATION_ACADEMICS : has
    APPLICATIONS ||--|| APPLICATION_MEDICAL : has
    APPLICATIONS ||--o{ APPLICATION_SIBLINGS : has
    APPLICATIONS ||--o{ APPLICATION_REQUIREMENTS : declares
    APPLICATIONS ||--o{ APPLICATION_STAGE_HISTORY : records
    APPLICATIONS ||--o{ APPLICATION_AMENDMENTS : requests

    APPLICATIONS ||--o{ APPLICATION_DOCUMENTS : requires
    DOCUMENT_TYPES ||--o{ APPLICATION_DOCUMENTS : "instantiated from"
    APPLICATION_DOCUMENTS ||--o{ DOCUMENT_FILES : "versioned as"
    APPLICATION_DOCUMENTS ||--o{ DOCUMENT_REVIEWS : "decided by"

    EXAM_SITTINGS ||--o{ EXAM_CANDIDATES : seats
    APPLICATIONS ||--o{ EXAM_CANDIDATES : sits
    EXAM_CANDIDATES ||--o{ EXAM_MARKS : scores
    EXAM_SUBJECTS ||--o{ EXAM_MARKS : "scored in"

    INTERVIEW_PANELS ||--o{ INTERVIEWS : conducts
    APPLICATIONS ||--o{ INTERVIEWS : attends
    INTERVIEWS ||--o{ INTERVIEW_SCORES : "scored by"

    SEAT_CAPACITY ||--o{ SEAT_QUOTAS : "partitioned into"
    SEAT_CAPACITY ||--o{ SEAT_ALLOCATIONS : allocates
    APPLICATIONS ||--o{ SEAT_ALLOCATIONS : holds
    SEAT_CAPACITY ||--o{ WAITING_LIST : queues
    APPLICATIONS ||--o{ WAITING_LIST : "waits in"

    APPLICATIONS ||--o{ OFFERS : "offered via"
    SEAT_ALLOCATIONS |o--o{ OFFERS : reserves
    OFFERS ||--o{ ADMISSION_PAYMENTS : "paid by"
    ADMISSION_PAYMENTS ||--o{ ADMISSION_PAYMENTS : "refunded by"
    FEE_RECEIPTS |o--|| ADMISSION_PAYMENTS : bridges

    APPLICATIONS ||--o{ COMPLETION_STEPS : "completed via"
    APPLICATIONS |o--|| STUDENTS : creates
    STUDENTS |o--o{ APPLICATION_SIBLINGS : "verified against"
    PROFILES |o--o{ APPLICATION_PARTIES : "parent account"

    RULE_SETS ||--o{ ADMISSION_RULES : contains
    RULE_SETS |o--o{ PIPELINE_STAGES : "gates entry/exit"
    RULE_SETS |o--o{ PIPELINE_TRANSITIONS : guards
```

---

## 9.6 Lifecycle of the key entity, in relational terms

One applicant, end to end, as rows:

| Step | Rows created |
|---|---|
| Visits the website | — (an anonymous analytics event, no PII) |
| Submits an enquiry | `leads` 1 · `lead_activities` 1 |
| Counsellor calls | `lead_activities` +1 |
| Starts the application | `applications` 1 (`draft`) · `application_stage_history` 1 |
| Fills the wizard | `application_parties` 2 · `_addresses` 2 · `_academics` 1 · `_medical` 1 · `_siblings` 1 · `_requirements` 2 |
| Submits | `applications.status='submitted'` · `application_documents` 8 · `_stage_history` +1 |
| Uploads documents | `document_files` 8 |
| Verifier works the queue | `document_reviews` 9 (one rejection, one re-review) · `document_files` +1 |
| Sits the entrance test | `exam_candidates` 1 · `exam_marks` 3 |
| Interviewed | `interviews` 1 · `interview_scores` 3 |
| Seat allocated | `seat_allocations` 1 (`held`) |
| Approved | `approval_requests` (IAM) 1 · `offers` 1 |
| Pays | `admission_payments` 1 · `fee_receipts` 1 |
| Completion saga | `completion_steps` 10 · `students` 1 · `profiles` 1 (parent) |
| Completed | `applications.status='admitted'` · `_stage_history` final |

**≈ 60 rows across 18 tables for one admission.** At 300 admissions and 900 applications a season,
that is roughly 55,000 rows per school per year — comfortably indexed, and the reason leads (the
high-volume, low-value entity) are partitioned while applications are not.
