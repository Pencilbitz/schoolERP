# 05 — Index Strategy and Search

Every index states the query it serves. An index without a named query is write amplification on
every insert — and on a 400 M-row activity table that is measurable in rupees.

---

## 5.1 How these were chosen

Three rules applied throughout:

1. **Composite column order is equality → range → sort.** `(school_id, stage_id, stage_entered_at)`
   serves `where school_id = ? and stage_id = ? order by stage_entered_at` as a single index scan.
   Reversing it does not.
2. **Partial where the hot set is a fraction of the table.** The verification queue is ~200 rows out
   of 400 M documents. A partial index on `status in ('uploaded','under_review')` is kilobytes and is
   scanned constantly; a full index on `status` is gigabytes and mostly cold.
3. **`school_id` leads every tenant-scoped index.** RLS injects `school_id = current_school_id()` into
   every query, so an index that omits it forces a filter after the scan.

**Every `_id` foreign key gets an index** unless the table is tiny (< 10 k rows). Postgres does not
create them automatically, and an un-indexed FK makes the parent's `on delete cascade` a sequential
scan of the child — which is how a tenant deletion times out.

---

## 5.2 Leads and activity

```sql
-- The counsellor worklist. THE most-run query in the module.
--   where school_id = ? and owner_id = ? and next_action_on <= today
create index idx_leads_worklist on adm.leads (school_id, owner_id, next_action_on)
  where deleted_at is null and status = 'open';

-- The follow-up filter: all | today | overdue | upcoming | on <date>  (§13.9)
create index idx_leads_next_action on adm.leads (school_id, next_action_on)
  where deleted_at is null and status = 'open' and next_action_on is not null;

-- Pipeline board / list, per stage, ordered by age.
create index idx_leads_stage on adm.leads (school_id, stage_id, stage_entered_at desc)
  where deleted_at is null;

-- Duplicate detection: phone. Generated column, so always canonical.
create index idx_leads_phone on adm.leads (school_id, phone_e164)
  where phone_e164 is not null and deleted_at is null;

create index idx_leads_email on adm.leads (school_id, email)
  where email is not null and deleted_at is null;

-- Duplicate detection: fuzzy name.
create index idx_leads_name_trgm on adm.leads using gin (student_name gin_trgm_ops);

-- Global search.
create index idx_leads_search on adm.leads using gin (search_tsv);

-- SLA sweep job: "which leads have breached?"  Small, hot, scanned every 5 min.
create index idx_leads_sla on adm.leads (school_id, sla_due_at)
  where deleted_at is null and status = 'open' and sla_due_at is not null;

-- Source and campaign attribution reports.
create index idx_leads_source on adm.leads (school_id, source_id, created_at);
create index idx_leads_campaign on adm.leads (school_id, campaign_id)
  where campaign_id is not null;
```

**All of these are local indexes on a partitioned table**, created on the parent and propagated. The
partition key (`created_at`) is not in most of them because queries filter by tenant and status, not
by date — partition pruning happens on the planner's own accounting of which partitions can contain
`created_at`, and a query with no date predicate scans all partitions. That is accepted for the
worklist (small result, indexed) and avoided for reports by always passing a date range.

```sql
-- Activity timeline for one record.
create index idx_activity_record on adm.lead_activities (application_id, happened_at desc)
  where application_id is not null;
create index idx_activity_lead on adm.lead_activities (lead_id, happened_at desc)
  where lead_id is not null;

-- "Who do I call today" across the tenant.
create index idx_activity_next on adm.lead_activities (school_id, next_action_on)
  where next_action_on is not null;

-- Counsellor performance report.
create index idx_activity_actor on adm.lead_activities (school_id, actor_id, happened_at);
```

---

## 5.3 Applications

