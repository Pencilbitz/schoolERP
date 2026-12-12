# D4 — Admission Dashboard

> Built on the IAM M17 widget framework — registered widgets, role default layouts, personalisation,
> permission- and scope-resolved rendering, pre-aggregated metrics. Admission does not invent a
> second dashboard system; it registers widgets into the one that exists.

---

## 4.1 The design problem

An admission dashboard fails in one of two ways. Either it shows a wall of counts that tell nobody
what to do, or it shows a single funnel chart that looks impressive and answers nothing. Both get
ignored within a week.

The test applied to every widget below: **would seeing this change what someone does in the next
hour?** A widget that fails it either becomes a report (`/admission/reports`) or is cut.

That is why the largest tile is not a KPI. It is the worklist.

---

## 4.2 Layout — Admission head (default)

```
┌───────────────────────────────────────────────────────────────────────────────────┐
│ Admissions            Session 2026-27 ▾   Grade ▾   Source ▾   [Saved views ▾]    │
│                                                        Updated 2 min ago  [⟳]     │
├──────────────────────┬──────────────────────┬──────────────────────┬──────────────┤
│ ENQUIRIES TODAY      │ APPLICATIONS         │ ADMISSIONS           │ CONVERSION   │
│      24              │      312             │      148             │    17.2%     │
│ ▲ 6 vs yesterday     │ 41 this week         │ 96 completed         │ ▲ 2.1 pts    │
│ walk-in 15 · web 9   │ 52 pending doc       │ 52 in onboarding     │ lead→admit   │
├──────────────────────┴──────────────────────┴──────────────────────┴──────────────┤
│ ┌────────────────────────────────────────┬──────────────────────────────────────┐ │
│ │ NEEDS ACTION                       31  │ SEAT AVAILABILITY                    │ │
│ │ ──────────────────────────────────────  │ ───────────────────────────────────  │ │
│ │ ▸ 12 documents awaiting verification    │ Grade   Cap  Alloc  Held  Free  RTE  │ │
│ │   oldest 3d       [Open queue]          │ Nur      60    58     2     0   ✓15  │ │
│ │ ▸ 8 approvals pending                   │ LKG      60    44     6    10   ✓15  │ │
│ │   2 over SLA      [Open queue]          │ UKG      60    31     4    25   ⚠ 9  │ │
│ │ ▸ 6 offers expire in 48h                │ I        80    77     3     0   ✓20  │ │
│ │   ₹4.2L at risk   [Call list]           │ II       80    52     1    27   ✓20  │ │
│ │ ▸ 3 onboarding steps failed             │ ───────────────────────────────────  │ │
│ │   ⚠ since 2d      [Resolve]             │ ⚠ UKG RTE quota 9/15 — 6 short       │ │
│ │ ▸ 2 classes above 95%                   │   [Open seat matrix]                 │ │
│ └────────────────────────────────────────┴──────────────────────────────────────┘ │
│ ┌────────────────────────────────────────┬──────────────────────────────────────┐ │
│ │ ADMISSION FUNNEL         last 90 days  │ SOURCE PERFORMANCE                   │ │
│ │ ──────────────────────────────────────  │ ───────────────────────────────────  │ │
│ │ Leads          860 ████████████████████ │ Source     Leads  Adm   Conv    Days │ │
│ │ Enquiries      612 ██████████████  71%  │ Referral     180   61  33.9%     18  │ │
│ │ Applications   312 ███████       51%  ⚠ │ Walk-in      240   48  20.0%     22  │ │
│ │ Assessed       268 ██████        86%    │ Website      290   31  10.7%     31  │ │
│ │ Approved       162 ████          60%    │ Social       150    8   5.3%     39  │ │
│ │ Admitted       148 ███           91%    │ ───────────────────────────────────  │ │
│ │ ──────────────────────────────────────  │ Referral converts 3× website and    │ │
│ │ ⚠ Biggest drop: enquiry → application   │ closes 13 days faster                │ │
│ │   (49% lost). Median 6d in follow-up.   │                                      │ │
│ └────────────────────────────────────────┴──────────────────────────────────────┘ │
│ ┌──────────────────┬──────────────────┬──────────────────┬──────────────────────┐ │
│ │ TODAY'S SCHEDULE │ REVENUE          │ AGEING           │ RECENT ACTIVITY      │ │
│ │ 4 interviews     │ Collected ₹18.4L │ 0-3d   ███  142  │ 14:32 R.Nair verified│ │
│ │ 6 campus visits  │ Pending   ₹6.2L  │ 4-7d   ██    68  │ 14:28 Offer APP-0142 │ │
│ │ 1 test sitting   │ At risk   ₹4.2L  │ 8-14d  █     31  │ 14:19 Payment ₹25,000│ │
│ │ 18 follow-ups    │ ▲ 22% vs LY      │ 15d+   ▌     12⚠ │ 14:02 3 docs uploaded│ │
│ │ [Open calendar]  │ [Breakdown]      │ [Open list]      │ [Full timeline]      │ │
│ └──────────────────┴──────────────────┴──────────────────┴──────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────────┘
```

