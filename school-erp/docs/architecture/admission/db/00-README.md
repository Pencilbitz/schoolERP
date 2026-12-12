# Admission — Database & Supabase Architecture

**Scope:** PostgreSQL 17 on Supabase. Schema, RLS, indexes, search, audit, realtime, storage, queues,
performance, backup, scalability. No UI, no React, no server actions.

> **Relationship to the other sets.** `08-data-model.md` and `09-er-diagram.md` in the parent
> directory establish the entity model and the twelve ADRs that produced it. This set does not
> restate them — it takes them as given and specifies the **infrastructure**: how the model behaves
> at 50 million rows, how every policy is written, how every index is justified, how queues retry,
> how storage is partitioned, and how the thing is backed up.
>
> Where the two disagree on an entity, `08-data-model.md` wins. Where they disagree on physical
> design, this set wins.

---

## 0.1 The target, and what it actually implies

| Stated | Implied |
|---|---|
| 5,000 schools | ~5,000 tenants in one shared schema; RLS on every table; per-tenant noisy-neighbour risk |
| 2,000,000 students | ~400 students per school. Small per tenant |
| 50,000,000 applications | 10,000 per school **lifetime** — at ~900/season that is 11 years of history |
| Millions of queries daily | ~50–100 QPS steady, spiking hard in admission season (Feb–Apr) |

Two consequences that shape everything below.

**The row counts are not evenly distributed.** Applications are 50 M, but the tables *hanging off*
them are larger:

| Entity | Multiplier | Rows at target |
|---|---:|---:|
| Applications | 1× | 50 M |
| Leads | ~3× | 150 M |
| Activity / follow-ups | ~8× | 400 M |
| Status history | ~6× | 300 M |
| Documents | ~8× | 400 M |
| Audit log | ~15× | 750 M |
| Notification logs | ~12× | 600 M |

**The audit log and the activity log are the scale problem, not applications.** A 50 M-row table
with good indexes is unremarkable. A 750 M-row append-only table that must be queryable per tenant,
per record and per date range is the thing that needs partitioning, retention and a separate storage
strategy. §01.7 and §08.

**Seasonality is extreme.** A school does 80% of its admission work in ten weeks. Aggregate
dashboards computed live would stampede every morning at 09:00 across 5,000 tenants simultaneously,
because Indian schools keep the same hours. Pre-aggregation is not an optimisation here, it is the
design (§08.3).

---

## 0.2 Principles

**P-1 RLS is the security boundary, not the application.** Every table has it. No table is reachable
with `service_role` from user-facing code. A query that returns another tenant's row is a bug that
RLS should have made impossible, not one a `where` clause forgot.

**P-2 Constraints over conventions.** If an invariant matters it is a constraint, a trigger or a
partial unique index — never a comment or a code review habit. `08-data-model.md` §8.14 lists ten;
they are all enforced in the database.

**P-3 Derived state is computed once, on write.** Time-in-stage, permission sets, seat counts and
dashboard metrics are materialised. Recomputing them per read is what turns a 200 ms screen into a
9 s one at scale.

**P-4 Append-only where evidence matters.** Audit, document reviews, payments, status history. No
`update`, no `delete` grant — corrections are new rows.

**P-5 Partition where volume is unbounded and access is recent-biased.** Leads, activity, audit,
notification logs. Not applications — a few thousand a year per school, with too many inbound
foreign keys to make partitioning pay.

**P-6 Every index has a written reason.** An index without a named query is a write-amplification
tax on every insert. §05 states the query each index serves.

**P-7 Nothing that a later phase needs is impossible to add.** Columns that cost nothing now and
would require a rewrite later (campus, branch, version, soft-delete) are present from the first
migration.

---

## 0.3 The multi-tenancy mandate, applied honestly

The brief requires **eleven columns on every table**:

```
tenant_id · branch_id · campus_id · academic_year_id · created_by · updated_by
created_at · updated_at · deleted_at · version · status
```

Applied literally to all 45 tables this is wrong, and it would cause the exact drift it is meant to
prevent. Four specific problems:

| Column | Where it is wrong | Why |
|---|---|---|
| `academic_year_id` | Lookup and config tables — sources, tags, document types, templates, merge fields | A lead source is not "a lead source for 2026-27". Stamping a year on it means a school re-creates its sources every April, and reports break across years |
| `campus_id` **and** `branch_id` | Everywhere, as two columns | The repo has one org axis (`public.branches`), and IAM M5 defines a single `org_units` tree. Two denormalised columns that mean nearly the same thing will disagree — and then no query can be trusted |
| `status` | Join tables, logs, line items | `admission_tags` has no status. A nullable `status` nobody sets is a column that invites `where status = 'active'` and returns zero rows |
| `version` | Append-only logs | Optimistic locking on a table that is never updated is dead weight on 750 M rows |