```sql
-- Pipeline board: per stage, ordered by dwell time.
create index idx_apps_stage
  on adm.applications (school_id, academic_session_id, stage_id, stage_entered_at)
  where deleted_at is null;

-- The list screen's default sort and its commonest filter combination.
create index idx_apps_list
  on adm.applications (school_id, academic_session_id, status, submitted_at desc)
  where deleted_at is null;

-- Seat and quota queries; the seat matrix drill-through.
create index idx_apps_class_quota
  on adm.applications (school_id, academic_session_id, class_id, quota_code, status)
  where deleted_at is null;

-- My worklist.
create index idx_apps_owner on adm.applications (school_id, owner_id, sla_due_at)
  where deleted_at is null;

-- SLA sweep.
create index idx_apps_sla on adm.applications (school_id, sla_due_at)
  where deleted_at is null and sla_due_at is not null;

-- Age-rule queries and the DOB half of duplicate detection.
create index idx_apps_dob on adm.applications (school_id, dob)
  where deleted_at is null;

-- Lead → applications (no FK, because leads is partitioned — the index still matters).
create index idx_apps_lead on adm.applications (lead_id) where lead_id is not null;

-- Search.
create index idx_apps_search on adm.applications using gin (search_tsv);
create index idx_apps_name_trgm on adm.applications
  using gin ((coalesce(first_name,'') || ' ' || coalesce(last_name,'')) gin_trgm_ops);

-- Custom-field filtering, when a tenant reports on one.
create index idx_apps_custom on adm.applications using gin (custom_fields jsonb_path_ops);

-- Org scoping for multi-campus tenants.
create index idx_apps_org on adm.applications (school_id, org_unit_id)
  where org_unit_id is not null and deleted_at is null;
```

**`jsonb_path_ops`, not the default `jsonb_ops`.** Roughly a third of the size and faster for the
containment query (`custom_fields @> '{"transport":"yes"}'`) that is the only way this column is ever
filtered. It cannot serve key-existence queries — which nothing does.

---

## 5.4 Documents

```sql
-- THE verification queue. Tiny partial index over a 400 M-row table.
create index idx_docs_queue on adm.application_documents (school_id, updated_at)
  where status in ('uploaded','under_review') and deleted_at is null;

-- The checklist on one application.
create index idx_docs_application on adm.application_documents (application_id)
  where deleted_at is null;

-- "What is missing?" — document-compliance report.
create index idx_docs_pending on adm.application_documents (school_id, document_type_id)
  where status in ('pending','promised') and is_mandatory and deleted_at is null;

-- Expiry sweep.
create index idx_docs_expiring on adm.application_documents (school_id, expires_on)
  where expires_on is not null and status = 'verified' and deleted_at is null;

-- Re-upload escalation.
create index idx_docs_rejected on adm.application_documents (school_id, reject_count)
  where status = 'rejected' and deleted_at is null;

-- Files.
create index idx_files_document on adm.document_files (application_document_id, version desc);
create index idx_files_scan on adm.document_files (school_id, uploaded_at)
  where scan_status = 'pending';

-- Reviews: the audit question "what did this verifier decide, and how fast?"
create index idx_reviews_document on adm.document_reviews (application_document_id, reviewed_at desc);
create index idx_reviews_reviewer on adm.document_reviews (school_id, reviewed_by, reviewed_at);
```

---

## 5.5 Seats, offers, money

```sql
-- The allocator's count, and the seat matrix view.
create index idx_alloc_bucket on adm.seat_allocations (capacity_id, quota_code, state);

-- The hold reaper, every 5 minutes. Must never touch settled rows.
create index idx_alloc_expiry on adm.seat_allocations (school_id, hold_expires_at)
  where state = 'held';

create index idx_alloc_application on adm.seat_allocations (application_id);

-- Waiting-list promotion: "rank 1 in this bucket".
create index idx_waiting_next on adm.waiting_list (capacity_id, quota_code, rank)
  where promoted_at is null and lapsed_at is null;

-- Offer expiry sweep + the "expiring in 48h" dashboard tile.
create index idx_offers_deadline on adm.offers (school_id, respond_by)
  where state in ('issued','viewed');

create index idx_offers_application on adm.offers (application_id);

-- Reconciliation and the revenue report.
create index idx_payments_recent on adm.admission_payments (school_id, status, paid_at desc)
  where deleted_at is null;

create index idx_payments_application on adm.admission_payments (application_id)
  where deleted_at is null;

-- Cheque clearance chase.
create index idx_payments_provisional on adm.admission_payments (school_id, instrument_date)
  where is_provisional and cleared_at is null and deleted_at is null;

-- Deleted-receipt report — the reference renders fee_deleted in red for a reason.
create index idx_payments_deleted on adm.admission_payments (school_id, deleted_at)
  where deleted_at is not null;
```

