# M11 — System Monitoring

> **ADR-P5 restated.** We run on Supabase + Vercel. There is no machine whose `/proc` we can read.
> Every number in this module names its source, and anything we cannot measure is shown as
> `unknown`, never as a plausible-looking gauge. A monitoring screen that invents numbers is worse
> than no monitoring screen, because people act on it.

## M11.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | An operator knows within 60 seconds whether the platform is healthy, degraded, or down, and for whom. |
| BR-2 | Every metric states its source and its age. Stale data is labelled, not silently displayed. |
| BR-3 | Background work is observable: queues, cron jobs, workers, retries and dead letters. |
| BR-4 | Errors are grouped by signature, not listed one by one, with occurrence counts and affected tenants. |
| BR-5 | Incidents are first-class: declared, tracked, communicated, resolved, and reviewed. |
| BR-6 | Alerts reach a human through a channel they will actually see, with escalation if unacknowledged. |
| BR-7 | Per-tenant health is visible — "the platform is fine but this school is broken" is a real and common state. |
| BR-8 | Monitoring must never itself take the platform down: probes are bounded, sampled and isolated. |

## M11.2 What we can actually measure

| Requested | Real source | Availability |
|---|---|---|
| CPU | Supabase Metrics API (`/customer/v1/privileged/metrics`, Prometheus format) — database CPU only. Vercel functions have no exposed CPU. | ✅ database · ⛔ app |
| Memory | Supabase Metrics API (DB memory), Vercel function memory from invocation logs | ✅ database · ▲ app (per-invocation) |
| Storage | Supabase Storage API + `pg_database_size()` + per-tenant `school_settings.storage_used_mb` ✅ | ✅ |
| Database | `pg_stat_database`, `pg_stat_activity`, `pg_stat_statements`, connection counts, replication lag, cache-hit ratio, lock waits, longest transaction | ✅ rich |
| API | our own synthetic probes + Vercel Observability (invocations, duration p50/p95/p99, error rate, cold starts) | ✅ |
| Queue | our own tables: `message_outbox` (foundation §09), `platform.jobs`, `report_runs` | ✅ exact |
| Cron jobs | our own `platform.job_runs` written by every scheduled function | ✅ exact |
| Realtime | Supabase Realtime metrics (connections, channels, messages) | ✅ |
| Cache | our own hit/miss counters for the settings/flags/session caches | ✅ |
| Failed jobs | our own tables | ✅ exact |
| Performance | synthetic probes (login, dashboard, list, write) + real-user vitals from the tenant app | ✅ |
| Backup status | Supabase backup API / PITR status + our own `tenant_backups` (§M2) | ✅ |
| Server status | Vercel + Supabase status pages ingested via their status APIs | ✅ (third-party truth) |

Everything above that is ⛔ or ▲ is displayed as such. That honesty is the feature.

## M11.3 Functional requirements

Live health board · component status with source and age · synthetic probe results and history ·
database insight (connections, slow queries, locks, size, bloat, index usage) · queue depth and
age · cron run history with duration and outcome · worker heartbeats · error grouping with
signatures, counts, first/last seen, affected tenants and stack traces · incident declaration,
timeline, status-page publishing and post-mortem · alert rules with thresholds, channels and
escalation · on-call rota · per-tenant health scores · maintenance-window awareness (do not alert
during a planned window) · capacity trends.

## M11.4 User stories

| As a | I want | So that |
|---|---|---|
| SRE | one board showing every component with its true source | I trust what I am looking at during an incident |
| SRE | queue depth and oldest-message age | I see a backlog forming before customers do |
| SRE | errors grouped by signature with tenant counts | I fix the one bug affecting 40 schools, not chase 400 log lines |
| On-call | to be paged with escalation if I do not acknowledge | nothing is missed at 03:00 |
| Support lead | a per-tenant health view | I answer "is it just us?" instantly |
| Owner | incident history and MTTR | I know our reliability trend |
| Everyone | no alerts during a planned maintenance window | alert fatigue does not set in |