### What is actually applied

**Every table, without exception (8 columns):**

```sql
id          uuid primary key default gen_random_uuid()
school_id   uuid not null references public.schools(id) on delete cascade
created_at  timestamptz not null default now()
created_by  uuid references public.profiles(id)          -- null for system writes
updated_at  timestamptz not null default now()
updated_by  uuid references public.profiles(id)
deleted_at  timestamptz                                   -- except append-only tables
deleted_by  uuid references public.profiles(id)
```

**Business entities additionally (4 columns):**

```sql
org_unit_id         uuid references iam.org_units(id)     -- ONE org axis: campus/branch/trust
academic_session_id uuid references public.academic_sessions(id)
version             integer not null default 1            -- optimistic locking
status              text not null                         -- entity-specific, always constrained
```

**Append-only tables** (audit, activity, status history, document reviews, payments, notification
logs) carry the eight universal columns minus `deleted_at`/`deleted_by`/`updated_at`/`updated_by`,
and have no `update` or `delete` grant at all.

**`school_id`, not `tenant_id`.** The existing schema — 19 migrations, ~60 tables, every RLS policy —
uses `school_id`. Renaming it for the brief's vocabulary would be a rewrite of the whole product for
a synonym. The tenant *is* the school. Where a trust owns several schools, that is `org_unit_id`
pointing at a parent node, which is exactly what the IAM org tree is for.

**One org axis, not two.** `org_unit_id` resolves to campus, branch, zone or trust depending on the
tenant's tree depth. A single-campus school leaves it null. Scoping queries use the IAM closure
table (`iam.org_closure`) rather than an equality check, so "all applications in the North zone"
works at any depth without a second column.

§01 specifies each of these in full.

---

## 0.4 Table map — the brief's 45, reconciled

The brief names 45 tables. The parent set's `08-data-model.md` designed 41 under different names.
This is the mapping, so neither document is ambiguous about what exists.

| # | Brief's name | Actual table | Note |
|---:|---|---|---|
| 1 | `admission_enquiries` | `adm.leads` **+** `adm.applications` | Split (ADR-A2). One lead → 0..n applications |
| 2 | `admission_sources` | `adm.lead_sources` | |
| 3 | `admission_campaigns` | `adm.campaigns` | **New** — not in the parent set |
| 4 | `admission_followups` | `adm.lead_activities` (`kind='call'`) | Superset — one table for calls, emails, notes, visits |
| 5 | `admission_tasks` | `adm.tasks` | **New** |
| 6 | `admission_visits` | `adm.campus_visits` + `adm.visit_slots` | |
| 7 | `admission_applications` | `adm.applications` | |
| 8 | `admission_guardians` | `adm.application_parties` | Covers father, mother, guardian, emergency |
| 9 | `admission_previous_schools` | `adm.application_academics` | |
| 10 | `admission_medical_information` | `adm.application_medical` | |
| 11 | `admission_siblings` | `adm.application_siblings` | |
| 12 | `admission_documents` | `adm.application_documents` + `adm.document_files` | Instance vs file versions |
| 13 | `admission_document_types` | `public.admission_documents` (extended) | Already exists |
| 14 | `admission_document_verification` | `adm.document_reviews` | Append-only |
| 15 | `admission_comments` | `adm.comments` | **New** |
| 16 | `admission_notes` | `adm.comments` (`kind='note'`) | Merged — see §02.9 |
| 17 | `admission_tags` | `adm.tags` + `adm.taggables` | **New** |
| 18 | `admission_labels` | `adm.tags` (`kind='label'`) | Merged — see §02.9 |
| 19 | `admission_status_history` | `adm.application_stage_history` | Append-only, partitioned |
| 20 | `admission_activity_logs` | `adm.lead_activities` | Partitioned |
| 21 | `admission_counselling` | `adm.counselling_sessions` | |
| 22 | `admission_interviews` | `adm.interviews` | |
| 23 | `admission_interview_panels` | `adm.interview_panels` | |
| 24 | `admission_interview_members` | `adm.interview_panelists` | |
| 25 | `admission_exam_results` | `adm.exam_sittings` + `adm.exam_candidates` + `adm.exam_marks` | Three, not one |
| 26 | `seat_categories` | `adm.seat_quotas` | Quota is a capacity partition (ADR-A5) |
| 27 | `seat_matrix` | `adm.seat_capacity` | The matrix is a **view** |
| 28 | `seat_allocations` | `adm.seat_allocations` | |
| 29 | `waiting_lists` | `adm.waiting_list` | |
| 30 | `quota_rules` | `adm.admission_rules` (`scope='quota'`) | One rule engine (ADR-A6) |
| 31 | `reservation_rules` | `adm.admission_rules` (`scope='reservation'`) | Same |
| 32 | `admission_approvals` | `adm.approval_requests` → IAM M10 | |
| 33 | `approval_levels` | `adm.approval_steps` | |
| 34 | `admission_fees` | `public.application_fees` (extended) + `adm.fee_heads` | |
| 35 | `admission_payments` | `adm.admission_payments` | |
| 36 | `admission_refunds` | `adm.admission_payments` (`refund_of_id`) | Merged — a refund is a payment row (I-10) |
| 37 | `admission_letters` | `adm.generated_documents` | **New** — rendered output |
| 38 | `admission_templates` | `adm.templates` + `adm.template_versions` + `adm.merge_fields` | From the Flutter reference (§14) |
| 39 | `admission_settings` | `public.admission_settings` (extended) | Already exists |
| 40 | `student_generation_queue` | `adm.completion_steps` (`step_key='create_student'`) | One saga table, not three queues |
| 41 | `parent_generation_queue` | `adm.completion_steps` (`step_key='parent_account'`) | Same |
| 42 | `roll_number_generation_queue` | `adm.completion_steps` (`step_key='roll_number'`) | Same |
| 43 | `admission_notifications` | `adm.notification_outbox` | |
| 44 | `admission_email_logs` | `adm.delivery_log` (`channel='email'`) | Merged — see below |
| 45 | `admission_sms_logs` | `adm.delivery_log` (`channel='sms'`) | Same |
| 46 | `admission_whatsapp_logs` | `adm.delivery_log` (`channel='whatsapp'`) | Same |

