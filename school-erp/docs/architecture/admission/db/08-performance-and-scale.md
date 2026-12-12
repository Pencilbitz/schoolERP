# 08 — Performance, Reporting, Backup, Scalability

---

## 8.1 Pagination

**Cursor by default, offset only where a page number is genuinely needed.**

```sql
-- Cursor: stable under concurrent inserts, constant cost at any depth.
select ... from adm.applications
 where school_id = $1
   and (stage_entered_at, id) < ($cursor_ts, $cursor_id)
 order by stage_entered_at desc, id desc
 limit 51;                                   -- 51 to know if there is a next page
```

The tie-breaker `id` is mandatory. Two applications entering a stage in the same millisecond without
it produce a cursor that skips or repeats rows — intermittently, and only in season.

`offset` is retained for the list screen, because staff genuinely ask for "page 3", and it is capped:

```sql
-- Beyond 10,000 rows deep, offset stops being viable.
if p_offset > 10000 then
  raise exception 'Narrow your filters to reach these records'
    using errcode = '22023', hint = 'Add a date range or a class filter.';
end if;
```

**Counts are estimated above a threshold.** `count(*)` over a filtered 50 M-row table is a scan. Exact
below 10,000, estimated above:

```sql
create or replace function adm.estimate_count(p_query text) returns bigint
language plpgsql stable set search_path = '' as $$
declare v_plan json; begin
  execute 'explain (format json) ' || p_query into v_plan;
  return (v_plan -> 0 -> 'Plan' ->> 'Plan Rows')::bigint;
end $$;
```

The UI shows `~12,400 records` rather than a wrong precise number, and switches to exact once filters
narrow it.

---

## 8.2 Materialised views

Six. Each replaces a query that would otherwise run per dashboard load per user per morning across
5,000 tenants.

```sql
create materialized view adm.mv_funnel as
select
  h.school_id, a.academic_session_id, a.class_id,
  date_trunc('day', h.entered_at) as day,
  h.to_category as category,
  count(distinct h.application_id) as entered,
  percentile_cont(0.5) within group (order by h.duration_seconds) as median_seconds
from adm.application_stage_history h
join adm.applications a on a.id = h.application_id
where h.entered_at > now() - interval '400 days'
group by 1,2,3,4,5;

create unique index on adm.mv_funnel (school_id, academic_session_id, class_id, day, category);
```

| View | Answers | Refresh |
|---|---|---|
| `mv_funnel` | Stage-wise counts and median dwell | 15 min |
| `mv_source_performance` | Leads, admissions, conversion, **days-to-close**, cost | hourly |
| `mv_seat_summary` | Fill and quota shortfall per class | 5 min |
| `mv_daily_admissions` | Daily / weekly / monthly / yearly counts | hourly |
| `mv_revenue` | Collected, pending, at risk | 15 min |
| `mv_ageing` | Applications bucketed by days-in-stage | 15 min |

**`refresh materialized view concurrently`**, which requires the unique index above and does not lock
readers. Without `concurrently` a 15-minute refresh takes an exclusive lock and every dashboard in
the system stalls.

**Refresh is filtered to active tenants.** A school that has not logged in for a month does not need
its funnel recomputed every fifteen minutes:

```sql
-- refresh only partitions/tenants touched in the last 24h
create table adm.metrics_dirty (school_id uuid primary key, marked_at timestamptz not null default now());
```

Triggers on `applications` and `seat_allocations` mark the tenant dirty; the refresh job reads the
list and clears it. At 5,000 tenants in the Indian admission season perhaps 800 are active on any
given day, so this is roughly a 6× reduction in refresh cost.

---

## 8.3 Reporting views

The brief's ten reporting requirements, mapped:

| Requirement | Source |
|---|---|
| Daily admissions | `mv_daily_admissions` |
| Monthly admissions | Same, rolled up |
| Revenue | `mv_revenue` |
| Conversion rate | `mv_funnel` |
| Seat occupancy | `mv_seat_summary` / `v_seat_matrix` |
| Pending verification | Live query — the partial index makes it milliseconds |
| Pending fee | Live query on `offers` where `amount_paid < amount_due` |
| Interview success rate | `v_interview_analysis` |
| Source analysis | `mv_source_performance` |
| Campaign analysis | `v_campaign_performance` |