## M11.5 UI wireframe description

**Health board**

```
Platform health                          Auto-refresh 30 s · updated 12 s ago
┌ Overall ─────────────────────────────────────────────────────────────────┐
│ ● Operational        3 components degraded · 0 down · 1 open incident    │
└──────────────────────────────────────────────────────────────────────────┘
┌ Component ─────┬ State ─────┬ Metric ──────────┬ Source ─────────┬ Age ──┐
│ Web app        │ ●Healthy   │ p95 412 ms       │ synthetic probe │ 24 s  │
│ API / actions  │ ●Healthy   │ err 0.12%        │ Vercel Obs.     │ 61 s  │
│ Database       │ ⚠Degraded  │ CPU 78% · 84/100 │ Supabase Metrics│ 43 s  │
│                │            │ conns · lag 1.2s │                 │       │
│ Storage        │ ●Healthy   │ 812 GB / 2 TB    │ Supabase API    │ 5 m   │
│ Realtime       │ ●Healthy   │ 1,204 conns      │ Supabase Metrics│ 43 s  │
│ Message queue  │ ⚠Degraded  │ 4,182 pending ·  │ our tables      │ 8 s   │
│                │            │ oldest 14 m      │                 │       │
│ Cron           │ ●Healthy   │ 12/12 last 24 h  │ our tables      │ 8 s   │
│ Email (Resend) │ ●Healthy   │ 99.7% 24 h       │ provider API    │ 2 m   │
│ SMS (MSG91)    │ ⚠Degraded  │ 94.1% 24 h       │ provider API    │ 2 m   │
│ Payments       │ ●Healthy   │ 99.9%            │ provider API    │ 2 m   │
│ App memory     │ ○Unknown   │ not measurable   │ —               │ —     │
│ Backups        │ ●Healthy   │ 03:12 today ✓    │ Supabase + ours │ 6 h   │
└────────────────┴────────────┴──────────────────┴─────────────────┴───────┘
```

`○Unknown` is a first-class state with its own colour. It appears wherever a source genuinely
cannot tell us, and hovering explains why.

**Errors** — grouped signature list:

```
Signature                                    Count  Tenants  First seen  Last     Status
PDFWorkerTimeout: report-render > 60s          412       38  3 d ago     2 m ago  ⚠ Open
23505 duplicate key fee_receipts_receipt_no     96        7  6 h ago     11 m ago ⚠ Open
TypeError: cannot read 'sections' of undefined  41        1  2 h ago     8 m ago  ● Assigned
```

**Incident** — declare → severity → affected components → timeline (auto-populated with alerts and
deploys, plus manual updates) → customer communication (draft, publish to status page, notify
affected tenants) → resolve → post-mortem template.

**Jobs & queues** — table per queue with depth, oldest age, throughput, failure rate, dead-letter
count, and per-job-kind drill-down with a retry-failed action.

## M11.6 Navigation flow

```
/monitoring ──┬ component tile → /monitoring/health#component (history, probes, raw samples)
              ├ /monitoring/database    connections, slow queries, locks, sizes, index usage
              ├ /monitoring/jobs        queues, cron runs, workers, dead letters, retry
              ├ /monitoring/errors ──── signature → occurrences → stack → affected tenants
              │                          → [Create incident] [Link to ticket] [Ignore rule]
              ├ /monitoring/incidents ─ list → detail (timeline, comms, post-mortem)
              ├ /monitoring/alerts      rules, channels, escalation, on-call rota, silence
              └ /monitoring/tenants     per-tenant health scores, worst-first
```

## M11.7 Database tables

