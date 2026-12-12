# M17 — Dashboard

> **Scope note.** The IAM dashboard: what an administrator, HR officer, HOD, security admin and
> ordinary employee see when they land, restricted to identity, people, access and organisation.
> Attendance, fees and examination tiles arrive with their phases and register into the same widget
> framework defined here.

---

## 1. Business Objective

Replace the landing page's list of numbers with a surface that tells each role **what needs their
attention today** and lets them act on it without navigating away.

**What exists (verified 2026-08-02).** `src/app/(dashboard)/dashboard/page.tsx` renders a fixed set
of `StatCard`s from one `dashboard_stats` RPC plus a hardcoded recent-admissions list. It is
`requirePage('dashboard')`-gated and uses `canView()` to hide individual cards, so it is not
insecure — it is *static*. Every user of every role sees the same layout in the same order; nothing
is configurable; nothing is actionable; nothing surfaces a pending task. The admission list is
hardcoded into the page even for a school not yet using admissions.

**The failure mode this module addresses:** an ERP dashboard that shows counts becomes wallpaper
within a week. Users learn it tells them nothing they need and navigate straight past it. A
dashboard earns its position only if opening it changes what the user does next.

**Value:** role-appropriate attention. A principal sees an overdue access review and three probation
confirmations; an HOD sees two leave approvals waiting; a teacher sees their own profile completeness
and nothing else. Same framework, same widgets, different resolution per viewer.

---

## 2. Functional Requirements

**FR-1 Widget framework.** A dashboard is a composition of registered widgets. A widget declares its
key, title, permission, size, data source, refresh policy, empty state and primary action. Adding a
tile means registering a widget, not editing a page.

**FR-2 Role-based default layouts.** Each role template ships a default layout — the arrangement
someone in that role should see on day one, without configuring anything.

**FR-3 Personalisation.** A user may reorder, resize, add and remove widgets within what their
permissions allow, and reset to their role default. Personal layout overrides the role default.

**FR-4 Tenant-level layout policy.** An admin can pin a widget (cannot be removed), publish a
tenant-wide layout, and disable widgets entirely for the tenant.

**FR-5 Permission-resolved rendering.** A widget the viewer cannot see is not rendered, not
requested, and not present in the layout payload. There is no client-side hiding of server-fetched
data.

**FR-6 Scope-resolved data.** The same widget resolves differently by scope: "Headcount" shows the
tenant for a principal and one department for an HOD, with the scope stated on the tile.

**FR-7 Action centre.** A first-class widget listing everything awaiting *this* user across IAM:
approvals (M10), access review items (M16), document verifications (M9), pending user activations
(M2), expiring delegations (M4), unacknowledged security alerts (M8). Each item is actionable inline
or one click away.

**FR-8 Alerts and attention.** Distinct from the action centre: things wrong that may not be
assigned to anyone — expiring documents, dormant privileged accounts, MFA gaps, an unverified audit
chain, a department without a head.

**FR-9 Self-service widgets.** For every employee regardless of role: my profile completeness, my
documents, my devices and sessions, my recent sign-ins, my leave balance, my reporting line.

**FR-10 Report-backed tiles.** A widget may render a registered M16 report definition — a single
figure, a sparkline or its top rows — so a number on the dashboard and the same number in a report
come from one query.

**FR-11 Live where it matters.** Security alerts and the action centre update over Realtime;
everything else refreshes on an interval declared per widget. Nothing polls every five seconds.

