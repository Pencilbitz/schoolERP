# M12 — Platform Reports

## M12.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Every list in the console exports to CSV, Excel and PDF with the columns and filters the operator is looking at. |
| BR-2 | Financial reports reconcile to the ledger (§M4) to the paisa — there is one revenue number, not one per report. |
| BR-3 | Board-level reports (revenue, growth, churn, reliability) are produced on a schedule and delivered without anyone remembering. |
| BR-4 | An operator can build a report without engineering: dataset, columns, filters, grouping, totals. |
| BR-5 | Reports respect operator permissions — a sales operator's export cannot contain revenue detail they cannot see on screen. |
| BR-6 | A 500,000-row export completes without blocking a request or timing out. |
| BR-7 | Every export of tenant or personal data is logged and, above a threshold, alerted. |

## M12.2 Functional requirements

Report library by category · parameterised runner · async generation with progress and
notification · scheduled delivery (cron, recipients, format) · report builder (dataset, columns,
filters, group-by, aggregates, sort) · saved reports (personal and shared) · run history with
downloads and expiry · inline "export this view" from every list · board pack (multiple reports
into one PDF) · data dictionary so operators know what a column means.

## M12.3 User stories

| As a | I want | So that |
|---|---|---|
| Owner | a monthly board pack emailed on the 1st | I stop asking someone to assemble it |
| Billing | a GST-ready invoice register per period | filing is a download |
| Sales | new tenants by source and plan this quarter | I measure the funnel |
| CSM | tenants with declining usage | I intervene before renewal |
| SRE | uptime and incident report per month | we publish an honest SLA number |
| Any operator | to export exactly what I am looking at | the export never disagrees with the screen |
| Owner | large exports logged and alerted | data leaving the platform is visible |

## M12.4 UI wireframe description

**Library**

```
Reports                                    [Builder] [Scheduled] [My runs] [+ New]
┌ Revenue ──────────────┬ Tenants ─────────────┬ Usage ────────────────┐
│ ★ MRR waterfall       │ ★ Tenant roster      │ Storage by tenant     │
│   Invoice register    │   New tenants        │ SMS / email usage     │
│   Ageing              │   Churn analysis     │ API usage             │
│   Collections         │   Lifecycle funnel   │ Quota pressure        │
│   Tax / GSTR-1        │   Dormant tenants    │                       │
├ Support ──────────────┼ Reliability ─────────┼ Governance ───────────┤
│   SLA compliance      │   Uptime by component│   Operator activity   │
│   Agent performance   │   Incident history   │   Access log by tenant│
│   CSAT                │   Error trends       │   Impersonation report│
└───────────────────────┴──────────────────────┴───────────────────────┘
Recently run: MRR waterfall (2 h ago) · Ageing (yesterday)
```

**Runner** — parameter form generated from the dataset's filter definitions, a preview of the
first 20 rows with the row count, then format buttons. Large results switch automatically to
async with a progress toast and an in-app notification when ready.

**Builder** — the four-pane designer (dataset · columns · filters · preview) with grouping and
totals, identical in shape to the tenant-side report builder (foundation §11) so operators and
school admins learn one tool.

## M12.5 Navigation flow

```
/reports ──┬ card → /reports/[reportId] (runner) → run → inline result or queued run
           ├ /reports/builder → design → save → appears in the library
           ├ /reports/scheduled → schedule list → edit cron, format, recipients
           └ /reports/runs → history → download (until expiry) → re-run

Any list screen → [Export ▾] → CSV | Excel | PDF | Print
   → small: streams immediately   → large: queued run + notification
```

## M12.6 Database tables

