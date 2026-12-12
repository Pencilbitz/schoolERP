# 01 — Database Standards

Applied to every table in the `adm` schema without exception. Where a table deviates it says so and
why.

---

## 1.1 Naming

| Object | Convention | Example |
|---|---|---|
| Schema | lower, short | `adm` |
| Table | `snake_case`, plural | `adm.applications` |
| Column | `snake_case`, singular | `class_id` |
| Primary key | always `id` | |
| Foreign key | `<referenced_singular>_id` | `application_id` |
| Boolean | `is_` / `has_` / `allow_` prefix | `is_mandatory`, `has_expiry` |
| Timestamp | `_at` suffix | `verified_at` |
| Date | `_on` / `_date` suffix | `promised_by`, `exam_date` |
| Index | `idx_<table>_<cols>[_<predicate>]` | `idx_applications_stage_entered` |
| Unique index | `uq_<table>_<cols>` | `uq_allocation_seat` |
| Constraint | `ck_<table>_<rule>` | `ck_offers_validity` |
| Function | `verb_noun` | `allocate_seat` |
| Trigger | `trg_<table>_<action>` | `trg_applications_touch` |
| View | `v_<subject>` | `v_seat_matrix` |
| Materialised view | `mv_<subject>` | `mv_admission_funnel` |
| Enum-ish column | `text` + `check`, never a PG enum | see §1.3 |

**No abbreviations** except `id`, `no` (number), `qty`, `pct`, `ref`. `adm_app_stat_hist` is not a
table name anyone can read at 2 a.m.

---

## 1.2 Column standards

### Universal — every table

```sql
id          uuid        primary key default gen_random_uuid()
school_id   uuid        not null references public.schools(id) on delete cascade
created_at  timestamptz not null default now()
created_by  uuid        references public.profiles(id)
updated_at  timestamptz not null default now()
updated_by  uuid        references public.profiles(id)
deleted_at  timestamptz                              -- omitted on append-only tables
deleted_by  uuid        references public.profiles(id)
```

**UUID v4, not v7 or bigint.** The whole existing schema is `gen_random_uuid()`; consistency beats
the index-locality win, and Supabase's PostgREST, realtime and storage all assume uuid keys. Where
insert locality genuinely matters — the four append-only high-volume tables — the primary key is
`bigserial` instead, because nothing references them by id from the client.

**`created_by` is nullable.** System writes (triggers, jobs, webhooks) have no user. A `not null`
here forces a fake "system user" row, which then appears in every "who changed this?" report as an
actor that is not a person.

**`on delete cascade` from `schools`, `set null` from `profiles`.** Deleting a tenant removes its
data. Deleting a *person* must never remove the record of what they did — that is the single most
common cascade mistake in audit design.

### Business entities — additionally

```sql
org_unit_id         uuid    references iam.org_units(id) on delete set null
academic_session_id uuid    references public.academic_sessions(id)
version             integer not null default 1
status              text    not null check (status in (...))
```

**`org_unit_id` is the only org axis** (`db/00-README.md` §0.3). Null for single-campus tenants.
Scoping uses the IAM closure table, not equality:

```sql
-- "everything in the North zone and below"
where org_unit_id in (select descendant_id from iam.org_closure where ancestor_id = $1)
```

**`academic_session_id` only where the row belongs to a year.** On applications, seats, fees and
sittings: yes. On sources, tags, document types, templates and merge fields: **no** — those are
tenant configuration that spans years.

---

## 1.3 Enums: `text` + `check`, not `create type`

Every status-like column is `text` with a check constraint and a comment. Not a PostgreSQL enum type.

**Why.** Adding a value to a PG enum inside a transaction that then uses it fails until PG 12, and
even now `alter type ... add value` cannot run inside a transaction block with other DDL that
depends on it — which breaks single-transaction migrations. Removing or renaming a value requires
recreating the type and every column using it. A `check` constraint is dropped and recreated in one
statement, in one transaction, and Supabase's type generator produces the same TypeScript union
either way.

The cost is 2–4 bytes per row versus an enum's 4. Irrelevant at 50 M rows; the migration ergonomics
are not.

### The complete vocabulary

