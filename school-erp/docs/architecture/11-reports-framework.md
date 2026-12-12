# 11 — Reports & Export Framework

## 11.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Any list in the product exports to CSV, Excel and PDF, and prints, with the columns and filters the user is looking at. |
| BR-2 | Exports respect permissions **and scope** — a class teacher's export contains only their sections. |
| BR-3 | Statutory and management reports (fee collection, defaulters, attendance register, transfer certificates, staff register) render identically every time, with the school's letterhead. |
| BR-4 | Users can save a report with its filters and re-run it, and schedule it to be emailed. |
| BR-5 | A power user can build a report without a developer: pick a dataset, columns, filters, grouping, totals. |
| BR-6 | A 50,000-row export must not time out or hold a request open. |
| BR-7 | Every export of personal data is logged (who exported what, when, how many rows). |

## 11.2 Current state

⛔ Nothing implemented. The `export` and `print` permissions exist ✅ (`0014_rbac.sql`,
`permissions.ts`) and `document_templates` / `document_template_versions` /
`template_merge_fields` ✅ already provide a letter/PDF template engine used by student letters.
That template engine is the foundation the PDF renderer builds on.

## 11.3 Architecture

```
Small export (≤ 5,000 rows)          Large / scheduled export
 server action → stream               server action → report_runs row (queued)
 CSV/XLSX bytes → download                    ↓
                                       Edge Function `report-render`
                                       query (as the requesting user's role) → format
                                       → Storage (private bucket) → signed URL
                                       → notify `system.report_ready`
```

The threshold is a constant, not a guess: 5,000 rows of 20 columns is ~2 MB of CSV, which streams
comfortably inside a request. Anything larger, or any PDF, or any schedule, goes async.

**Rendering as the user, not as a service.** The Edge Function mints a JWT for the requesting
user and queries through RLS. A report can therefore never contain a row the requester could not
see in the UI — the single most important property of this whole subsystem.

## 11.4 Database

```sql
-- Report definitions: built-in (school_id null) and user-built.
create table if not exists public.report_definitions (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid references public.schools(id) on delete cascade,   -- null = built-in
  code         text,                            -- 'fees.collection_summary'
  name         text not null,
  description  text,
  category     text not null,                   -- 'fees' | 'attendance' | 'academics' | …
  page_key     text not null,                   -- permission gate
  dataset      text not null,                   -- registered dataset key
  -- { columns:[…], filters:[…], groupBy:[…], sort:[…], totals:[…], format:{…} }
  config       jsonb not null default '{}'::jsonb,
  is_system    boolean not null default false,
  is_active    boolean not null default true,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, code)
);

-- A saved run configuration (definition + concrete filter values).
create table if not exists public.saved_reports (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  definition_id uuid not null references public.report_definitions(id) on delete cascade,
  user_id       uuid references public.profiles(id) on delete cascade,   -- null = shared
  name          text not null,
  params        jsonb not null default '{}'::jsonb,
  is_shared     boolean not null default false,
  -- Scheduling
  schedule_cron text,                         -- '0 6 1 * *'
  schedule_format text check (schedule_format in ('pdf','xlsx','csv')),
  recipients    jsonb not null default '[]'::jsonb,   -- profile ids or emails
  last_run_at   timestamptz,
  next_run_at   timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index if not exists idx_saved_reports_schedule
  on public.saved_reports(next_run_at) where schedule_cron is not null;

-- Every execution.
create table if not exists public.report_runs (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  definition_id uuid references public.report_definitions(id) on delete set null,
  saved_report_id uuid references public.saved_reports(id) on delete set null,
  requested_by  uuid references public.profiles(id) on delete set null,
  format        text not null check (format in ('csv','xlsx','pdf','print','json')),
  params        jsonb not null default '{}'::jsonb,
  status        text not null default 'queued'
                  check (status in ('queued','running','ready','failed','expired')),
  row_count     integer,
  storage_path  text,
  size_bytes    bigint,
  error         text,
  duration_ms   integer,
  expires_at    timestamptz,
  created_at    timestamptz not null default now(),
  completed_at  timestamptz
);
create index if not exists idx_report_runs_school
  on public.report_runs(school_id, created_at desc);
create index if not exists idx_report_runs_queued
  on public.report_runs(created_at) where status = 'queued';
```