```sql
create table if not exists platform.report_definitions (
  id          uuid primary key default gen_random_uuid(),
  code        text unique,                  -- 'revenue.mrr_waterfall' (null for user-built)
  name        text not null,
  description text,
  category    text not null,                -- 'revenue'|'tenants'|'usage'|'support'|'reliability'|'governance'
  dataset     text not null,                -- key in the dataset registry
  config      jsonb not null default '{}'::jsonb,  -- columns, filters, groupBy, sort, totals, format
  required_role text not null default 'readonly',
  is_system   boolean not null default false,
  is_active   boolean not null default true,
  owner_id    uuid references platform.operators(id) on delete set null,
  is_shared   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists idx_report_defs_category
  on platform.report_definitions(category) where is_active;

create table if not exists platform.report_schedules (
  id            uuid primary key default gen_random_uuid(),
  definition_id uuid not null references platform.report_definitions(id) on delete cascade,
  name          text not null,
  params        jsonb not null default '{}'::jsonb,
  cron          text not null,
  timezone      text not null default 'Asia/Kolkata',
  format        text not null default 'pdf' check (format in ('csv','xlsx','pdf')),
  recipients    jsonb not null default '[]'::jsonb,   -- operator ids and/or external emails
  is_enabled    boolean not null default true,
  last_run_at   timestamptz, next_run_at timestamptz,
  created_by    uuid references platform.operators(id) on delete set null,
  created_at    timestamptz not null default now()
);
create index if not exists idx_report_schedules_due
  on platform.report_schedules(next_run_at) where is_enabled;

create table if not exists platform.report_runs (
  id            uuid primary key default gen_random_uuid(),
  definition_id uuid references platform.report_definitions(id) on delete set null,
  schedule_id   uuid references platform.report_schedules(id) on delete set null,
  requested_by  uuid references platform.operators(id) on delete set null,
  dataset       text not null,
  params        jsonb not null default '{}'::jsonb,
  format        text not null check (format in ('csv','xlsx','pdf','json','print')),
  status        text not null default 'queued'
                  check (status in ('queued','running','ready','failed','expired','cancelled')),
  row_count     integer,
  storage_path  text,
  size_bytes    bigint,
  duration_ms   integer,
  error         text,
  contains_pii  boolean not null default false,
  expires_at    timestamptz,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);
create index if not exists idx_report_runs_requester
  on platform.report_runs(requested_by, created_at desc);
create index if not exists idx_report_runs_queued
  on platform.report_runs(created_at) where status = 'queued';

create table if not exists platform.report_bundles (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  definition_ids uuid[] not null default '{}',
  cover_template text,
  schedule_id uuid references platform.report_schedules(id) on delete set null,
  created_at  timestamptz not null default now()
);
```

## M12.7 Relationships

```
report_definitions 1──N report_schedules   cascade
report_definitions 1──N report_runs        set null (a run outlives its definition)
report_schedules   1──N report_runs        set null
platform.operators 1──N report_definitions (owner), report_runs (requester)
report_bundles     N──N report_definitions (array, soft)
report_runs        ──→ Storage object (private bucket, signed download)
report_runs        ──→ platform.audit_logs  (every run over the PII threshold)
```

## M12.8 Indexes

Inline. The queue index is partial (`where status = 'queued'`) so the worker's claim is a tiny
scan. Everything else is a listing index. **The datasets themselves are the performance surface**:
each declares the indexes it relies on, and CI asserts an `explain` plan with no sequential scan
on any table above 100k rows.

## M12.9 The dataset registry

A report never writes SQL. It names a dataset that owns the query, the permission and the columns:

```ts
export interface PlatformDataset {
  key: string;                       // 'revenue.invoices'
  label: string;
  category: ReportCategory;
  requiredRole: OperatorRole;        // minimum role
  sensitiveColumns: string[];        // require an elevated role AND audit
  columns: DatasetColumn[];          // key, label, type, format, aggregatable
  filters: FilterDef[];
  build(params, ctx): QueryPlan;     // parameterised, never string-concatenated
  defaultSort: string;
  maxRows: number;
}
```

Foundation datasets:

| Key | Contents |
|---|---|
| `revenue.mrr_movement` | subscription_events aggregated into new/expansion/contraction/churn |
| `revenue.invoices` | invoice register with tax breakdown (GSTR-1 shaped) |
| `revenue.payments` | payments with method, gateway, fee, settlement |
| `revenue.aging` | outstanding by bucket and tenant |
| `revenue.tax` | period tax summary by component and place of supply |
| `tenants.roster` | every tenant with plan, status, counts, dates |
| `tenants.lifecycle` | transitions with reasons |
| `tenants.churn` | cancelled/expired with reason codes and prior MRR |
| `usage.by_tenant` | storage, SMS, email, push, API per period |
| `usage.quota_pressure` | usage as a percentage of entitlement |
| `support.tickets` | ticket register with SLA outcomes |
| `support.agent_performance` | per-agent volume, FRT, CSAT |
| `reliability.uptime` | component uptime per period |
| `reliability.incidents` | incident register with MTTR |
| `governance.operator_activity` | audit rollup per operator |
| `governance.tenant_access` | who accessed which tenant, when, why |