**Queues are live; aggregates are materialised.** A "pending verification" number that is 15 minutes
stale sends a verifier to an empty queue. A conversion rate that is 15 minutes stale changes nothing.

**Every report groups by the tenant's timezone**, never UTC:

```sql
date_trunc('day', h.entered_at at time zone s.timezone)
```

An Indian school's evening walk-ins land after 18:30 UTC and would split across two report days
otherwise — a bug that shows up as "Monday's numbers are wrong".

---

## 8.4 Caching

| Layer | What | TTL | Invalidated by |
|---|---|---|---|
| Postgres | Query plans, shared buffers | — | — |
| Materialised views | Aggregates | 5–60 min | Refresh job |
| Next.js `unstable_cache` | Config: stages, rules, classes, document types, templates | 1 h | Tag on write |
| React Query | List and detail data | 30 s stale | Mutation + realtime |
| CDN | Static assets, sample documents | 1 y | Content hash |
| Browser | Signed URLs | Until TTL | — |

**Config is cached aggressively because it changes rarely and is read constantly.** Pipeline stages
are read on every board render; document types on every checklist; merge fields on every print. A
tag-based invalidation on write keeps them correct.

**Never cached:** seat counts, approval queues, payment state, permission checks. Every one is a
number someone acts on immediately.

---

## 8.5 Connection pooling

Supabase Supavisor, **transaction mode** for the app, session mode only for migrations.

| Setting | Value | Why |
|---|---|---|
| Pool mode | Transaction | Serverless functions each want a connection; session mode exhausts the pool |
| Pool size | 15 per instance | |
| `statement_timeout` | 15 s app, 300 s jobs | A runaway dashboard query must not hold a connection |
| `idle_in_transaction_session_timeout` | 30 s | The commonest cause of pool exhaustion |
| `lock_timeout` | 5 s | Fail fast rather than queue behind a long DDL |

**Transaction mode forbids prepared statements and session-level `set`.** Two consequences the
application must respect: no `set local role`, and RLS context comes from the JWT rather than a
session variable. This is already how the codebase works; stating it because a future "just set a
session variable" fix would break silently under load.

---

## 8.6 Bulk operations

**Import** — the only genuine bulk write path:

```
upload → parse to a staging table (unlogged) → validate in one pass
       → report errors → user fixes in the grid
       → insert ... select from staging, in batches of 1,000
       → drop staging
```

`unlogged` staging tables skip WAL, roughly halving import time. They are lost on crash, which is
correct — a crashed import should restart, not resume from an unknown point.

For imports above 5,000 rows the target partition's non-unique indexes are dropped and rebuilt after
load. Unique indexes stay, because they are the validation.

**Bulk update** capped at 500 records per operation (`ux/07-interaction-patterns.md` §7.4), chunked
server-side, with per-record results. A 3,000-row bulk stage move as one statement is a lock held
long enough to stall the board for every other user in the tenant.

---

## 8.7 Query budgets

| Query | Budget p95 |
|---|---|
| Pipeline board, 50 k applications | 800 ms |
| Application list with filters | 500 ms |
| Application detail + tabs | 400 ms |
| Verification queue | 400 ms |
| Seat matrix | 300 ms |
| Dashboard tile (materialised) | 200 ms |
| Search | 300 ms |
| Permission check | 5 ms |
| Seat allocation | 100 ms |

**Enforced, not hoped for.** `pg_stat_statements` is reviewed weekly; anything whose mean exceeds its
budget either gets an index with a written justification (`05-indexes-and-search.md`) or moves to a
materialised view. A CI check fails the build if a new migration adds a query plan with a sequential
scan on any table above 1 M rows.

---

## 8.8 Backup and recovery

| Mechanism | Coverage | RPO | RTO |
|---|---|---|---|
| Supabase PITR | Continuous WAL archiving, 7-day window (upgradeable to 28) | < 2 min | 30–120 min |
| Daily physical backup | Full cluster, 30-day retention | 24 h | 1–3 h |
| Weekly logical export | `pg_dump` per tenant, to object storage, 90-day retention | 7 d | Per-tenant restore |
| Cold archive | Parquet, per tenant per month, indefinite | — | Hours |

