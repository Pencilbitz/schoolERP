# 06 — Dashboard Framework

## 6.1 Business requirements

| # | Requirement |
|---|---|
| BR-1 | Each of the 18 roles lands on a dashboard that answers *"what needs me today?"* — not a generic counter wall. |
| BR-2 | Widgets are declared once and reused across dashboards; adding a widget must not touch the dashboard page. |
| BR-3 | A widget renders only if the viewer holds its permission **and** its module is enabled. |
| BR-4 | Users may rearrange, resize, add and remove widgets; the layout persists per user per role. |
| BR-5 | The dashboard must be fast: first paint under 1 s on a 3G school connection, widgets streaming in independently. |
| BR-6 | KPIs are comparable — every metric shows a value, a delta versus the previous period, and a trend. |
| BR-7 | Every widget can drill through to the underlying list with the same filters applied. |

## 6.2 Current state

`src/app/(dashboard)/dashboard/page.tsx` is a hand-built server component with `stat-card.tsx` ✅.
It works, but every new metric edits that file. ⛔ No registry, no layout persistence, no
per-role defaults, no charts.

## 6.3 The widget registry

A widget is a declaration, not a page fragment:

```ts
// src/features/dashboard/registry.ts
export interface WidgetDef<TData = unknown> {
  key: string;                        // 'fees.collection_today'
  title: string;
  description: string;
  category: 'kpi' | 'chart' | 'table' | 'list' | 'calendar' | 'action';
  size: { w: 1 | 2 | 3 | 4; h: 1 | 2 | 3 };   // 4-column grid
  page: PageKey;                      // permission gate
  feature?: FeatureKey;               // module gate
  roles?: UserRole[];                 // default visibility
  refresh?: number;                   // seconds; omit = request-scoped only
  load: (ctx: WidgetContext) => Promise<TData>;    // server, scope-aware
  Render: React.ComponentType<{ data: TData }>;    // server component
  drillTo?: (data: TData) => string;  // href for "view all"
}
```

`WidgetContext` carries `schoolId`, `academicSessionId`, `campusId`, `userId`, `scope` — so a
class teacher's "Attendance today" widget automatically reports their sections only, using the
same scope engine as §04. **Widgets never re-implement scoping.**

Registration is per feature (`features/fees/widgets.ts` etc.) and collected in one index, so a
module ships its own widgets without editing the dashboard.

## 6.4 Rendering strategy

```tsx
// app/(dashboard)/dashboard/page.tsx  — stays under 60 lines forever
const layout = await getDashboardLayout(session);        // user → role default → system default
return (
  <WidgetGrid>
    {layout.widgets.map((w) => (
      <Suspense key={w.key} fallback={<WidgetSkeleton size={w.size} />}>
        <WidgetHost def={registry[w.key]} ctx={ctx} />   {/* async server component */}
      </Suspense>
    ))}
  </WidgetGrid>
);
```

Each widget is its own Suspense boundary, so one slow aggregate cannot block the board (PPR-friendly).
Widgets with `refresh` are wrapped in a thin client shell using TanStack Query calling a
narrow server action — the rest stay pure RSC. Edit mode (drag/resize) is client-only and lazy-loaded;
the read-only board ships no drag library at all.

## 6.5 Database tables