## 11.5 The dataset registry

A report never writes SQL. It names a **dataset** — a server-side declaration that owns the
query, the permission and the scope:

```ts
// src/lib/reports/datasets.ts
export interface DatasetDef {
  key: string;                    // 'students.roster'
  label: string;
  page: PageKey;                  // permission
  scoped: boolean;                // apply scoped_*_ids()
  columns: DatasetColumn[];       // key, label, type, format, sortable, filterable, sensitive
  filters: FilterDef[];
  build(params, ctx): QueryPlan;  // returns a parameterised Supabase/SQL query
  defaultSort: string;
  maxRows: number;
}
```

Foundation datasets: `students.roster`, `students.contacts`, `staff.directory`,
`attendance.daily`, `attendance.summary`, `fees.collection`, `fees.dues`, `fees.receipts`,
`admission.enquiries`, `audit.changes`, `governance.usage`. Phases add their own.

Columns marked `sensitive` (phone, address, guardian income, health) are excluded unless the
requester holds `export` on the page **and** the tenant has enabled personal-data export — this
is the DPDP/GDPR control point.

## 11.6 Output formats

| Format | Implementation | Notes |
|---|---|---|
| **CSV** | streamed, RFC 4180, UTF-8 BOM | Excel-friendly; dates in tenant format ✅; numbers unformatted for re-import |
| **Excel** | `exceljs` in the Edge Function | typed cells, frozen header, auto-width, per-sheet grouping, totals row, tenant currency format ✅ |
| **PDF** | React → HTML → headless Chromium (or `@react-pdf` for simple layouts) | tenant letterhead from `branding` ✅, page numbers, watermark for drafts, landscape for wide tables |
| **Print** | `PrintLayout` + `@page` CSS | no server round-trip; identical header/footer to the PDF |
| **JSON** | API only | for the mobile app and integrations |

PDF templates reuse `document_templates` ✅ so a school can restyle a transfer certificate
without a deploy — the same mechanism student letters already use.

## 11.7 The report builder

Four panes, no SQL:

```
┌ Dataset ───────┬ Columns ─────────┬ Filters ────────┬ Preview ─────────┐
│ ○ Students     │ ☑ Name           │ Class = IX      │ live, 20 rows    │
│ ○ Fees         │ ☑ Class          │ Status = Active │ + row count      │
│ ● Attendance   │ ☑ Present days   │ Date = This term│                  │
│                │ ☑ Percent   ↕    │ [+ add filter]  │ Group: Section   │
│                │ [+ add column]   │                 │ Totals: avg %    │
└────────────────┴──────────────────┴─────────────────┴──────────────────┘
[Save as report]  [Run now ▾ CSV|Excel|PDF]  [Schedule…]
```

Grouping (up to 2 levels), aggregates (count, sum, avg, min, max), computed columns from a small
safe expression set, and sort. The builder writes `report_definitions.config`; the executor
translates config → parameterised query. **User input never becomes SQL text** — column and
filter keys are validated against the dataset registry, values are bound parameters.

## 11.8 API design

```ts
runReport(input: { definitionId?; dataset?; params; format }): ActionResult<
  | { kind: 'inline'; filename: string; content: string }      // small CSV
  | { kind: 'queued'; runId: string }>                          // large / pdf / xlsx
getReportRun(runId)                     : ActionResult<ReportRun>   // polled or realtime
downloadReport(runId)                   : ActionResult<{ url: string }>  // signed, 15 min
saveReport(input)                       : ActionResult<{ id }>
scheduleReport(input: { savedReportId; cron; format; recipients }) : ActionResult<void>
listReports(category?)                  : ActionResult<ReportDefinition[]>
exportCurrentView(input: { dataset; columns; filters; format }) : ActionResult<…>  // the ExportButton
```

## 11.9 UI layout

| Screen | Route |
|---|---|
| Report library | `/reports` — cards by category, favourites, recently run, "New report" |
| Report runner | `/reports/[id]` — parameter form (date range, class, status) → Run → result table + format buttons |
| Report builder | `/reports/builder` — the four-pane designer |
| My exports | `/reports/runs` — history with status, size, row count, download (until `expires_at`) |
| Inline export | every list's `ExportButton` |