**PITR is the primary mechanism and the only one that meets a real RPO.** The daily backup exists
because PITR cannot recover from a corruption that predates the window.

### Per-tenant restore

The scenario that actually happens is not "the database died" — it is *"a school deleted a season's
enquiries."* Cluster-level PITR cannot fix that without rolling back 4,999 other tenants.

```
1. Restore the cluster to a scratch instance at T-minus.
2. pg_dump --schema=adm --table='adm.*' with `where school_id = <tenant>`.
3. Diff against live; restore only the affected rows.
4. Reconcile sequences and audit the restore as a single event.
```

Which is why weekly per-tenant logical exports exist: for the common case they turn a multi-hour
cluster operation into a targeted restore. Soft delete (`01-standards.md` §1.4) handles the
30-day-window version of this without any restore at all.

**Restores are rehearsed quarterly.** An untested backup is a hypothesis.

### What backup does not cover

Storage objects are **not** in the database backup. Documents, photos and generated PDFs need their
own bucket versioning and cross-region replication, and a restored database pointing at deleted files
is a working index of missing evidence.

---

## 8.9 Retention

| Data | Hot | Then |
|---|---|---|
| Unconverted leads, no activity | 24 months | Anonymise — keep counts, drop PII |
| Converted leads | Life of the student | — |
| Applications: rejected / withdrawn | 7 years | Archive |
| Applications: admitted | Life of student + 7 years | — |
| Documents | Per type; TC and birth certificate permanent | Others per policy |
| Stage history | 7 years | Cold |
| Activity | 24 months | Cold |
| Delivery log | 13 months | Delete |
| Audit | 7 years, cold after 13 months | Retain |
| Payments | **Never deleted** | — |

**Anonymisation, not deletion, for stale leads.** Deleting them destroys three years of funnel
history. Nulling name, phone, email and address while keeping source, class, dates and stage
transitions preserves every report and satisfies DPDP's storage-limitation principle.

---

## 8.10 Scaling beyond the target

The design holds to roughly 5× the stated target without structural change. Past that, in order:

**1. Read replicas** — reports, exports and dashboards to a replica; writes stay primary. The
materialised views make this straightforward because reports already read derived tables.

**2. Partition the remaining hot tables** — `applications` and `application_documents` by
`academic_session_id` once a tenant exceeds ~5 M applications. The FK cost noted in
`02-schema-lead-application.md` §2.4 applies, so this is deferred until it is genuinely needed.

**3. Tenant sharding** — the largest tenants to dedicated projects. `school_id` is on every table and
every policy, so a tenant is extractable without a schema change. This is the escape hatch that
`school_id`-on-everything buys.

**4. Cold storage for closed sessions** — a session five years old moves to Parquet and is queryable
only through an explicit archive path.

**5. Separate the audit database** — `iam.audit_log` at 750 M rows is a candidate for its own
instance with a different retention and backup profile. It has no foreign keys into business tables
by design, which is what makes this possible.

**What would require a rewrite, and is therefore designed in now:** the tenant column, soft delete,
the org axis, versioning, append-only audit, and partition keys on the four unbounded tables. Adding
any of those to a live 50 M-row table later is a multi-day outage. That is the whole reason
`00-README.md` §0.3 argues about columns as carefully as it does.

---

## 8.11 Monitoring

| Metric | Alert |
|---|---|
| p95 query time by endpoint | > budget for 5 min |
| Connection pool utilisation | > 80% |
| Replication lag | > 30 s |
| Dead tuples on hot tables | > 20% |
| Failed queue items | > 50 in 15 min |
| Dead letters | Any, daily digest |
| Partition headroom | < 2 months ahead |
| Materialised view staleness | > 4× refresh interval |
| Storage growth | > 20% week on week |
| RLS policy count | Any table with 0 policies — **page immediately** |
| Unregistered DLT templates | Any SMS sent without one |
| Over-allocation | Any — **page immediately**; this must be impossible |

The last two are correctness alarms, not performance ones. Over-allocation being impossible is the
module's central promise, and an alert that never fires is the proof.