---

## 5.6 Assessment, approvals, completion, delivery

```sql
create index idx_candidates_merit on adm.exam_candidates (sitting_id, rank)
  where deleted_at is null;
create index idx_candidates_application on adm.exam_candidates (application_id);
create index idx_marks_candidate on adm.exam_marks (candidate_id);

create index idx_interviews_upcoming on adm.interviews (school_id, scheduled_at)
  where status = 'scheduled' and deleted_at is null;
create index idx_interviews_application on adm.interviews (application_id);
create index idx_scores_interview on adm.interview_scores (interview_id);

-- The approval queue, per approver.
create index idx_approval_pending on adm.approval_steps (school_id, approver_role_id, step_no)
  where decision is null;
create index idx_approval_request on adm.approval_steps (request_id, step_no);
create index idx_approval_sla on adm.approval_requests (school_id, sla_due_at)
  where status = 'pending';

-- Failed-step dashboard, and the retry worker.
create index idx_steps_attention on adm.completion_steps (school_id, status)
  where status in ('failed','blocked');
create index idx_steps_retry on adm.completion_steps (next_attempt_at)
  where status = 'failed' and next_attempt_at is not null;

-- The outbox worker.
create index idx_outbox_due on adm.notification_outbox (scheduled_for)
  where status = 'queued';
create index idx_outbox_entity on adm.notification_outbox (school_id, entity_type, entity_id);

-- Delivery: support triage ("what did we send this number?") and DLT compliance.
create index idx_delivery_recipient on adm.delivery_log (school_id, recipient, created_at desc);
create index idx_delivery_failed on adm.delivery_log (school_id, channel, created_at desc)
  where status in ('failed','bounced');
create index idx_delivery_provider on adm.delivery_log (provider_message_id)
  where provider_message_id is not null;
create index idx_delivery_dlt on adm.delivery_log (school_id, dlt_template_id)
  where channel = 'sms' and dlt_template_id is null;   -- unregistered templates
```

That last one is a **compliance index**: it finds SMS sent without a DLT template id, which is the set
of messages Indian carriers dropped silently. Without it, a school believes it is notifying parents
and is not.

---

## 5.7 Index cost accounting

| Table | Rows | Indexes | Est. index size | Note |
|---|---:|---:|---:|---|
| `leads` | 150 M | 9 | ~48 GB | Partitioned; per-partition ~600 MB |
| `lead_activities` | 400 M | 4 | ~52 GB | Partitioned |
| `applications` | 50 M | 10 | ~28 GB | The GIN indexes dominate |
| `application_documents` | 400 M | 6 | ~34 GB | Five of six are partial |
| `application_stage_history` | 300 M | 3 | ~24 GB | Partitioned |
| `delivery_log` | 600 M | 4 | ~46 GB | Partitioned, 13-month retention |
| `iam.audit_log` | 750 M | 3 | ~60 GB | Partitioned, cold after 13 months |

**~290 GB of indexes at full scale**, against roughly 1.4 TB of table data. That ratio is
deliberate — heavier than a write-optimised design, because this workload is read-dominated (a
dashboard refresh per user per morning across 5,000 tenants) and the alternative is sequential scans
on 400 M-row tables.

**Write amplification check:** an application insert touches 10 indexes; a lead insert touches 9; an
activity insert touches 4. All are single-row inserts at human pace, not bulk loads. The one bulk
path — lead import — drops non-unique indexes on the target partition, loads, and rebuilds
(`08-performance-and-scale.md` §8.6).

---

## 5.8 Extensions