```sql
create table if not exists platform.health_components (
  key          text primary key,          -- 'database' | 'queue' | 'email'
  name         text not null,
  category     text not null,             -- 'core'|'provider'|'worker'
  source       text not null,             -- 'supabase_metrics'|'vercel'|'synthetic'|'internal'|'none'
  is_measurable boolean not null default true,
  unmeasurable_reason text,
  degraded_threshold jsonb not null default '{}'::jsonb,
  down_threshold     jsonb not null default '{}'::jsonb,
  affects_tenants boolean not null default true,
  sort_order   integer not null default 0
);

create table if not exists platform.health_checks (
  id           bigint generated always as identity primary key,
  component    text not null references platform.health_components(key) on delete cascade,
  state        text not null check (state in ('healthy','degraded','down','unknown')),
  metrics      jsonb not null default '{}'::jsonb,
  source       text not null,
  latency_ms   integer,
  detail       text,
  checked_at   timestamptz not null default now()
);
create index if not exists idx_health_checks_component
  on platform.health_checks(component, checked_at desc);
-- Partitioned monthly; raw samples kept 30 days, then rolled into metric_snapshots (§M1).

create table if not exists platform.job_runs (
  id           uuid primary key default gen_random_uuid(),
  job_key      text not null,             -- 'billing.renewals' | 'metrics.rollup'
  kind         text not null default 'cron' check (kind in ('cron','worker','manual','webhook')),
  status       text not null default 'running'
                 check (status in ('running','succeeded','failed','timeout','skipped')),
  started_at   timestamptz not null default now(),
  finished_at  timestamptz,
  duration_ms  integer,
  processed    integer not null default 0,
  failed       integer not null default 0,
  error        text,
  detail       jsonb not null default '{}'::jsonb,
  worker_id    text,
  scheduled_for timestamptz
);
create index if not exists idx_job_runs_key on platform.job_runs(job_key, started_at desc);
create index if not exists idx_job_runs_failed
  on platform.job_runs(started_at desc) where status in ('failed','timeout');

create table if not exists platform.job_schedules (
  job_key      text primary key,
  cron         text not null,
  timezone     text not null default 'UTC',
  is_enabled   boolean not null default true,
  timeout_seconds integer not null default 300,
  expected_max_duration_ms integer,
  alert_on_failure boolean not null default true,
  alert_if_missed_minutes integer,           -- dead-man switch
  last_run_at  timestamptz, last_success_at timestamptz,
  consecutive_failures smallint not null default 0
);

create table if not exists platform.error_groups (
  id            uuid primary key default gen_random_uuid(),
  signature     text not null unique,        -- hash of type + normalised message + top frame
  error_type    text not null,
  message       text not null,
  culprit       text,                        -- file:function
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  occurrences   integer not null default 1,
  tenant_count  integer not null default 0,
  user_count    integer not null default 0,
  status        text not null default 'open'
                  check (status in ('open','assigned','resolved','ignored','regressed')),
  assignee_id   uuid references platform.operators(id) on delete set null,
  incident_id   uuid,
  release       text,
  level         text not null default 'error' check (level in ('warning','error','fatal')),
  sample        jsonb not null default '{}'::jsonb,   -- one representative stack + context
  resolved_at   timestamptz, resolved_in_release text,
  created_at    timestamptz not null default now()
);
create index if not exists idx_error_groups_open
  on platform.error_groups(last_seen_at desc) where status in ('open','regressed');
create index if not exists idx_error_groups_occurrences
  on platform.error_groups(occurrences desc);

create table if not exists platform.error_events (
  id          bigint generated always as identity primary key,
  group_id    uuid not null references platform.error_groups(id) on delete cascade,
  school_id   uuid references public.schools(id) on delete set null,
  user_ref    text,
  request_id  uuid,
  route       text, method text, status_code smallint,
  context     jsonb not null default '{}'::jsonb,
  occurred_at timestamptz not null default now()
);
create index if not exists idx_error_events_group on platform.error_events(group_id, occurred_at desc);
create index if not exists idx_error_events_school on platform.error_events(school_id, occurred_at desc);
-- Sampled: 100% of new signatures, then 1-in-N per signature per minute.

create table if not exists platform.incidents (
  id            uuid primary key default gen_random_uuid(),
  reference     text unique,                 -- 'INC-2026-014'
  title         text not null,
  severity      text not null check (severity in ('sev1','sev2','sev3','sev4')),
  status        text not null default 'investigating'
                  check (status in ('investigating','identified','monitoring','resolved','postmortem')),
  components    text[] not null default '{}',
  affected_tenant_count integer not null default 0,
  affected_tenant_ids uuid[] not null default '{}',
  is_public     boolean not null default false,   -- published to the status page
  started_at    timestamptz not null default now(),
  detected_at   timestamptz,
  identified_at timestamptz, mitigated_at timestamptz, resolved_at timestamptz,
  commander_id  uuid references platform.operators(id) on delete set null,
  summary       text, root_cause text, resolution text,
  postmortem_url text, postmortem_due_at timestamptz,
  created_at    timestamptz not null default now()
);
create index if not exists idx_incidents_open
  on platform.incidents(started_at desc) where status <> 'resolved';

create table if not exists platform.incident_updates (
  id          uuid primary key default gen_random_uuid(),
  incident_id uuid not null references platform.incidents(id) on delete cascade,
  status      text, body text not null,
  is_public   boolean not null default false,
  operator_id uuid references platform.operators(id) on delete set null,
  created_at  timestamptz not null default now()
);

create table if not exists platform.alert_rules (
  id            uuid primary key default gen_random_uuid(),
  key           text not null unique,
  name          text not null,
  component     text references platform.health_components(key) on delete cascade,
  metric        text not null,
  operator      text not null check (operator in ('gt','gte','lt','lte','eq')),
  threshold     numeric not null,
  for_minutes   smallint not null default 5,      -- sustained duration before firing
  severity      text not null default 'warning' check (severity in ('info','warning','critical')),
  channels      text[] not null default '{in_app}',  -- in_app,email,sms,push,webhook,pagerduty
  target_roles  text[] not null default '{sre}',
  escalate_after_minutes smallint,
  escalate_to_roles text[] not null default '{owner}',
  suppress_during_maintenance boolean not null default true,
  is_enabled    boolean not null default true,
  created_at    timestamptz not null default now()
);

create table if not exists platform.alerts (
  id          uuid primary key default gen_random_uuid(),
  rule_id     uuid references platform.alert_rules(id) on delete set null,
  component   text, metric text,
  observed    numeric, threshold numeric,
  severity    text not null,
  status      text not null default 'firing'
                check (status in ('firing','acknowledged','resolved','suppressed')),
  acknowledged_by uuid references platform.operators(id) on delete set null,
  acknowledged_at timestamptz,
  resolved_at timestamptz,
  incident_id uuid references platform.incidents(id) on delete set null,
  notified    jsonb not null default '[]'::jsonb,
  fired_at    timestamptz not null default now()
);
create index if not exists idx_alerts_firing on platform.alerts(fired_at desc) where status = 'firing';

create table if not exists platform.oncall_rota (
  id          uuid primary key default gen_random_uuid(),
  operator_id uuid not null references platform.operators(id) on delete cascade,
  starts_at   timestamptz not null, ends_at timestamptz not null,
  level       smallint not null default 1,
  created_at  timestamptz not null default now()
);
create index if not exists idx_oncall_window on platform.oncall_rota(starts_at, ends_at);

create table if not exists platform.tenant_health (
  school_id     uuid primary key references public.schools(id) on delete cascade,
  score         smallint not null default 100 check (score between 0 and 100),
  error_rate    numeric(6,3) not null default 0,
  p95_ms        integer,
  failed_jobs   integer not null default 0,
  quota_pressure numeric(5,2) not null default 0,
  last_activity_at timestamptz,
  open_tickets  smallint not null default 0,
  computed_at   timestamptz not null default now()
);
create index if not exists idx_tenant_health_worst on platform.tenant_health(score);
```