| Column | Values |
|---|---|
| `applications.status` | `draft · submitted · active · offered · admitted · rejected · withdrawn · lapsed · duplicate` |
| `applications.applied_via` | `staff · portal · import · api` |
| `applications.quota_code` | free text, FK-checked against `seat_quotas.quota_code` |
| `pipeline_stages.category` | `lead · enquiry · engagement · assessment · verification · decision · onboarding · terminal` |
| `pipeline_transitions.kind` | `advance · branch · return · terminate · revert` |
| `application_documents.status` | `pending · promised · uploaded · under_review · verified · rejected · waived · expired` |
| `document_files.scan_status` | `pending · clean · infected · failed` |
| `document_reviews.decision` | `verified · rejected · info_requested` |
| `seat_allocations.state` | `held · offered · accepted · confirmed · released · expired` |
| `offers.state` | `issued · viewed · accepted · declined · expired · withdrawn` |
| `admission_payments.kind` | `application_fee · admission_fee · caution_deposit · other` |
| `admission_payments.mode` | `cash · cheque · dd · card · upi · netbanking · gateway` |
| `admission_payments.status` | `pending · success · failed · refunded · partially_refunded` |
| `completion_steps.status` | `pending · running · done · failed · skipped · blocked` |
| `lead_activities.kind` | `call · email · sms · whatsapp · visit · note · meeting · stage_change · system` |
| `campus_visits.status` | `scheduled · confirmed · attended · no_show · cancelled · rescheduled` |
| `interviews.status` | `scheduled · completed · no_show · cancelled · rescheduled` |
| `exam_candidates.attendance` | `expected · present · absent · exempted` |
| `delivery_log.channel` | `email · sms · whatsapp · push · in_app` |
| `delivery_log.status` | `queued · sending · sent · delivered · bounced · failed · suppressed` |
| `templates.kind` | `admission · letter · receipt · certificate · id_card` |
| `templates.stage` | `enquiry · application · both` |
| `templates.page_size` | `A4 · A5 · A6` |
| `admission_rules.effect` | `block · warn · require_approval · allow` |
| `admission_rules.operator` | `eq · neq · gt · gte · lt · lte · between · in · not_in · exists · not_exists · matches` |

Every one is a `check` with the values listed in alphabetical-by-lifecycle order, and a
`comment on column` naming the document that defines them.

---

## 1.4 Soft delete

```sql
deleted_at timestamptz
deleted_by uuid references public.profiles(id)
```

**Rules:**

1. Every RLS `select` policy appends `and deleted_at is null`. Not the application — the policy.
   A soft-delete scheme enforced in application code is a soft-delete scheme that leaks the first
   time someone writes a new query.
2. Every unique index is **partial on `deleted_at is null`**, so a deleted record does not block a
   new one with the same natural key.
3. Restore is `update … set deleted_at = null, deleted_by = null`, permission-gated
   (`admission.*:restore`) and audited.
4. Retention: soft-deleted rows are purged by job after the tenant's retention window (default 30
   days for leads, **never** for anything financial or statutory).
5. **Append-only tables have no soft delete at all.** Audit, activity, stage history, document
   reviews, payments and delivery logs cannot be deleted by anyone including a superuser role in the
   application path — there is no `delete` grant.

**The one exception, and it is deliberate:** `fee_receipts` / `admission_payments` carry
`deleted_at`, from the Flutter reference (*"Soft-deleted to keep the audit trail"*). A receipt
entered in error must be removable from the balance without destroying the record. It is
permission-gated, requires a reason, emits a highlighted `fee_deleted` audit event, and the row stays
for reconciliation. Balance queries filter it; audit queries do not.

---

## 1.5 Versioning and optimistic locking

```sql
version integer not null default 1
```

Incremented by trigger on every update. Clients send the version they read; a mismatch returns a
conflict rather than silently overwriting.

```sql
create or replace function adm.bump_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    if old.version is distinct from new.version and new.version <> old.version + 1 then
      raise exception 'Row was modified by another user'
        using errcode = '40001', hint = 'Reload and reapply your changes';
    end if;
    new.version    := old.version + 1;
    new.updated_at := now();
  end if;
  return new;
end $$;
```

`40001` (serialization_failure) is chosen deliberately: PostgREST maps it to 409, and client
libraries already treat it as retryable-with-refresh.

**Where it applies:** applications, leads, offers, seat capacity, quotas, templates, rules, settings
— anything two people can have open at once. **Where it does not:** append-only tables, and
high-churn derived rows (`completion_steps`, `effective_permissions`) where last-write-wins is
correct.