**Total: 47 tables.** Four merges and three splits versus the brief's list, each argued in place.

### The four merges, justified

**Notes into comments.** A note and a comment differ by audience, not structure — both are text on a
record by a person at a time. One table with `visibility ∈ (internal, shared)` gives threading,
mentions, attachments and search once instead of twice.

**Labels into tags.** Identical shape. `kind ∈ (tag, label)` where a label is single-select per
record and a tag is multi-select. Two tables would need the same polymorphic join table anyway.

**Refunds into payments.** Invariant I-10: money is never deleted, and a refund is a negative-signed
event that must reconcile against the original. A separate table means every balance query is a
union, and the two can drift.

**Three delivery logs into one.** Email, SMS and WhatsApp differ in provider metadata, not in
lifecycle — all four states (`queued · sent · delivered · failed`), all need retry, all need a
provider message id. One table with `channel` and a `provider_meta jsonb` means one retry worker, one
dashboard, one index strategy. Three tables means three of everything and a UNION on every
"what did we send this parent?" query. **This is the single largest table in the module at 600 M
rows** — splitting it three ways triples the partition management for no benefit.

### The three splits, justified

**Enquiries into leads + applications** — ADR-A2, already argued.

**Documents into instance + file versions** — a document is re-uploaded after rejection; the checklist
row is stable, the files are versioned. One table forces either overwriting evidence or duplicating
the checklist.

**Exam results into sittings + candidates + marks** — the reference stored marks as JSON keyed by
subject name, which makes a merit list, a rank, a cut-off and subject analysis impossible to index.
`08-data-model.md` §8.6 argues this at length.

---

## 0.5 Document index

| # | Document | Covers |
|---|---|---|
| 01 | `01-standards.md` | Column standards, enums, soft delete, versioning, audit strategy, partitioning strategy |
| 02 | `02-schema-lead-application.md` | Tables 1–20: leads, campaigns, tasks, applications and children, comments, tags, history |
| 03 | `03-schema-process.md` | Tables 21–31: documents, verification, counselling, visits, interviews, exams |
| 04 | `04-schema-decision-money.md` | Tables 26–46: seats, quotas, approvals, fees, payments, templates, queues, delivery |
| 05 | `05-indexes-and-search.md` | Every index with its query; the eight search requirements |
| 06 | `06-rls-and-permissions.md` | Complete policies; the 13-verb permission map |
| 07 | `07-realtime-storage-queues.md` | Realtime channels, storage buckets and paths, queue architecture with retry |
| 08 | `08-performance-and-scale.md` | Pagination, materialised views, caching, pooling, backup, PITR, archival, future scale |

---

## 0.6 Reference-derived requirements

Two things from the Flutter audit (`13-reference-parity.md`, `14-form-designer.md`) that change the
physical design and are easy to miss:

1. **Templates and merge fields are tenant data, not vendor data.** `adm.templates`,
   `adm.template_versions` and `adm.merge_fields` are per-school, RLS'd, and the version table is
   append-only. A school's admission form is its own document; losing it is losing twenty years of
   letterhead.
2. **Receipts are soft-deleted, not hard-deleted**, and the deletion is a highlighted audit event.
   This is the one place `deleted_at` carries financial meaning, so it gets its own partial index and
   its own report (§05.4).