## M11.8 Relationships

```
health_components 1──N health_checks          cascade
alert_rules       1──N alerts                 set null
alerts            N──1 incidents              set null (alerts roll up into an incident)
incidents         1──N incident_updates       cascade
error_groups      1──N error_events           cascade
error_groups      N──1 incidents              soft link
job_schedules     1──N job_runs               by job_key
public.schools    1──1 tenant_health          cascade
public.schools    1──N error_events           set null
platform.tickets (§M9) ──→ incidents          soft link
```

## M11.9 Indexes

Inline. `health_checks` and `error_events` are the two high-write tables and are **partitioned by
month**, with raw retention of 30 days rolling into `metric_snapshots` (§M1). Error ingestion is
sampled — 100% of first-occurrence signatures, then rate-limited per signature — so a runaway loop
in one tenant cannot write ten million rows. The open-work indexes (`idx_alerts_firing`,
`idx_error_groups_open`, `idx_job_runs_failed`, `idx_incidents_open`) are all partial, because the
board only ever queries the small open set.

## M11.10 API design

```ts
getHealthBoard(): Promise<HealthBoard>                 // cached 15 s, per-component age included
getComponentHistory(key, range): Promise<HealthPoint[]>
runProbe(component): ActionResult<ProbeResult>         // manual re-check

getDatabaseInsight(): Promise<{ connections; slowQueries; locks; sizes; cacheHitRatio; lag }>
getQueues(): Promise<QueueStat[]>
listJobRuns(filter, page) / retryJob(runId) / runJobNow(jobKey) / setJobEnabled(jobKey, enabled)

listErrorGroups(filter, page) / getErrorGroup(id) / assignError(id, operatorId)
resolveError(id, release) / ignoreError(id, reason) / linkErrorToIncident(id, incidentId)

listIncidents(filter) / declareIncident(input) / updateIncident(id, { status, body, isPublic })
resolveIncident(id, { rootCause, resolution }) / publishStatusUpdate(id, body)

listAlertRules / upsertAlertRule / testAlertRule(id)
acknowledgeAlert(id) / silenceAlerts({ component, minutes, reason })
getOncall(): Promise<Operator[]> / setOncall(rota)

getTenantHealth(filter): Promise<TenantHealthRow[]>
```