**Entity versioning is different from row versioning.** Templates and pipelines carry *history*
tables (`template_versions`, `pipeline_versions`) because a school must be able to see and restore
what a document looked like last March. `version` is concurrency control; a version *table* is
history. Both exist, for different reasons.

---

## 1.6 Audit strategy

**One audit trail for the product, not one per module** (ADR-A11). Admission writes into
`iam.audit_log` via the `withAudit()` wrapper built in IAM phase I-1.

### What is captured

| Field | Source |
|---|---|
| `event_key` | Registered constant, e.g. `admission.application.stage_changed` |
| `actor_id`, `actor_kind` | `user · system · job · applicant` |
| `school_id`, `org_unit_id` | Tenant scope |
| `entity_type`, `entity_id` | `adm.applications`, uuid |
| `before`, `after` | jsonb, **field-level diff, not whole rows** |
| `reason` | Required for every reversal, override, rejection and deletion |
| `ip`, `user_agent`, `session_id` | Request context |
| `occurred_at` | |
| `hash`, `prev_hash` | Hash chain, per tenant per month (IAM M15) |

### Field-level diff, not row snapshots

Storing both full rows on every update on a 50 M-row table with 40 columns produces a
multi-terabyte audit log that nobody can query. The trigger computes the changed keys only:

```sql
select jsonb_object_agg(key, value) into v_before
from jsonb_each(to_jsonb(old))
where to_jsonb(old) -> key is distinct from to_jsonb(new) -> key;
```

### Never audited

Secrets, tokens, OTP codes, gateway signatures, `govt_id_encrypted`, `notes_encrypted`, and the
contents of `document_files`. The audit records **that** a sensitive field changed, and by whom, not
its old and new values. A birth certificate number in an audit log is a birth certificate number in
every backup and every export, forever.

### Read auditing

Three things are audited on **read**, not just write, because access is itself the event:
`application_medical`, `document_files` (downloads), and any export containing PII. IAM M15 FR-8.

---

## 1.7 Partitioning

Four tables are partitioned. Nothing else is.

| Table | Strategy | Key | Retention |
|---|---|---|---|
| `adm.lead_activities` | Range, monthly | `occurred_at` | 24 months hot, then archived |
| `adm.application_stage_history` | Range, monthly | `entered_at` | 7 years (statutory) |
| `adm.delivery_log` | Range, monthly | `created_at` | 13 months |
| `iam.audit_log` | Range, monthly | `occurred_at` | 7 years, cold after 13 months |

**Why these four and not applications.** All four are append-only, unbounded, recent-biased in access
and have no inbound foreign keys. Applications are bounded (~900/school/season), referenced by
eighteen tables, and routinely queried across years — partitioning them would break FK support and
slow the queries people actually run.

**Monthly, not daily or yearly.** Daily gives 2,555 partitions over 7 years and planning time starts
to hurt past ~1,000. Yearly makes a single partition 100 M+ rows, defeating the purpose. Monthly is
84 partitions over 7 years, each 5–10 M rows.

**Partitions are created three months ahead by a scheduled job**, never just-in-time:

```sql
create or replace function adm.ensure_partitions(p_months integer default 3)
returns integer language plpgsql set search_path = '' as $$
-- for each partitioned table, for each of the next p_months,
-- create table if not exists <parent>_yYYYYmMM partition of <parent>
--   for values from (...) to (...)
-- and create its local indexes
$$;
```

**No `default` partition.** A default partition silently absorbs rows whose partition is missing, and
then attaching the correct partition later requires an `access exclusive` lock and a full scan of the
default — downtime, discovered at the worst moment. Without one, a missing partition is an immediate
loud insert error, which the job's three-month lead time makes nearly impossible anyway.

**Local indexes only.** Global indexes on partitioned tables do not exist in PostgreSQL; every index
is created on the parent and propagates. Unique constraints must include the partition key — which is
why these tables use `bigserial` PKs rather than uuid, and why none of them has a natural unique key
that omits the date.

---

## 1.8 Archival

Three tiers.

| Tier | Where | Access |
|---|---|---|
| **Hot** | Live partitions | Normal queries |
| **Warm** | Detached partitions, same database, compressed | Explicit query against the archive schema |
| **Cold** | Parquet in Supabase Storage, partitioned by tenant and month | Restore-on-demand, hours |

Moving hot → warm is `alter table ... detach partition concurrently` — no lock on the parent, so it
runs in season. Warm → cold is an export job that writes Parquet, verifies row counts, then drops the
detached partition.