```sql
create table if not exists public.dashboard_layouts (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  user_id     uuid references public.profiles(id) on delete cascade,   -- null = role default
  role_id     uuid references public.roles(id) on delete cascade,      -- null = user-specific
  -- [{ "key":"fees.collection_today","x":0,"y":0,"w":1,"h":1 }, …]
  widgets     jsonb not null default '[]'::jsonb,
  is_default  boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  check (user_id is not null or role_id is not null)
);
create unique index if not exists idx_dashboard_layout_user on public.dashboard_layouts(user_id)
  where user_id is not null;
create unique index if not exists idx_dashboard_layout_role on public.dashboard_layouts(role_id)
  where user_id is null and role_id is not null;

-- Pinned quick actions per user.
create table if not exists public.quick_actions (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  action_key text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (user_id, action_key)
);

-- Personal/assigned tasks surfaced by the Tasks widget.
create table if not exists public.tasks (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  title        text not null,
  description  text,
  assigned_to  uuid references public.profiles(id) on delete cascade,
  created_by   uuid references public.profiles(id) on delete set null,
  due_date     date,
  priority     text not null default 'normal' check (priority in ('low','normal','high','urgent')),
  status       text not null default 'open' check (status in ('open','in_progress','done','cancelled')),
  entity_type  text,
  entity_id    uuid,
  completed_at timestamptz,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
create index if not exists idx_tasks_assignee
  on public.tasks(assigned_to, status, due_date) where status in ('open','in_progress');

-- Pre-aggregated KPIs so a dashboard never scans a transaction table.
create table if not exists public.kpi_snapshots (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid references public.academic_sessions(id) on delete cascade,
  metric              text not null,          -- 'fees.collected'
  period              date not null,          -- the day the value refers to
  value               numeric(16,2) not null,
  meta                jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  unique (school_id, metric, period)
);
create index if not exists idx_kpi_snapshots_lookup
  on public.kpi_snapshots(school_id, metric, period desc);
```

## 6.6 Widget catalogue (foundation set)

| Key | Category | Audience | Data |
|---|---|---|---|
| `core.kpi_students` | kpi | admin, principal | active students, delta vs last month |
| `core.kpi_staff` | kpi | admin, HR | active staff |
| `core.kpi_attendance_today` | kpi | all staff | present % (scope-aware) |
| `fees.kpi_collection_today` | kpi | accountant, admin | ₹ collected today + MTD |
| `fees.kpi_outstanding` | kpi | accountant, admin | dues, aged buckets |
| `fees.chart_collection_trend` | chart | accountant | 30-day line |
| `admission.kpi_enquiries` | kpi | admission officer | new/in-progress/converted |
| `admission.funnel` | chart | admission officer | 4-stage funnel |
| `attendance.chart_weekly` | chart | class teacher | present/absent/late bars |
| `attendance.list_absent_today` | table | class teacher | absentees + call button |
| `academics.today_timetable` | list | teacher, student | today's periods |
| `core.calendar_upcoming` | calendar | all | holidays, exams, events (next 14 days) |
| `core.tasks_mine` | list | all | open tasks, overdue first |
| `core.recent_activity` | list | admin | `activity_logs` ✅, scope-filtered |
| `core.notifications` | list | all | unread from `notifications` ✅ |
| `core.quick_actions` | action | all | permission-filtered shortcuts |
| `governance.quota_usage` | kpi | admin | students/storage/SMS meters |
| `governance.pending_approvals` | list | principal, admin | anything awaiting `approve` |

Each module phase adds its own; the registry is the extension point.

## 6.7 KPI engine

Two tiers:
* **Live** — cheap counts (`count(*) where …`) executed per request against indexed columns.
* **Snapshot** — anything scanning transactions. A nightly cron writes `kpi_snapshots`; widgets
  read the snapshot for history and one live query for today. Deltas are `today vs same day last
  week` and `MTD vs last MTD`, both computed in SQL, never in the component.

Every KPI declares `format` (`count | currency | percent | duration`) and renders through
`lib/format.ts` ✅ so currency and number grouping follow tenant localisation (§05).

## 6.8 UI layout

```
┌ Greeting: "Good morning, Anita"  · session 2026-27 · campus ▾ ──── [Customise] ┐
├───────────┬───────────┬───────────┬───────────┐
│ KPI       │ KPI       │ KPI       │ KPI       │   row 1: 4 × 1-unit KPIs
├───────────┴───────────┼───────────┴───────────┤
│ Collection trend (2)  │ Admission funnel (2)  │   row 2: charts
├───────────┬───────────┴───────────┬───────────┤
│ Tasks (1) │ Absent today (2)      │ Calendar  │   row 3: mixed
├───────────┴───────────────────────┴───────────┤
│ Recent activity (4)                            │
└────────────────────────────────────────────────┘
```