Ingestion (not console-facing): `POST /api/internal/errors` (signed, from the app's error
boundary), Edge Function `platform-health` for probes and provider polling, and every scheduled
function writing its own `job_runs` row via `platform.begin_job()` / `platform.end_job()`.

## M11.11 Validation rules

Component keys from a fixed registry · thresholds numeric with a unit declared · `for_minutes`
1–60 · alert channels must be configured providers (§M8) · escalation target must differ from the
primary · incident severity requires affected components · a public status update requires an
owner or SRE and is reviewed before publishing · silence windows ≤ 24 hours with a reason ·
probe timeout ≤ 10 seconds (a probe must never become the outage) · error ingestion payload ≤ 32
KB with PII scrubbed before storage.

## M11.12 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| View health board | ✓ | ✓ | ▲ status only | ▲ status only | ✓ | ✓ | — | ✓ |
| Database insight | ✓ | ▲ | — | — | — | ✓ | — | ▲ |
| View errors | ✓ | ✓ | — | ▲ counts | ✓ | ✓ | — | ✓ |
| Assign / resolve errors | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| View jobs / queues | ✓ | ✓ | ▲ billing jobs | — | ✓ | ✓ | — | ✓ |
| Retry / run job | ✓ | ✓ | ▲ billing jobs | — | — | ✓ | — | — |
| Declare incident | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Publish status update | ✓ | ✓ | — | — | — | ✓ | — | — |
| Edit alert rules | ✓ | ✓ | — | — | — | ✓ | — | — |
| Acknowledge / silence | ✓ | ✓ | — | — | ✓ | ✓ | — | — |
| Manage on-call rota | ✓ | ✓ | — | — | — | ✓ | — | — |
| Tenant health view | ✓ | ✓ | — | ✓ | ✓ | ✓ | ✓ | ✓ |

## M11.13 Notifications