**Statutory data never goes cold**: admission registers, RTE returns, payments, and anything a board
can ask for. Those stay warm for seven years and are then reviewed by a human, not a job.

---

## 1.9 Timestamps and timezone

Every timestamp is `timestamptz`, stored UTC. No `timestamp without time zone` anywhere — the bug it
produces (a payment recorded at 23:40 IST appearing on the previous day's report) is subtle,
intermittent and discovered during an audit.

Dates that are genuinely dates — `exam_date`, `dob`, `promised_by`, `respond_by` where the deadline is
end-of-day — are `date`, and the *rendering* applies the tenant's timezone.

**Tenant timezone** lives on `schools.timezone` (default `Asia/Kolkata`). Every report grouping by
day does `date_trunc('day', occurred_at at time zone s.timezone)`. Grouping by UTC day for an Indian
school splits every evening's work across two report rows.

---

## 1.10 JSON columns

`jsonb`, never `json`. Used in exactly seven places, each justified — everything else is a column.

| Table.column | Holds | Why not columns |
|---|---|---|
| `applications.custom_fields` | Tenant-defined fields | Genuinely per-tenant; defined in `custom_field_definitions` |
| `applications.details` | Wizard fields whose `maps_to = 'details'` | The configurable-form escape hatch |
| `leads.utm` | `source · medium · campaign · term · content` | Write-once, read-rarely, shape varies by channel |
| `pipeline_transitions.effects` | Declarative effect list | **Closed vocabulary**, validated on publish |
| `admission_rules.value` | Scalar, array or range | Polymorphic by design |
| `document_reviews.field_findings` | Comparison result | Shape depends on the document type's `verify_fields` |
| `delivery_log.provider_meta` | Provider response | Differs per provider, never queried by key |

**Rules.** Any key that is filtered, sorted or reported on becomes a real column — that is the lesson
of the reference storing exam marks in `details->'evaluation'->'marks'`. Every jsonb column that is
queried has a GIN index; the ones that are not (`provider_meta`, `utm`) explicitly do not, because a
GIN index on a 600 M-row table for a column nobody filters is pure write cost.

---

## 1.11 Constraint patterns

| Pattern | Use | Example |
|---|---|---|
| `check` | Value domains, cross-column arithmetic | `check (pass_marks <= max_marks)` |
| Partial unique index | "One live X per Y" | `unique (application_id) where state in ('held','offered')` |
| Exclusion constraint | Non-overlapping ranges | Visit slots per host per day |
| `not null` + FK | Mandatory relationships | `class_id uuid not null references classes(id)` |
| Deferred unique | Reorderable `sort_order` | `unique (version_id, sort_order) deferrable initially deferred` |
| Trigger | Multi-row invariants | `Σ quota seats ≤ capacity` |
| Generated column | Derived values that must not drift | `phone_e164`, `duration_seconds` |

**`on delete` policy, stated once:**

- From `schools` → **cascade**. Tenant deletion is total.
- From `profiles` → **set null**. Never destroy the record of who acted.
- From a parent business entity to its children (`applications` → `application_parties`) →
  **cascade**.
- Between peer entities (`applications` → `academic_sessions`, `classes`) → **restrict**. Deleting a
  session that has applications is always a mistake, and a cascade there is catastrophic.
- To optional references (`section_id`, `house_id`, `source_id`) → **set null**.

---

## 1.12 Function conventions

Every function in `adm`:

```sql
create or replace function adm.<verb_noun>(...)
returns ...
language plpgsql            -- or sql where it is a single statement
security definer            -- only where it must bypass RLS; otherwise invoker
set search_path = ''        -- ALWAYS. Fully qualified names throughout.
as $$ ... $$;
```

**`set search_path = ''` without exception**, with every name fully qualified. A `security definer`
function without it is a privilege-escalation vector: a caller who can create a table in a schema on
the search path can shadow one the function uses.

**`security definer` only where genuinely required** — the seat allocator (needs to read capacity
across the tenant), the audit writer, the public enquiry submitter, and the compile functions.
Everything else is `security invoker` so RLS still applies.

**`(select fn())` in policies, always.** Wrapping a function call in a subselect lets the planner
hoist it to an InitPlan, evaluating once per query instead of once per row. On a 2,000-row student
list that is the difference between one permission check and two thousand.