`revenue.*` datasets read the ledger, never recomputed aggregates — that is how BR-2 holds.

## M12.10 API design

```ts
listReports(category?): Promise<ReportDefinition[]>
getReport(id): Promise<ReportDefinition>
runReport(input: { definitionId?; dataset?; params; format }): ActionResult<
  | { kind: 'inline'; filename: string; content: string }
  | { kind: 'queued'; runId: string }>
getRun(runId): Promise<ReportRun>
downloadRun(runId): ActionResult<{ url; expiresAt }>       // signed, 15 minutes
cancelRun(runId): ActionResult<void>
saveReport(input) / updateReport(id, patch) / deleteReport(id) / shareReport(id, shared)
scheduleReport(input) / setScheduleEnabled(id, enabled) / runScheduleNow(id)
exportCurrentView(input: { dataset; columns; filters; sort; format }): ActionResult<…>
listRuns(filter, page): Promise<Paged<ReportRun>>
getDataDictionary(dataset): Promise<DatasetColumn[]>
```

**Execution model** — identical in principle to the tenant-side framework (foundation §11):
≤ 5,000 rows and CSV → streamed inline; anything larger, any Excel or PDF, and every schedule →
`report_runs` row → `platform-reports` Edge Function → private storage → signed URL → notification.
The worker runs **as the requesting operator's role**, so a report can never contain a row the
requester could not see in the console.

## M12.11 Validation rules

Date range ≤ 36 months · at least one column · filter keys must exist in the dataset · row cap
enforced server-side with an explicit refusal (never a silent truncation) · cron validated and
normalised to the schedule's timezone · recipients must be operators or allow-listed external
emails (external recipients require owner approval) · sensitive columns require the elevated role
at **run** time, not save time · file names sanitised · shared reports require a unique name.

## M12.12 Permission matrix

| Action | owner | admin | billing | support_l1 | support_l2 | sre | sales | readonly |
|---|---|---|---|---|---|---|---|---|
| Run revenue reports | ✓ | ✓ | ✓ | — | — | — | ▲ aggregate | ✓ |
| Run tenant reports | ✓ | ✓ | ✓ | ▲ no PII | ✓ | ▲ technical | ✓ | ✓ |
| Run usage reports | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Run support reports | ✓ | ✓ | — | ▲ own | ✓ | — | — | ✓ |
| Run reliability reports | ✓ | ✓ | — | — | ✓ | ✓ | — | ✓ |
| Run governance reports | ✓ | ✓ | — | — | — | — | — | ✓ |
| Sensitive columns (PII, contact) | ✓ | ▲ | ▲ billing contact | — | ▲ with reason | — | ▲ contact | — |
| Build / save report | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ | — |
| Share a report | ✓ | ✓ | ✓ | — | — | — | — | — |
| Schedule a report | ✓ | ✓ | ✓ | — | — | ✓ | — | — |
| External recipients | ✓ | ▲ approval | ▲ approval | — | — | — | — | — |
| Export > 10,000 rows | ✓ | ✓ | ✓ | — | — | — | — | — |

## M12.13 Notifications

Report ready (in-app + email with a signed link) · report failed with the reason and a retry ·
scheduled report delivered (or failed — silence on a failed schedule is how a board meeting gets
stale numbers) · an export exceeding 10,000 rows or containing PII (owner + security) · a
schedule whose owner was deactivated (paused, owner notified) · run expiring in 24 hours.

## M12.14 Automation rules

| Trigger | Action |
|---|---|
| `report_schedules.next_run_at` | enqueue a run, deliver on completion, compute the next occurrence |
| Run completes | store the artefact, sign the URL, notify, set `expires_at` (default 7 days) |
| Run fails | retry once; on second failure notify with the error |
| Nightly | delete expired artefacts and mark runs `expired` |
| Monthly 1st 07:00 | generate and email the board pack |
| Monthly 1st | financial reconciliation report; alert if any variance |
| Owner deactivated | their schedules pause rather than silently continue |
| Dataset changed in a deploy | saved reports referencing removed columns are flagged, not silently broken |

## M12.15 Dashboard widgets