**Operators:** alert fired (channels per rule; SEV1 → push + SMS + email + PagerDuty) ·
unacknowledged after N minutes → escalate · alert resolved · new error signature affecting more
than 5 tenants · error regression (a resolved signature reappears in a new release) · cron job
failed or missed (dead-man switch) · queue depth or oldest-message age past threshold · backup
failed (critical) · incident declared / status changed / resolved · post-mortem due in 48 hours.

**Tenants:** status-page updates for public incidents · targeted notification when an incident
affects specifically them ("report generation is delayed for your school") · resolution notice.
Tenant-facing messages go out through §M13, never ad hoc.

## M11.14 Automation rules

| Trigger | Action |
|---|---|
| Every 30 s | synthetic probes: login, dashboard read, list query, write round trip, file signed-URL |
| Every 60 s | poll Supabase Metrics and Vercel Observability; poll provider status APIs every 2 min |
| Every 60 s | evaluate `alert_rules` against the latest samples with `for_minutes` sustain logic |
| Alert fires | notify per rule, respecting maintenance suppression and existing silences |
| Alert unacknowledged past `escalate_after_minutes` | escalate to the next level and the on-call |
| 3+ alerts on related components within 10 min | propose an incident (one click to declare) |
| Cron job misses its window (dead-man) | alert — a job that never starts is invisible without this |
| Job fails 3 times consecutively | disable, alert, require manual re-enable |
| New error signature | create a group, notify if it affects >5 tenants in 10 minutes |
| Resolved signature reappears | status → `regressed`, notify the resolver |
| Incident resolved | post-mortem task due in 5 business days for SEV1/SEV2 |
| Hourly | recompute `tenant_health` scores |
| Nightly | roll raw health samples into `metric_snapshots`, drop partitions past retention |

## M11.15 Reports

Uptime per component (monthly, with the SLA number we publish) · incident history with MTTD, MTTA,
MTTR by severity · alert volume and noise ratio (fired vs actionable) · error trends by release ·
job reliability and duration trends · queue throughput and backlog history · database growth and
capacity forecast · slowest queries over time · per-tenant reliability (for enterprise SLA reporting).

## M11.16 Dashboard widgets

`panel.system_health` (the §M1 tile, sourced here) · `kpi.uptime_30d` `kpi.error_rate`
`kpi.queue_depth` `kpi.failed_jobs` `kpi.open_incidents` `kpi.p95_latency` ·
`chart.error_trend` `chart.latency_trend` `chart.queue_depth` ·
`list.firing_alerts` `list.failed_jobs` `list.top_errors` `list.unhealthy_tenants`.

## M11.17 Edge cases

| Case | Handling |
|---|---|
| The monitoring system itself is down | an external uptime service (independent of our stack) probes the health endpoint and pages directly; the board shows `unknown` rather than `healthy` when samples stop arriving |
| Provider metrics API rate-limited | back off, mark the component `unknown` with the age, never fabricate |
| Alert storm during a real outage | alerts deduplicate by component within a 10-minute window and roll into one incident |
| Maintenance window active | alerts suppressed per rule, but SEV1 always pages (a real outage during maintenance is still an outage) |
| A single tenant's bad data causes an error loop | error ingestion is rate-limited per signature and per tenant; the group shows `tenant_count = 1`, which correctly de-prioritises it platform-wide while flagging that tenant |
| Clock skew between probe and DB | all timestamps from the database; probes send their own `started_at` for latency only |
| Deploy causes a transient error spike | error groups carry `release`; the board shows a deploy marker so a spike is attributable |
| On-call rota has a gap | rota validation refuses gaps; if one exists, alerts escalate straight to the owner |
| Post-mortem never written | the task nags weekly and appears on the owner's attention queue |
| Long-running job appears hung | `expected_max_duration_ms` triggers a warning; the job's own heartbeat distinguishes slow from dead |
| Silenced alert masks a real problem | silences expire (≤ 24 h), are listed prominently, and require a reason |

## M11.18 Error handling