---

## 4.3 What the design is doing

**The funnel shows drop-off percentages, not just counts, and names the worst one.** `Leads 860 →
Enquiries 612 → Applications 312` is data. *"Biggest drop: enquiry → application, 49% lost, median 6
days in follow-up"* is a decision. The widget computes which conversion is furthest below the
tenant's own trailing 90-day baseline and says so in a sentence.

**Source performance carries days-to-close, not only conversion.** A source that converts at 20% in
18 days is worth more than one converting at 22% in 39 days, because the second occupies counsellor
capacity for twice as long. Every admission ERP shows conversion; almost none show velocity, which
is the number that changes where a school spends.

**Seat availability separates `Held` from `Free`.** Held seats are reserved against live offers
(ADR-A4) and are not available, but they are also not gone — if those offers lapse they return. A
single "available" number conflates two states a head of admissions must distinguish before deciding
whether to make more offers.

**Quota shortfall is called out, not buried.** `⚠ UKG RTE quota 9/15 — 6 short` in March is a
compliance finding; in December it is six phone calls. The widget surfaces it from the day the gap
is arithmetically hard to close given the remaining window.

**Money is attached to risk.** `6 offers expire in 48h · ₹4.2L at risk` converts an admin task into
a priority. The same six offers listed without the amount get done next week.

**Ageing is a histogram with an alarm on the tail.** The 15d+ bucket is where applications go to die;
it is the only bucket with a warning glyph.

---

## 4.4 Widget catalogue

Every widget is a registered M17 definition: key, title, question, permission, size, refresh policy,
empty state, primary action.

| Key | Title | Answers | Size | Refresh | Permission |
|---|---|---|---|---|---|
| `adm.tasks` | Needs action | What must I do now? | 2×2 | realtime | any admission |
| `adm.kpi.enquiries_today` | Enquiries today | Is the top of the funnel alive? | 1×1 | 5 min | `admission.dashboard` |
| `adm.kpi.applications` | Applications | How many are in play? | 1×1 | 15 min | `admission.dashboard` |
| `adm.kpi.admissions` | Admissions | Are we hitting the number? | 1×1 | 15 min | `admission.dashboard` |
| `adm.kpi.conversion` | Conversion rate | Are we getting better? | 1×1 | 15 min | `admission.reports` |
| `adm.kpi.pending_documents` | Pending documents | What is stuck on paperwork? | 1×1 | 5 min | `admission.documents` |
| `adm.kpi.pending_verification` | Pending verification | Is the verifier keeping up? | 1×1 | 5 min | `admission.documents` |
| `adm.kpi.pending_fee` | Pending fee | What money is uncollected? | 1×1 | 5 min | `admission.fees` |
| `adm.today.interviews` | Today's interviews | Who is coming? | 1×1 | 5 min | `admission.assessment` |
| `adm.today.visits` | Today's visits | Who is coming? | 1×1 | 5 min | `admission.engagement` |
| `adm.today.schedule` | Today's schedule | Combined day view | 1×2 | 5 min | `admission.engagement` |
| `adm.seats` | Seat availability | Can I still sell? | 2×2 | 5 min | `admission.seats` |
| `adm.funnel` | Admission funnel | Where are we losing people? | 2×2 | 15 min | `admission.reports` |
| `adm.sources` | Source performance | Where should we spend? | 2×2 | daily | `admission.reports` |
| `adm.revenue` | Revenue | Collected, pending, at risk | 1×2 | 15 min | `admission.fees` |
| `adm.ageing` | Ageing | What is going stale? | 1×1 | 15 min | `admission.applications` |
| `adm.activity` | Recent activity | What just happened? | 1×2 | realtime | `admission.applications` |
| `adm.calendar` | Calendar | This week | 2×2 | 5 min | `admission.engagement` |
| `adm.quota` | Quota fill | Are we statutorily safe? | 1×2 | 15 min | `admission.seats` |
| `adm.onboarding` | Onboarding queue | Who is half-admitted? | 1×2 | realtime | `admission.onboarding` |
| `adm.notifications` | Notifications | What was I told? | 1×1 | realtime | any |
| `adm.quick_actions` | Quick actions | New enquiry, book visit, record payment | 1×1 | static | per-action |
| `adm.report.pinned` | Pinned report | Any M16 report, small | 1×1–2×2 | report cache | per-report |