`list.recent_runs` · `kpi.scheduled_reports` · `list.failed_runs` · `panel.board_pack_status`
(was this month's pack generated and delivered?).

## M12.16 Edge cases

| Case | Handling |
|---|---|
| Empty result | still produces a file with headers and a "no rows matched" note — an empty file looks like a bug |
| Row cap exceeded | refused with the actual count and a suggestion to narrow, never truncated |
| Long-running query | 120 s statement timeout in the worker; run fails with a readable reason and the query plan attached for SRE |
| Permission changed between schedule creation and run | evaluated at run time; a demoted owner's schedule yields fewer rows or fails cleanly |
| Multi-currency revenue report | reported in base currency using each invoice's booked `fx_rate` (§M4), with a note stating the method |
| Report spanning a tax-rate change | rates come from the invoice rows, not recomputed |
| Duplicate concurrent runs | deduplicated within 60 s by (definition, params, operator); the second attaches to the first |
| Very wide table in PDF | auto-landscape, then font step-down, then continuation columns |
| Unicode tenant names in CSV | UTF-8 BOM so Excel on Windows renders correctly |
| Download after expiry | run shows `expired` with a re-run button; the artefact is already deleted |
| Schedule during a maintenance window | deferred to after the window rather than failing |
| Dataset removed in a deploy | definitions referencing it are disabled with an explanation, not deleted |

## M12.17 Error handling

`EO_REPORT_TOO_LARGE` · `EO_REPORT_TIMEOUT` (with the plan for SRE) · `EO_REPORT_EXPIRED` ·
`EO_DATASET_FORBIDDEN` (permission lost since save) · `EO_INVALID_FILTER` (field errors on the
parameter form) · `EO_SCHEDULE_INVALID_CRON` · `EO_RECIPIENT_NOT_ALLOWED` (external email without
approval) · storage failure → run `failed` with an incident id and a retry.

## M12.18 Acceptance criteria

- [ ] Every console list exports what is on screen — same columns, same filters, same order, same totals.
- [ ] `revenue.*` reports reconcile to `platform.invoices` and `platform.payments` to the paisa for any period.
- [ ] A 500,000-row export completes asynchronously, notifies the requester, and downloads via an expiring signed URL.
- [ ] A sales operator cannot produce a report containing revenue detail or tenant PII, attempted adversarially through the builder.
- [ ] Sensitive-column access is evaluated at run time and always written to the audit log.
- [ ] The monthly board pack generates and emails on the 1st at 07:00 in the configured timezone, including across a DST boundary.
- [ ] A report definition whose dataset column was removed is flagged rather than producing a broken file.
- [ ] Exports over 10,000 rows raise an owner notification.
- [ ] The same report run twice over the same period produces byte-identical output apart from the generation timestamp.

## M12.19 Future enhancements

Pivot tables and cross-tab views · warehouse export (BigQuery/Snowflake) with dbt models ·
embedded analytics for enterprise tenant groups · alerting on report thresholds ("notify me if
churn > 2%") · natural-language report requests compiled into a dataset config and always
reviewed before running · comparison mode (this period vs last, this cohort vs that) ·
subscription of external stakeholders (investors) to a curated metric digest.

## M12.20 Folder structure

```
src/app/(super)/reports/
├── page.tsx                library
├── [reportId]/page.tsx     runner
├── builder/page.tsx
├── scheduled/ page.tsx [scheduleId]/page.tsx
├── runs/page.tsx
└── dictionary/page.tsx     data dictionary

src/features/platform/reports/
├── datasets/               one file per dataset, each owning its query + permission
│   ├── revenue.ts tenants.ts usage.ts support.ts reliability.ts governance.ts
│   └── index.ts            the registry
├── schema.ts types.ts constants.ts permissions.ts
├── queries.ts              listReports, getRun, listRuns, dataDictionary
├── actions.ts              runReport, saveReport, scheduleReport, download, cancel
├── execute.ts              inline vs queued decision, row-cap enforcement
├── formatters/             csv.ts xlsx.ts pdf.ts json.ts
├── widgets.ts
└── components/
    ├── report-library.tsx report-card.tsx report-params-form.tsx report-preview.tsx
    ├── export-button.tsx format-menu.tsx
    ├── builder/ dataset-picker.tsx column-picker.tsx filter-builder.tsx
    │            group-by-picker.tsx totals-picker.tsx preview-pane.tsx
    ├── schedule-dialog.tsx cron-humaniser.tsx recipient-picker.tsx
    └── runs-table.tsx run-status-badge.tsx

supabase/functions/platform-reports/    worker: query as requester, render, store, notify
supabase/migrations/0043_platform_reports.sql
```