**FR-12 Time context.** Every widget states its period and freshness ("last 7 days · updated
2 min ago"). A number with no period is a number nobody can act on.

**FR-13 Onboarding state.** A new tenant sees a setup checklist instead of eleven empty tiles:
create departments, define roles, invite users, configure approvals, set the academic session.

**FR-14 Mobile layout.** The same widgets, single-column, ordered by priority rather than by the
desktop grid; the action centre first.

---

## 3. User Stories

| # | As a… | I want… | So that… | Acceptance |
|---|---|---|---|---|
| US-1 | Principal | today's decisions on one screen | I stop hunting through menus | Action centre, ranked |
| US-2 | HOD | my department's pending approvals | my team is not blocked | Scoped action centre |
| US-3 | HR manager | probation and contract expiries approaching | nothing lapses silently | Attention widget with dates |
| US-4 | Security admin | failed sign-ins and dormant privileged accounts | I see risk early | Security widgets, live |
| US-5 | Teacher | my own profile, documents and sessions | I self-serve | Self-service widgets by default |
| US-6 | Admin | to pin the compliance widget for everyone | it is not dismissible | Tenant pin |
| US-7 | Any user | to arrange my own dashboard | it fits how I work | Drag, resize, remove, reset |
| US-8 | Admin of a new school | to know what to set up | I am not staring at zeros | Setup checklist |
| US-9 | Any user | to know what period a number covers | I can trust it | Period + freshness on every tile |
| US-10 | HOD | to approve from the tile | small tasks stay small | Inline approve/reject with reason |
| US-11 | Principal | headcount that matches the report | numbers stop disagreeing | Report-backed tiles |
| US-12 | Any user | the page to load fast | I do not wait to start work | Shell < 1 s; widgets stream |
| US-13 | Admin | to turn off widgets we do not use | the dashboard stays honest | Tenant disable |
| US-14 | Mobile user | the important things first | the phone is not a shrunken desktop | Priority-ordered single column |

---

## 4. UI/UX Wireframe Description

**Principal, default layout:**

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Good morning, Anita            Science Public School · Mon 3 Aug · 09:12     │
│                                                     [Customise] [Reset]      │
│ ┌────────────────────────────────────┬─────────────────────────────────────┐ │
│ │ NEEDS YOUR ATTENTION            7  │ ALERTS                           3  │ │
│ │ ───────────────────────────────────│ ────────────────────────────────────│ │
│ │ ▸ Access review "Q2 privileged"    │ ⚠ 4 police verifications expire in  │ │
│ │   42 of 84 decided · due in 2 days │   30 days                     [View]│ │
│ │                          [Continue]│ ⚠ 2 admins without MFA        [Fix] │ │
│ │ ▸ Leave — 3 requests               │ ⚠ Physics dept has no head    [Set] │ │
│ │   R.Nair 12–14 Aug   [✓] [✗]       │                                     │ │
│ │   S.Kapoor 18 Aug    [✓] [✗]       ├─────────────────────────────────────┤ │
│ │ ▸ Probation confirmations — 2      │ WORKFORCE          Whole school ⓘ   │ │
│ │   due 15 Aug             [Review]  │ ─────────────────────────────────── │ │
│ │ ▸ 1 document to verify   [Review]  │  142 staff    ▲3 this month         │ │
│ └────────────────────────────────────┤  8 depts · 4 vacancies              │ │
│ ┌────────────────────────────────────┤  2 joining · 1 leaving (Aug)        │ │
│ │ ACCESS                    Last 7d  ├─────────────────────────────────────┤ │
│ │  12 permission changes             │ SECURITY                  Last 24h  │ │
│ │  3 direct grants  ⚠                │  ✓ Audit chain verified 00:15       │ │
│ │  1 delegation expiring Fri         │  18 failed sign-ins · 1 lockout     │ │
│ │                    [Access review] │  0 break-glass                      │ │
│ └────────────────────────────────────┴─────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Teacher, default layout** — same framework, four widgets: My profile (completeness ring, missing
items linked), My documents (status, expiries), My sessions & devices (with revoke), My leave
(balance and pending). No counts about other people, because a teacher has no scope over them and a
tile that renders "—" for everyone teaches users the dashboard is not for them.

Design decisions:

- **Attention over information.** The largest tile is the one with verbs in it. Counts sit to the
  side.
- **Actions are inline.** Approving leave from the tile is two clicks; navigating to a module and
  back is seven. Only low-risk, fully-specified actions are inline — a revoke with a mandatory
  reason opens a dialog, never a bare button.
- **Alerts are separated from tasks.** "Assigned to me" and "wrong in the system" are different
  cognitive modes; merging them produces a list nobody finishes.
- **Scope is labelled** on every scoped widget ("Whole school", "Science dept"), so two people
  comparing screens understand why their numbers differ.
- **Skeletons, not spinners.** The shell and layout render immediately; each widget streams into its
  own slot.
- **Empty is a state, not an absence.** "No approvals waiting" with a check glyph is information;
  a blank tile is a bug report.

---

## 5. Navigation Flow

```
Sign in → Dashboard (role default, or personal layout if saved)
  ├── Action item → inline action  → optimistic update + audit
  │                → or deep link  → module screen, pre-filtered, back returns here
  ├── Alert       → the fixing screen (not a list of the problem)
  ├── Widget title→ the module's full view
  ├── [Customise] → edit mode: drag, resize, add from the catalogue, remove → Save / Cancel
  └── [Reset]     → confirm → role default

New tenant → Dashboard shows the setup checklist until ≥ 4 of 6 steps are complete
```

The rule for deep links: an alert links to the screen that **fixes** it, not the screen that lists
it. "2 admins without MFA" opens those two users with the enforce action available, not the user
directory.

---

## 6. Screen List

| # | Screen | Route | Permission | Notes |
|---|---|---|---|---|
| S-1 | Dashboard | `/dashboard` | authenticated | Resolved per viewer |
| S-2 | Customise (edit mode) | `/dashboard?edit=1` | authenticated | In-place |
| S-3 | Widget catalogue | drawer | authenticated | Permission-filtered |
| S-4 | Action centre (full) | `/dashboard/tasks` | authenticated | Overflow of the widget |
| S-5 | Alerts (full) | `/dashboard/alerts` | per-alert permission | |
| S-6 | Layout policy | `/settings/dashboard` | `iam.dashboard.configure` | Pins, publish, disable |

---

## 7. Database Tables

```sql
-- Widget definitions are code. This carries per-tenant policy over them.
create table iam.dashboard_widget_settings (
  school_id   uuid not null,
  widget_key  text not null,
  enabled     boolean not null default true,
  pinned      boolean not null default false,   -- users cannot remove
  refresh_seconds int,                          -- null = widget default
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  primary key (school_id, widget_key)
);

-- Default layout per role template, editable by an admin.
create table iam.dashboard_role_layouts (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null,
  role_id     uuid not null references iam.roles(id) on delete cascade,
  layout      jsonb not null,      -- [{key, x, y, w, h, options}]
  is_default  boolean not null default true,
  updated_by  uuid,
  updated_at  timestamptz not null default now(),
  unique (school_id, role_id)
);

-- Personal layout. Absent = use the role default.
create table iam.dashboard_user_layouts (
  user_id     uuid primary key,
  school_id   uuid not null,
  layout      jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Dismissals: an alert a user has acknowledged, with an optional snooze.
create table iam.dashboard_dismissals (
  user_id     uuid not null,
  school_id   uuid not null,
  alert_key   text not null,
  alert_ref   text,                             -- entity id when per-instance
  dismissed_at timestamptz not null default now(),
  snooze_until timestamptz,
  primary key (user_id, alert_key, alert_ref)
);

-- Pre-aggregated metrics for expensive tiles. Refreshed by job, never live-computed.
create table iam.dashboard_metrics (
  school_id    uuid not null,
  metric_key   text not null,
  scope_type   text not null default 'school'
                 check (scope_type in ('school','org_unit','user')),
  scope_id     uuid,
  value        numeric,
  detail       jsonb not null default '{}'::jsonb,
  as_of        timestamptz not null default now(),
  primary key (school_id, metric_key, scope_type, scope_id)
);
```

**`dashboard_metrics` exists because of a specific arithmetic.** Some tiles (headcount by
department, MFA adoption, document compliance) are aggregate scans. Computed live, every dashboard
load runs them; with 300 tenants and a 09:00 login peak that is a stampede against the same tables
the rest of the app is trying to use. Computed every 15 minutes into one row per scope, they are a
primary-key lookup. The tile shows `as_of`, so nobody is misled about freshness. Cheap tiles — the
action centre, anything about *me* — stay live, because a task list that is 15 minutes stale is
worse than useless.

---

## 8. Relationships

```
iam.dashboard_role_layouts ──N:1──> iam.roles          (cascade: role gone, layout gone)
iam.dashboard_user_layouts ──1:1──> profiles
iam.dashboard_widget_settings ─N:1─> schools
iam.dashboard_metrics ──N:1──> schools, iam.org_units (scope_id, no FK — polymorphic)
iam.dashboard_dismissals ──N:1──> profiles
Widget definitions ──> M16 report definitions (report-backed tiles, FR-10)
```

---

## 9. Indexes

```sql
create index on iam.dashboard_metrics (school_id, metric_key, scope_type, scope_id);   -- = PK
create index on iam.dashboard_metrics (as_of);                                          -- staleness sweep
create index on iam.dashboard_dismissals (user_id, snooze_until) where snooze_until is not null;
create index on iam.dashboard_role_layouts (school_id, role_id);
```

Deliberately few. The dashboard's performance problem is never index selection on these tables — it
is the aggregate queries behind the widgets, which is why they are pre-aggregated rather than
indexed harder.

---

## 10. Constraints

| # | Constraint | Enforced by |
|---|---|---|
| C-1 | A layout may contain only widgets the viewer can see | Server filters at resolution; unknown/forbidden keys dropped silently |
| C-2 | Pinned widgets cannot be removed | Server re-inserts on save; UI has no remove control |
| C-3 | Disabled widgets never render | Filtered before layout resolution |
| C-4 | Layout JSON is validated | Zod: keys registered, grid within bounds, no overlap |
| C-5 | ≤ 20 widgets per layout | Validation; beyond that it is a report, not a dashboard |
| C-6 | Metrics are tenant- and scope-scoped | PK + RLS |
| C-7 | Inline actions re-check permission server-side | The action's own guard; the tile is not the authority |
| C-8 | Dismissal never hides a critical alert | Critical alerts are not dismissible |
| C-9 | Stale metrics (> 4× refresh interval) render with a warning | Widget renderer |

C-1's *silent* drop matters: a user demoted out of a permission should see the tile disappear, not
an error. The layout is a preference, not a contract.

C-8 is the load-bearing one. "You have no MFA" and "the audit chain failed verification" are not
dismissible, because dismissal is exactly what the person who should act will do.

---

## 11. API Design

| Method | Route | Purpose | Permission |
|---|---|---|---|
| GET | `/api/dashboard/layout` | Resolved layout for the viewer | authenticated |
| PUT | `/api/dashboard/layout` | Save personal layout | authenticated |
| DELETE | `/api/dashboard/layout` | Reset to role default | authenticated |
| GET | `/api/dashboard/widgets` | Catalogue, permission-filtered | authenticated |
| GET | `/api/dashboard/widget/:key` | One widget's data | widget's permission |
| POST | `/api/dashboard/widgets/batch` | Several widgets in one round trip | per-widget |
| GET | `/api/dashboard/tasks` | Action centre, paged | authenticated |
| GET | `/api/dashboard/alerts` | Alerts, paged | per-alert |
| POST | `/api/dashboard/alerts/:key/dismiss` | Dismiss / snooze | authenticated |
| PUT | `/api/dashboard/role-layout/:roleId` | Role default | `iam.dashboard.configure` |
| PATCH | `/api/dashboard/settings/:key` | Enable / pin / interval | `iam.dashboard.configure` |

The batch endpoint exists because a 12-widget dashboard otherwise makes 12 requests; it returns each
widget's result independently so one slow or failing widget does not hold the others.

---

## 12. Server Actions

```
src/features/dashboard/
  registry.ts      WIDGETS — typed definitions
  resolve.ts       resolveLayout(session) → permission- and scope-filtered layout
  actions.ts       saveLayout · resetLayout · dismissAlert · setWidgetPolicy · saveRoleLayout
  queries.ts       widgetData · tasks · alerts · metrics
  schema.ts        Zod: layout, dismissal, widget policy
  widgets/         action-centre.ts alerts.ts workforce.ts access.ts security.ts
                   compliance.ts self-service.ts setup-checklist.ts
  components/      widget-shell.tsx grid.tsx customise-drawer.tsx
```

A widget definition:

```ts
export const pendingApprovals = defineWidget({
  key: 'iam.tasks.approvals',
  title: 'Approvals waiting',
  permission: null,                      // everyone; the data is scoped to them
  size: { w: 2, h: 2, minW: 1 },
  refresh: 'realtime',
  scopeLabel: (s) => s.scopeName,
  load: async (ctx) => listPendingApprovals(ctx.userId),
  empty: { text: 'Nothing waiting on you.', tone: 'positive' },
  actions: [
    { key: 'approve', label: 'Approve', run: approveRequest, confirm: false },
    { key: 'reject',  label: 'Reject',  run: rejectRequest,  confirm: 'reason' },
  ],
  href: '/hr/approvals',
});
```

`permission: null` with user-scoped data is the pattern for self-service widgets: no grant needed,
because the data is definitionally the viewer's own. `confirm: 'reason'` is why reject cannot be a
one-click tile action.

---

## 13. Validation Rules

| Field | Rule | Message |
|---|---|---|
| Layout `key` | Registered and permitted | Silently dropped (C-1) |
| Layout geometry | Within 12-col grid; `w`,`h` within widget bounds; no overlap | *That doesn't fit — try a smaller size.* |
| Layout size | ≤ 20 widgets | *A dashboard holds up to 20 widgets. Remove one first.* |
| `refresh_seconds` | 30–3600, or null | *Refresh between 30 seconds and 1 hour.* |
| Snooze | ≤ 30 days | *Snooze for up to 30 days.* |
| Dismissal | Alert must be dismissible | *This alert can't be dismissed — resolve it instead.* |
| Role layout | Role must belong to the tenant | *Unknown role.* |
| Inline action payload | The action's own schema | Action-specific |

---

## 14. Permission Matrix

| Permission | Super admin | School admin | Principal | HR manager | HOD | Teacher | Staff |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| View dashboard | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Personalise own layout | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Self-service widgets | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| Workforce widgets | ✓ | ✓ | ✓ | ✓ | dept | — | — |
| Access widgets | ✓ | ✓ | ✓ | — | — | — | — |
| Security widgets | ✓ | ✓ | ✓ | — | — | — | — |
| Compliance widgets | ✓ | ✓ | ✓ | ✓ | dept | — | — |
| `iam.dashboard.configure` | ✓ | ✓ | — | — | — | — | — |
| `iam.dashboard.publish_layout` | ✓ | ✓ | — | — | — | — | — |

There is no `dashboard.read` permission and no per-widget permission invented for this module. A
widget reuses the permission of the data it shows — the workforce tile requires
`iam.reports.workforce`, the security tile `iam.security.read`. Inventing a parallel dashboard
permission set is how a product ends up with a tile that shows what its module forbids.

---

## 15. Notifications

The dashboard is mostly a *consumer* of notifications, not a producer. It emits only:

| Event | Recipients | Channel | Mandatory |
|---|---|---|---|
| Tenant layout published | All users | In-app | ☐ |
| Widget disabled tenant-wide | Users with it in their layout | In-app | ☐ |
| Critical alert appears | Alert's audience | In-app + push (M14) | ✅ |

The in-app notification centre (M14) and the dashboard's action centre must not become two lists of
the same thing: **notifications are events that happened, tasks are things not yet done.** A leave
request generates one notification (it arrived) and stays in the action centre until decided.

---

## 16. Automation Rules

| # | Trigger | Action |
|---|---|---|
| A-1 | Every 15 min | Refresh `dashboard_metrics` for tenants active in the last 24 h |
| A-2 | Nightly | Full metric refresh for all tenants; prune metrics for deleted scopes |
| A-3 | Snooze expiry | Alert reappears |
| A-4 | Underlying condition resolved | Alert and its dismissals are cleared automatically |
| A-5 | Role's permissions change | Invalidate cached resolved layouts for its members |
| A-6 | New user's first login | Apply the role default layout; show a 3-step tour |
| A-7 | Tenant setup ≥ 4 of 6 steps | Retire the checklist widget automatically |
| A-8 | Widget errors 3× in an hour for a tenant | Render its error state with a support reference; stop retrying that cycle |
| A-9 | Metric older than 4× its interval | Widget shows a staleness warning; ops alerted |

A-1's "active in the last 24 h" filter is the difference between refreshing 300 tenants every 15
minutes and refreshing the 40 that have anyone logged in.

A-4 matters more than it looks: an alert that stays dismissed after its cause is fixed will be
dismissed *again* next time it is real, because users learn the dismissal is permanent.

---

## 17. Reports

The dashboard produces no reports of its own; every tile links to the M16 report it summarises
(FR-10). Two internal ones for the product team:

| Report | Purpose |
|---|---|
| Widget engagement | Which widgets are viewed, actioned, or removed — the evidence for retiring a tile |
| Layout drift | How far personal layouts diverge from role defaults — a diverging default is a wrong default |

---

## 18. Dashboard Widgets

The IAM catalogue, with size and refresh:

| Key | Title | Audience | Size | Refresh |
|---|---|---|---|---|
| `iam.tasks.centre` | Needs your attention | All | 2×2 | realtime |
| `iam.alerts.centre` | Alerts | Permission-filtered | 2×2 | 5 min |
| `iam.setup.checklist` | Set up your school | New tenants | 2×2 | on change |
| `iam.workforce.summary` | Workforce | Workforce perm | 1×2 | 15 min |
| `iam.workforce.movement` | Joining & leaving | Workforce perm | 1×1 | 15 min |
| `iam.workforce.vacancies` | Vacancies | Workforce perm | 1×1 | 15 min |
| `iam.org.structure` | Departments | Org perm | 1×1 | 15 min |
| `iam.access.changes` | Permission changes | Access perm | 1×1 | 5 min |
| `iam.access.review` | Access review progress | Review perm | 1×1 | 5 min |
| `iam.access.privileged` | Privileged accounts | Access perm | 1×1 | 15 min |
| `iam.security.signins` | Sign-in activity | Security perm | 1×1 | realtime |
| `iam.security.posture` | MFA, lockouts, chain | Security perm | 1×2 | 5 min |
| `iam.compliance.documents` | Document compliance | Compliance perm | 1×1 | 15 min |
| `iam.compliance.verification` | Police verification | Compliance perm | 1×1 | daily |
| `iam.me.profile` | My profile | All | 1×1 | on change |
| `iam.me.documents` | My documents | All | 1×1 | on change |
| `iam.me.sessions` | My devices | All | 1×1 | realtime |
| `iam.me.leave` | My leave | All | 1×1 | 5 min |
| `iam.me.reporting` | My reporting line | All | 1×1 | on change |
| `iam.report.pinned` | Any report, small | Report's perm | 1×1–2×2 | report's cache |

Twenty widgets, of which any user sees perhaps eight. That ratio is the point of FR-5.

---

## 19. Audit Logs

| Event | Severity | Notes |
|---|---|---|
| `iam.dashboard.layout_published` | notice | Affects every user in a role |
| `iam.dashboard.widget_disabled` | notice | Tenant-wide |
| `iam.dashboard.settings_changed` | info | Pins, intervals |
| *(inline actions)* | — | Audited by the action they invoke, with `context.source='dashboard'` |

Personal layout changes are **not** audited. A preference is not an act of consequence, and auditing
drag-and-drop would add tens of thousands of rows of noise to the table M15 works to keep
investigable. `source='dashboard'` on the underlying action is the useful signal: it tells an
investigator the approval was granted from a tile, not after opening the request.

---

## 20. Activity Timeline

Not a module concern — the dashboard has no timeline of its own. Each widget links to the timeline
of the entity it describes (M15 §20). The only exception is the action centre, which shows a
"recently completed" tail so a user can confirm what they just cleared without navigating away.

---

## 21. Edge Cases

**EC-1 A user has no permissions beyond self-service.** They get the four `iam.me.*` widgets, and
the layout looks intentional rather than stripped. The customise drawer shows only what they can
add, with no locked rows teasing features they cannot have.

**EC-2 New tenant, no data.** Setup checklist replaces the grid; individual widgets that would show
zero are suppressed until the relevant setup step completes. Eleven zeros is not a dashboard.

**EC-3 A widget's data source fails.** That tile shows an error state with a retry; the rest render.
This is why the batch endpoint returns per-widget results rather than failing as a unit.

**EC-4 A user is demoted.** Their saved layout keeps the forbidden widget key; resolution drops it
silently (C-1). Nothing errors, nothing leaks, and re-promotion restores it.

**EC-5 An HOD manages two departments.** Scoped widgets aggregate across both and the scope label
reads "Science, Mathematics". A tile that silently picks one department is a data-integrity bug that
looks like a UI choice.

**EC-6 Metrics are stale because the job failed.** Tiles render the last known value with
"updated 2 h ago" in warning colour (C-9, A-9). Showing a stale number silently is worse than
showing it labelled.

**EC-7 Realtime is unavailable.** Widgets fall back to interval polling at their declared refresh;
the tile shows a subtle "live" indicator only when it actually is.

**EC-8 An inline action fails permission at execution.** The tile re-resolves and the action
disappears with an explanation — the permission changed between render and click, which is common
during a role edit. Never a raw error toast.

**EC-9 400 users load the dashboard at 09:00.** Metrics are precomputed lookups; the action centre
is a small per-user query; realtime subscriptions are per-user channels. The load is bounded by
design, and §27 states the budget.

**EC-10 A widget's underlying module is not licensed for the tenant.** Filtered out at catalogue
resolution using the same plan check the navigation uses — the dashboard must never advertise a
module the tenant has not bought.

**EC-11 Very wide screen.** The grid caps at 12 columns and centres; tiles do not stretch to
unreadable widths on a 34-inch monitor.

**EC-12 Print.** A print stylesheet renders the current dashboard with values and timestamps, no
controls. Principals do print dashboards for board meetings.

---

## 22. Error Handling

| Code | Situation | User sees |
|---|---|---|
| `WIDGET_LOAD_FAILED` | Data source error | Tile-level: *Couldn't load. [Retry]* |
| `WIDGET_TIMEOUT` | Over 3 s | Tile-level: *Taking longer than usual.* + retry |
| `LAYOUT_INVALID` | Bad geometry on save | *That layout couldn't be saved — resetting to your last one.* |
| `LAYOUT_TOO_LARGE` | > 20 widgets | *A dashboard holds up to 20 widgets.* |
| `WIDGET_FORBIDDEN` | Direct API call for a forbidden widget | 403; never surfaced in normal UI |
| `ACTION_FORBIDDEN` | Permission changed mid-session | *Your access changed — refresh to see current tasks.* |
| `ALERT_NOT_DISMISSIBLE` | Critical | *This alert can't be dismissed — resolve it instead.* |
| `METRICS_STALE` | Refresh lagging | Inline warning on the tile, not an error |

**One widget never breaks the page.** Each tile is its own error boundary; a widget that throws
during render is replaced by its error state, and the boundary reports to the log with the widget
key so the failure is attributable.

---

## 23. Acceptance Criteria

- [ ] A new widget is added by registering a definition; no dashboard page edit.
- [ ] A teacher's dashboard contains only self-service widgets, and the API returns no data for
      widgets they cannot see — verified by inspecting the network payload, not the DOM.
- [ ] An HOD's workforce tile shows department numbers with the scope labelled; a principal's shows
      the school.
- [ ] Shell renders in < 1 s p95; every widget resolves in < 2 s p95; a slow widget does not delay
      the others.
- [ ] Dragging, resizing, removing and resetting all persist, and reset restores the role default
      exactly.
- [ ] A pinned widget cannot be removed via the UI *or* by posting a layout without it.
- [ ] A demoted user's layout drops the forbidden widget with no error.
- [ ] A failing widget shows its error state while the other eleven render.
- [ ] A critical alert cannot be dismissed; a non-critical one can be snoozed and reappears on
      expiry.
- [ ] An alert disappears within one refresh cycle of its cause being fixed.
- [ ] Approving leave from the tile produces the same audit row as approving from the module, with
      `source='dashboard'`.
- [ ] A new tenant sees the checklist; it retires automatically at 4 of 6 steps.
- [ ] Mobile renders single-column with the action centre first.
- [ ] 400 concurrent dashboard loads keep p95 under 2 s in the load test.

---

## 24. Future Enhancements

| # | Enhancement | Why later |
|---|---|---|
| FE-1 | Cross-module tiles (attendance, fees, exams) | Those phases first; the framework already accepts them |
| FE-2 | Custom widgets from M16 report definitions, user-composed | After the report builder (M16 FE-2) |
| FE-3 | Comparative periods and trend arrows everywhere | Needs a metrics history table |
| FE-4 | Predictive tiles (attrition risk, staffing gaps) | Needs data volume and a model |
| FE-5 | Multi-school roll-up dashboard for trusts | Depends on the group/trust hierarchy |
| FE-6 | Widget marketplace / tenant-authored tiles | Sandboxing is a large security problem |
| FE-7 | Voice/summary digest ("what needs me today") | After the action centre proves its ranking |

---

## 25. Next.js Folder Structure

```
src/app/(dashboard)/dashboard/
  page.tsx                  Server: session → resolveLayout → stream widget slots
  dashboard-grid.tsx        Client: grid, drag/resize, edit mode
  widget-shell.tsx          Client: title, scope label, freshness, error boundary, actions
  customise-drawer.tsx      Client: catalogue, add/remove
  tasks/page.tsx            Full action centre
  alerts/page.tsx           Full alerts

src/app/(dashboard)/settings/dashboard/page.tsx   Layout policy

src/features/dashboard/
  registry.ts resolve.ts actions.ts queries.ts schema.ts
  widgets/*.ts components/*.tsx
```

Widgets are streamed with `<Suspense>` per slot: the server sends the shell and layout immediately,
each widget's data arrives as it resolves. That is what makes FR-12's sub-second shell achievable
with twelve data sources behind it.

The existing `page.tsx` is replaced, and its hardcoded admissions block moves to an
`admission.recent` widget owned by the admissions phase — where a school not using admissions simply
does not have it.

---

## 26. Supabase RLS Policies

```sql
alter table iam.dashboard_user_layouts enable row level security;
alter table iam.dashboard_role_layouts enable row level security;
alter table iam.dashboard_metrics      enable row level security;
alter table iam.dashboard_dismissals   enable row level security;

create policy user_layout_own on iam.dashboard_user_layouts
  for all using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid())
              and school_id = (select iam.current_school_id()));

create policy role_layout_read on iam.dashboard_role_layouts
  for select using (school_id = (select iam.current_school_id()));

create policy role_layout_write on iam.dashboard_role_layouts
  for all using (
    school_id = (select iam.current_school_id())
    and (select iam.has_permission('iam.dashboard.configure','all'))
  );

create policy metrics_read on iam.dashboard_metrics
  for select using (
    school_id = (select iam.current_school_id())
    and (scope_type <> 'org_unit'
         or scope_id = any ((select iam.scoped_org_units())))
  );

create policy dismissals_own on iam.dashboard_dismissals
  for all using (user_id = (select auth.uid()));
```

`metrics_read` is the only interesting policy: pre-aggregated values are *derived* data, and derived
data is exactly where scope leaks happen. A department-scoped metric row must be readable only by
someone whose scope includes that unit, or the optimisation quietly becomes a disclosure. Metrics
are written by the refresh job as a definer function, never by a user.

---

## 27. Performance Optimizations

1. **Pre-aggregated metrics** (§7) — expensive tiles are PK lookups.
2. **Streamed widgets** — shell first, tiles as they resolve; no whole-page await.
3. **Batch endpoint** for client-side refreshes — one round trip, independent results.
4. **Resolved layout cached** per user for 5 minutes, invalidated by A-5 and by `permission_version`
   (M4) — the same version stamp that propagates permission changes invalidates dashboards for free.
5. **Realtime only for three widgets**; everything else is interval-based.
6. **Per-widget query budget: 50 ms.** A widget exceeding it must move to `dashboard_metrics`. This
   is a review gate on new widgets, not a suggestion.
7. **Refresh job filtered to active tenants** (A-1), jittered across the window.
8. **No `select *`** in widget queries; every widget names its columns.
9. **Action centre capped at 10 items** per source with a "view all" link — an unbounded task query
   is the classic dashboard performance regression.
10. **Print and mobile share the layout resolution**, so there is one code path deciding what a user
    may see.

**Budget:** a 12-widget dashboard should issue ≤ 3 database round trips server-side (layout,
metrics batch, live batch) and transfer < 100 KB of JSON.

---

## 28. Mobile App API Requirements

| Endpoint | Purpose | Notes |
|---|---|---|
| `GET /m/dashboard` | Resolved mobile layout + first-screen data in one payload | Single round trip on cold start |
| `GET /m/dashboard/widget/:key` | Refresh one tile | |
| `GET /m/dashboard/tasks` | Action centre, paged 20 | The primary mobile screen |
| `POST /m/dashboard/tasks/:id/action` | Inline approve/reject | Offline-queued, idempotency key |
| `POST /m/dashboard/alerts/:key/dismiss` | Dismiss/snooze | |

Mobile specifics: one combined payload on launch (a phone on a school Wi-Fi cannot afford twelve
requests); priority ordering rather than grid geometry; realtime replaced by push + pull-to-refresh
to protect battery; offline shows the last payload with its timestamp and disables actions rather
than queueing approvals silently — an approval the user thinks succeeded but that has not been sent
is the worst possible offline behaviour for an approval workflow.

Idempotency keys on inline actions because a flaky mobile network retries, and approving the same
leave request twice must be one approval.

---

## Dependency Summary

| Depends on | For | Status |
|---|---|---|
| M4 permission engine | Widget visibility, scope, cache invalidation | Specified (this phase) |
| M16 reports | Report-backed tiles, shared queries | Specified (this phase) |
| M10 approvals · M9 documents · M8 security · M2 users | Action centre and alert sources | Specified (this phase) |
| M14 notifications | Critical alert push | Specified; **blocked on F5** |
| Supabase Realtime | Live tiles | ✅ Available |
| `pg_cron` | Metric refresh | ✅ Available |

**Not blocking:** the dashboard degrades cleanly without F4 and F5 — no exports, no push, everything
else works. It should ship **last** in the phase (I-6) regardless, because a dashboard assembled
before its sources exist is a set of placeholders that then has to be rebuilt.