```sql
create extension if not exists pg_trgm;      -- fuzzy name search, duplicate detection
create extension if not exists btree_gist;   -- exclusion constraints on visit slots
create extension if not exists pgcrypto;     -- gen_random_uuid, digest
create extension if not exists citext;       -- case-insensitive email
create extension if not exists unaccent;     -- search normalisation
```

`pg_trgm` and `pgcrypto` are already installed (`0013_search.sql`). `pg_stat_statements` is enabled by
Supabase and is the source for §8.8's query review.

---

## 5.9 Search strategy

The brief lists eight search requirements. They resolve to **three mechanisms**, not eight
implementations.

| Requirement | Mechanism |
|---|---|
| Global search | FTS + trigram union across leads, applications, students |
| Application search | Same, filtered |
| Phone search | **Exact on the normalised generated column** |
| Email search | Exact on `citext` |
| Parent search | FTS over `application_parties.full_name` |
| Document search | Metadata only — name, type, status. **Not content** |
| Student search | Existing `global_search()` |
| Admission number | Exact, then prefix |

### Mechanism 1 — exact identifiers, tried first

Phone, email, enquiry no, application no, admission no, receipt no, offer no. A query matching an
identifier pattern short-circuits to an exact lookup and returns immediately.

```sql
-- '9876' or '98765 43210' or '+919876543210' all normalise before lookup
where phone_e164 = adm.normalise_phone(p_query)
```

**Phone search must normalise both sides.** Staff read numbers off a diary in whatever format they
were written; without normalisation the most common search in the module misses.

For partial phone entry (`9876`), a suffix match against the last 6 digits, indexed:

```sql
create index idx_leads_phone_tail
  on adm.leads (school_id, right(phone_e164, 6)) where phone_e164 is not null;
```

### Mechanism 2 — full-text, for names and free text

`search_tsv` generated columns with `simple` configuration, not `english`. Indian names are not
English words: stemming turns *Sharma* and *Sharm* into the same token and *Devi* into *devi* while
mangling *Reddy*. `simple` plus trigram fuzzy matching behaves better on the actual data.

### Mechanism 3 — trigram, for typos and partial names

`gin_trgm_ops` on names. Threshold 0.3 for suggestions, 0.8 for duplicate detection. This is what
turns *"nothing matches 'shrama'"* into *"did you mean **Sharma**?"*

### The unified query

```sql
create or replace function adm.search(
  p_query text, p_limit integer default 20, p_types text[] default null
) returns table (
  entity_type text, entity_id uuid, title text, subtitle text,
  status text, rank real
) language sql stable security invoker set search_path = '' as $$
  with q as (select btrim(p_query) as raw, adm.normalise_phone(btrim(p_query)) as phone)
  -- 1. exact identifier hits, rank 1.0
  -- 2. fts hits, rank = ts_rank_cd
  -- 3. trigram hits above 0.3, rank = similarity * 0.5
  -- union all, distinct on (entity_type, entity_id), order by rank desc, limit
$$;
```

**`security invoker`** so RLS filters results to what the caller may see. A search function that is
`security definer` is a tenant-isolation hole with a nice interface.

### Saved filters and recent searches

```sql
create table adm.saved_views (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  owner_id   uuid references public.profiles(id) on delete cascade,
  scope      text not null,
  name       text not null,
  filters    jsonb not null,
  is_shared  boolean not null default false,
  sort_order integer not null default 0
  -- + universal columns
);

create table adm.recent_searches (
  profile_id uuid not null references public.profiles(id) on delete cascade,
  school_id  uuid not null references public.schools(id) on delete cascade,
  entity_type text not null,
  entity_id  uuid not null,
  viewed_at  timestamptz not null default now(),
  primary key (profile_id, entity_type, entity_id)
);
```

`recent_searches` is an upsert on view, capped at 20 per user by trigger. It is the most-used feature
of any ERP search box and is almost never implemented.

### Not indexed: document contents

Full-text search inside uploaded PDFs is explicitly out of scope. It needs OCR, a extraction pipeline
and a much larger index, and the actual user need — *"find the applicant whose birth certificate is
rejected"* — is answered by metadata. Revisited in `08-performance-and-scale.md` §8.10 as future
scope.