**23 widgets; any one user sees six to nine.** Role defaults below.

---

## 4.5 Role default layouts

| Role | Widgets |
|---|---|
| Admission head | tasks · 4 KPIs · seats · funnel · sources · revenue · ageing · activity |
| Principal | tasks (approvals) · admissions · conversion · seats · quota · funnel · revenue |
| Counsellor | tasks (my worklist) · my follow-ups · today's schedule · my conversion · quick actions |
| Front desk | quick actions · enquiries today · today's visits · today's schedule |
| Verifier | tasks (verification queue) · pending documents · pending verification · activity |
| Exam coordinator | today's tests · pending marks · merit-list status · calendar |
| Accounts | pending fee · revenue · payments today · offers expiring |
| Registrar | onboarding queue · failed steps · admissions · today's completions |

---

## 4.6 Filters, saved views and scope

**Global filters**, in the header, applied to every widget that declares support, and reflected in
the URL:

| Filter | Default | Notes |
|---|---|---|
| Academic session | The `admission_enabled` session | Sticky per user (NR-5) |
| Class / grade | All | Multi-select; grouped by class type |
| Source | All | |
| Quota | All | |
| Owner / counsellor | All (own, for counsellors) | Scope-limited by IAM M4 |
| Date range | Last 90 days | Presets: today, week, month, season, custom |
| Pipeline | Default | Only shown when a tenant has more than one |

**Saved views** persist a filter set with a name; an admission head may publish one tenant-wide
("Board review — Grade I only"). Stored via the M17 saved-view mechanism, not a second one.

**Scope.** Widgets resolve through IAM M4: a counsellor's funnel is their own leads, the head's is
the school's. The scope is **labelled on the tile** (`Whole school` / `My leads`) — two people
comparing screens must be able to see why their numbers differ. Unexplained divergence is what makes
staff stop trusting a dashboard.

---

## 4.7 Graphs

| Chart | Type | Why this type |
|---|---|---|
| Funnel | Horizontal stacked bars with step-conversion labels | A classic funnel shape hides absolute counts; bars keep both readable |
| Trend | Line, admissions per day, with last year overlaid | Season-over-season is the only meaningful comparison in admissions |
| Source | Table with an inline bar, not a pie | Four-plus categories in a pie are unreadable; the table also carries velocity |
| Ageing | Histogram, four buckets | Bucketed beats a scatter for a glance decision |
| Seat fill | Horizontal progress per class, quota-segmented | Shows fill and composition at once |
| Revenue | Stacked area: collected / pending / at risk | The three states of admission money |
| Quota | Grouped bars, filled vs required, per quota | Compliance reads as a gap, and a gap is a bar |

Rendering: lightweight SVG components, no charting dependency. Every chart has a **table view
toggle** and exports as CSV — for accessibility, and because the number is what goes in the email.

---

## 4.8 Empty, loading and error states

| State | Treatment |
|---|---|
| New tenant, nothing configured | The grid is replaced by a setup checklist: session → classes → capacity → documents → pipeline → publish the form. Eleven zeros is not a dashboard |
| Configured, no data yet | *"No enquiries in this session yet."* + `[New enquiry]` + `[Publish the public form]` |
| Filter matches nothing | *"No records match. Try the last 90 days, or clear the class filter."* with a one-click widen |
| Good news | *"No documents awaiting verification."* with a check glyph — an empty queue is information, not a blank |
| Widget failed | Tile-level error with retry; the other widgets render. Per-tile error boundary |
| Metrics stale > 4× interval | Last known value with `updated 2 h ago` in warning colour, and ops alerted |
| No permission | The widget is not rendered and not fetched — never greyed out |

---

## 4.9 Performance

Inherited from M17 §27, with admission specifics:

1. **Funnel, sources, seats, quota, ageing and revenue are pre-aggregated** into
   `dashboard_metrics` every 15 minutes per (school, session, class). At 50,000 applications these
   are aggregate scans; computed live on every 09:00 login they would be a stampede.
2. **Tasks, activity and onboarding stay live** — a worklist 15 minutes stale is worse than useless.
3. **Per-widget query budget 50 ms**; anything over moves to the metrics table. Review gate on new
   widgets, not a suggestion.
4. **Three server round trips** for the whole dashboard: layout, metrics batch, live batch.
5. **Streamed with `<Suspense>` per tile** — shell under 1 s, tiles as they resolve.
6. Refresh job filtered to tenants active in the last 24 h, jittered across the window.

**Budget:** shell < 1 s p95, each widget < 2 s p95, < 100 KB JSON, 400 concurrent loads p95 < 2 s.