Responsive: 4 columns ≥1280px, 2 columns ≥768px, 1 column below. Widgets keep their aspect via
the `h` unit (1 unit = 140px). Customise mode reveals drag handles, a resize corner, a remove
button and an "Add widget" drawer listing only widgets the viewer may see.

## 6.9 Component breakdown

`WidgetGrid` · `WidgetHost` (error + permission + feature boundary) · `WidgetSkeleton` ·
`WidgetHeader` (title, period selector, refresh, drill-through, remove) · `KpiCard`
(value, delta chip, sparkline) · `ChartCard` · `TableWidget` · `ListWidget` · `CalendarWidget` ·
`TaskWidget` · `QuickActionsBar` · `ActivityFeed` · `AddWidgetDrawer` · `LayoutEditor`
(lazy) · `EmptyDashboardState`.

`WidgetHost` is the safety net: a widget that throws renders a compact error card with a retry —
**one broken widget never blanks the dashboard**.

## 6.10 Validation

Layout JSON validated by Zod on save: known keys only, `x+w ≤ 4`, no overlaps, ≤ 24 widgets,
unknown keys dropped silently (a widget removed by a deploy must not break a saved layout).

## 6.11 Permissions

`dashboard` view opens the board. Each widget additionally requires its own `page` view and
`feature`. Editing the **role default** layout requires `roles` edit; editing one's own layout
requires nothing beyond `dashboard` view. Drill-through links are rendered only when the target
page is permitted.

## 6.12 Notifications & automation

The dashboard is a consumer, not a producer: it surfaces `notifications` ✅, `tasks`, and
pending approvals. Automation: nightly KPI snapshot; hourly refresh for `today` metrics on large
tenants; task overdue → notification at 08:00 tenant-local; layout auto-heals when a widget key
disappears.

## 6.13 Audit

Layout changes are user preferences — logged to `activity_logs` ✅, not `audit_logs`. Changing a
**role default** layout is a real configuration change and goes to `audit_logs`.

## 6.14 Edge cases

| Case | Handling |
|---|---|
| Brand-new tenant, no data | widgets render an `EmptyState` with a "get started" action, never a zero-wall |
| Widget query times out | `WidgetHost` shows a retry card; a 5 s server-side timeout protects the request |
| User's role changes | saved layout is filtered by the new permissions on the next load; removed widgets are not deleted from the JSON (a role restore brings them back) |
| Session switch mid-view | all widgets re-render with the new `academicSessionId`; none cache across sessions |
| Widget removed in a deploy | filtered out at render, pruned from storage on the next save |
| Parent with 3 children | portal dashboard shows a child selector; widgets take `childId` from context |
| Very large tenant (20k students) | all counting widgets read `kpi_snapshots`; a live `count(*)` on a 20k-row table is still fine but aggregates over `fee_receipts` are not |

## 6.15 Error handling

Per-widget error boundary → compact card with retry and an incident id · permission failure →
the widget is simply absent (never a 403 card, which leaks the existence of a module) · feature
disabled → absent · data empty → `EmptyState` with a call to action.

## 6.16 Acceptance criteria

- [ ] Adding a widget requires touching exactly one file in its feature folder.
- [ ] A widget the viewer cannot see is never fetched — not fetched-then-hidden.
- [ ] One failing widget leaves the other 11 rendered.
- [ ] Layout persists per user and survives a role change without corrupting.
- [ ] Class teacher's attendance widget shows only their sections (scope test).
- [ ] Dashboard TTFB < 400 ms and LCP < 1.5 s on a seeded 5,000-student tenant.
- [ ] Every KPI shows value, delta and period, formatted per tenant locale/currency.
- [ ] Drill-through from every widget lands on the matching filtered list.

## 6.17 Future enhancements

Per-role dashboard designer for admins · widget-level date-range control · exportable dashboard
(PDF snapshot, emailed weekly) · comparison mode across campuses · alert thresholds on KPIs
("notify me if collection is below 60% on the 10th") · embeddable widgets for a school website.