| Code | Cause | UI |
|---|---|---|
| `EO_PROBE_TIMEOUT` | probe exceeded its budget | component `unknown`, retried, not marked down on a single miss |
| `EO_METRICS_UNAVAILABLE` | provider API failure | `unknown` state with the reason and the last good sample's age |
| `EO_JOB_TIMEOUT` | job exceeded `timeout_seconds` | run marked `timeout`, alert, safe to retry |
| `EO_ALERT_CHANNEL_FAILED` | notification could not be delivered | fall back to the next channel, and always to in-app; failure itself alerts |
| `EO_INCIDENT_PUBLIC_REQUIRES_APPROVAL` | publishing to the status page | routes to owner/SRE approval |

## M11.19 Acceptance criteria

- [ ] Every component on the board names its source and the age of its data; components we cannot measure show `unknown` with a reason, not a number.
- [ ] Killing the database makes the board show `down` within 60 seconds and pages the on-call within 90 seconds.
- [ ] Stopping the metrics collector makes every tile go `unknown` — nothing keeps showing stale green.
- [ ] A cron job that fails to start is detected by the dead-man switch within its configured window.
- [ ] Errors group correctly: 400 occurrences of one bug across 38 tenants appear as one row with accurate counts.
- [ ] An alert unacknowledged for 10 minutes escalates to the next on-call level.
- [ ] Alerts are suppressed during a maintenance window except SEV1.
- [ ] Declaring an incident links its alerts, errors and tickets, and publishing an update reaches the status page and affected tenants.
- [ ] Probes never consume more than 1% of platform capacity and cannot themselves cause an outage (load-tested).
- [ ] Per-tenant health identifies a school with a high error rate while the platform is otherwise healthy.

## M11.20 Future enhancements

OpenTelemetry tracing end to end with trace links from an error to its span · SLO/error-budget
tracking with burn-rate alerts · capacity forecasting and autoscaling recommendations · chaos
drills · a public status page with subscriber notifications · anomaly detection on metrics rather
than fixed thresholds · deploy correlation (automatic rollback proposal when error rate jumps
after a release) · synthetic journeys per tenant tier · cost observability alongside performance.

## M11.20b Folder structure

```
src/app/(super)/monitoring/
├── page.tsx                health board
├── health/[component]/page.tsx
├── database/page.tsx
├── jobs/ page.tsx [jobKey]/page.tsx queues/ dead-letters/
├── errors/ page.tsx [groupId]/page.tsx
├── incidents/ page.tsx new/page.tsx [incidentId]/page.tsx
├── alerts/ page.tsx rules/ oncall/ silences/
└── tenants/page.tsx        per-tenant health

src/features/platform/monitoring/
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts     getHealthBoard, componentHistory, databaseInsight, queues, errors, incidents
├── actions.ts     probes, job control, error triage, incident lifecycle, alert rules, oncall
├── sources/       supabase-metrics.ts vercel.ts providers.ts internal.ts synthetic.ts
├── evaluate.ts    alert rule evaluation with sustain + suppression
├── grouping.ts    error signature computation
├── widgets.ts
└── components/
    ├── health-board.tsx component-row.tsx source-badge.tsx age-badge.tsx unknown-state.tsx
    ├── db-insight-panel.tsx slow-query-table.tsx connection-gauge.tsx
    ├── queue-table.tsx job-run-table.tsx job-timeline.tsx dead-letter-table.tsx
    ├── error-group-table.tsx error-detail.tsx stack-trace.tsx affected-tenants.tsx
    ├── incident-form.tsx incident-timeline.tsx status-update-composer.tsx postmortem-template.tsx
    ├── alert-rule-editor.tsx firing-alerts-panel.tsx oncall-rota.tsx silence-dialog.tsx
    └── tenant-health-table.tsx

src/app/api/internal/errors/route.ts     signed ingestion endpoint
supabase/functions/platform-health/      probes, provider polling, alert evaluation
supabase/migrations/0042_platform_monitoring.sql
```