## 11.10 Component breakdown

`ReportLibrary` · `ReportCard` · `ReportParamsForm` (generated from `filters`) ·
`ReportResultTable` · `ExportButton` · `FormatMenu` · `ReportBuilder` (`DatasetPicker`,
`ColumnPicker`, `FilterBuilder`, `GroupByPicker`, `TotalsPicker`, `PreviewPane`) ·
`ScheduleDialog` (cron humaniser, recipient picker) · `ReportRunsTable` · `PrintLayout` ·
`ReportProgressToast`.

## 11.11 Validation

Date range ≤ 2 years (or a session) · at least one column · filters must exist in the dataset ·
`maxRows` enforced server-side with a clear message rather than a truncated file · schedule cron
validated and normalised to the tenant timezone ✅ · recipients must be users of the tenant or
allow-listed emails · file name sanitised.

## 11.12 Permissions

Run a report: the dataset's `page` **view** + `export` for file formats, `print` for print/PDF ·
build/save a shared report: `reports` edit · schedule: `reports` approve · view others' runs:
`audit_logs` view · sensitive columns: an additional explicit grant, and always audited.

## 11.13 Notifications & automation

`system.report_ready` (in-app + email with a signed link) on completion · failure notifies the
requester with the reason · scheduled reports run by cron reading `saved_reports.next_run_at`,
emailing the attachment (or a link when > 10 MB) · nightly cleanup of `report_runs` past
`expires_at` (default 7 days) and their storage objects.

## 11.14 Audit

Every run writes `activity_logs` (`export`/`print`) with dataset, row count, format and filters.
Exports of more than 500 personal records additionally write `audit_logs` and notify admins —
this is the mass-exfiltration tripwire.

## 11.15 Edge cases

| Case | Handling |
|---|---|
| Empty result | still produces a file, with headers and a "no rows" note — silence looks like a bug |
| Result exceeds `maxRows` | refused with the count and a suggestion to narrow the filter, never silently truncated |
| Long-running query | 60 s statement timeout in the worker; the run fails with a readable reason |
| User's permissions change between save and run | evaluated at **run** time, so a demoted user's saved report simply returns fewer rows |
| Scheduled report whose owner is deactivated | the schedule pauses and admins are notified |
| Very wide table in PDF | auto-landscape, then font step-down, then column overflow onto a continuation page |
| Concurrent identical runs | deduplicated within 60 s by `(definition, params, user)`; the second caller attaches to the first run |
| Download after expiry | the row shows "expired" with a re-run button; storage is already gone |
| Unicode names in CSV | UTF-8 BOM so Excel on Windows renders Devanagari correctly |

## 11.16 Error handling

`EO_REPORT_TOO_LARGE` · `EO_REPORT_TIMEOUT` · `EO_REPORT_EXPIRED` · `EO_DATASET_FORBIDDEN`
(permission lost) · `EO_INVALID_FILTER` (field errors on the parameter form) · provider/storage
failure → run marked `failed` with the incident id, retryable from the runs table.

## 11.17 Acceptance criteria

- [ ] Every list screen exports what is on screen — same columns, same filters, same order.
- [ ] A class teacher's export contains only their sections; verified at the RLS level.
- [ ] A 50,000-row export completes asynchronously, notifies the user, and downloads via a signed URL that expires.
- [ ] The same report rendered as PDF twice is byte-identical apart from the timestamp.
- [ ] PDF carries the tenant letterhead, page numbers and the generating user's name.
- [ ] A scheduled monthly fee-collection report arrives by email at 06:00 tenant-local on the 1st.
- [ ] The builder cannot produce a query that reads a table the user lacks permission on — attempted by an adversarial test.
- [ ] Exporting more than 500 personal records writes an audit row and alerts admins.

## 11.18 Future enhancements

Pivot tables and cross-tabs · chart-embedded PDFs · report subscriptions per parent (monthly
progress) · a board-pack composite (multiple reports into one PDF) · export to Google Sheets ·
statutory pack presets (CBSE, ICSE, state boards) · natural-language report requests via the AI
settings, compiled into a dataset config and always reviewed before running.
