# D6 — UI Layouts

> The cross-cutting contract (list-screen anatomy, detail-screen anatomy, destructive-action rules,
> responsiveness, WCAG 2.2 AA, motion) is stated once in `docs/architecture/iam/00-README.md` §0.9
> and inherited here. This document specifies **the layouts that are specific to admission**, and
> names deviations rather than repeating the contract 100 times.

---

## 6.1 The universal frame

Every staff screen in the module renders inside one frame:

```
┌─────────────────────────────────────────────────────────────────────────┐
│ ☰  Admission › Applications › APP-0142 · Aarav Sharma       Session ▾  │ ← breadcrumb + session
│                                              ⌘K   🔔 3   ⚙   A. Menon  │
├─────────────────────────────────────────────────────────────────────────┤
│ ← Aarav Sharma                                  [Primary action]  [⋯]  │ ← identity + ONE action
│   APP-0142 · Grade I · General quota · 4d in Verification               │
│   ● Verification    Rahul N.    ⚠ 1 doc rejected                        │ ← stage · owner · blocker
├─────────────────────────────────────────────────────────────────────────┤
│ Overview │ Form │ Documents │ Assessment │ Fees │ Timeline │ Audit      │ ← tabs = routes
├─────────────────────────────────────────────────────────────────────────┤
│                                                                         │
│  content                                                                │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

Four rules the frame enforces everywhere:

- **One primary action.** Derived from stage + permission (NR-7). Everything else is in `⋯`.
- **The blocker is in the header**, not discovered by opening a tab.
- **Time-in-stage is always visible.** `4d in Verification` is the number that drives the whole
  operation, so it is never more than one glance away.
- **The session is in the chrome**, never inferred.

---

## 6.2 Design tokens

| Token | Use |
|---|---|
| Stage colours | §2.3, resolved per theme; never the sole carrier of meaning |
| `--radius` 10 px cards, 8 px controls, 6 px badges | |
| Density | Comfortable (default) · Compact (queues) — user preference, persisted |
| Motion | 150–250 ms, opacity + ≤6 px translate, `prefers-reduced-motion` honoured |
| Numerics | Tabular figures everywhere a column of numbers appears |
| Currency | `₹` with Indian digit grouping (`₹4,20,000`), from tenant localisation |
| Dates | Tenant format; relative for < 7 days (`4d ago`), absolute beyond |

---

## 6.3 Application workspace — the centre of gravity

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ← Aarav Sharma                          [Verify documents ▸]              [⋯]   │
│   APP-0142 · Grade I · General · ● Verification · 4d · Rahul Nair                │
│   ⚠ Birth certificate rejected — awaiting re-upload                              │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Overview │ Form │ Documents 6/8 │ Assessment │ Fees ₹2,500 │ Timeline │ Audit    │
├───────────────────────────────────────────────┬──────────────────────────────────┤
│ PROGRESS                                      │ AT A GLANCE                      │
│ ●━━━●━━━●━━━●━━━◐━━━○━━━○━━━○                 │ ──────────────────────────────── │
│ Enq  FU  Doc  Test Ver  Seat Appr Fee         │ Applied   Grade I · 2026-27      │
│ ✓4d  ✓2d ✓6d  ✓84  4d                        │ Quota     General                │
│                                               │ DOB       12 Mar 2020 (6y 4m) ✓  │
│ NEXT ACTION                                   │ Source    Referral — S. Kapoor   │
│ ┌───────────────────────────────────────────┐ │ Sibling   Ananya (Grade IV) ↗    │
│ │ 2 of 8 documents still to verify.         │ │ Test      84/100 · rank 12 of 96 │
│ │ 1 was rejected and re-uploaded 2h ago.    │ │ Interview Recommended            │
│ │              [Open verification queue ▸]  │ │ Seat      not yet held           │
│ └───────────────────────────────────────────┘ │ Fee       ₹2,500 paid (app fee)  │
│                                               │ ──────────────────────────────── │
│ RECENT ACTIVITY                               │ PARENT                           │
│ 14:22  Birth certificate re-uploaded          │ Rajesh Sharma                    │
│ 11:04  Birth certificate rejected             │ +91 98xxx xxx21  ✆  ✉            │
│        "DOB does not match the form"          │ rajesh@…  · WhatsApp opted in    │
│  9:30  Interview scored 4.2/5 — R. Nair       │ ──────────────────────────────── │
│        [Full timeline ▸]                      │ [Log follow-up] [Book visit]     │
└───────────────────────────────────────────────┴──────────────────────────────────┘
```

**Why it is shaped like this.** The stepper is the record's whole story in one line, with
time-in-stage under each completed step — which is how an admission head spots that this record sat
six days in documents. "Next action" is a sentence with a button, not a list of options: at any
moment there is one thing to do, and the screen says what it is. The right rail is reference data
that never changes while you work, so it never moves. Sibling and source are links because both are
how staff navigate ("what did we do for the older one?").

**Tab badges carry state, not counts alone**: `Documents 6/8`, `Fees ₹2,500`. A bare number tells
you there is something there; a fraction tells you whether it is done.

---

## 6.4 Seat matrix — the morning screen

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Seat matrix                     2026-27 ▾   [Quotas] [Export] [Waiting list 34]  │
├──────────────────────────────────────────────────────────────────────────────────┤
│         │ Cap │ Adm │ Held │ Free │  General  │   RTE    │  Staff  │  Sibling    │
│─────────┼─────┼─────┼──────┼──────┼───────────┼──────────┼─────────┼─────────────│
│ Nursery │  60 │  58 │   2  │   0  │ 36/36 ███ │ 15/15 ███│  3/3 ███│  4/6   ██▁  │
│ LKG     │  60 │  44 │   6  │  10  │ 22/36 ██▁ │ 15/15 ███│  3/3 ███│  4/6   ██▁  │
│ UKG     │  60 │  31 │   4  │  25  │ 19/36 █▁▁ │  9/15 ██▁│  1/3 █▁▁│  2/6   █▁▁  │
│         │     │     │      │      │           │  ⚠ 6 short         │             │
│ Grade I │  80 │  77 │   3  │   0  │ 48/48 ███ │ 20/20 ███│  4/4 ███│  5/8   ██▁  │
│ Grade II│  80 │  52 │   1  │  27  │ 30/48 ██▁ │ 15/20 ██▁│  2/4 █▁▁│  5/8   ██▁  │
│─────────┼─────┼─────┼──────┼──────┼───────────┼──────────┼─────────┼─────────────│
│ Total   │ 340 │ 262 │  16  │  62  │                                              │
├──────────────────────────────────────────────────────────────────────────────────┤
│ ⚠ UKG RTE is 6 short with 41 days of the window left. At the current rate         │
│   (0.4/week) it will finish 4 short.        [Open RTE waiting list] [Adjust quota]│
└──────────────────────────────────────────────────────────────────────────────────┘
```

Five things this does that a plain capacity table does not:

- **`Held` is its own column.** Reserved-against-a-live-offer is neither admitted nor available
  (ADR-A4). Merging it into either number produces a wrong decision.
- **Quota columns are `filled/allotted` with a fill bar**, so composition and shortfall read at a
  glance.
- **The projection is stated, not left to arithmetic.** *"At the current rate it will finish 4
  short"* is what turns a compliance number into an action in December instead of March.
- **Clicking any cell** opens the filtered application list behind it. The matrix is a navigation
  surface, not a report.
- **A full row is not red.** Full is success. Only the *shortfall against a statutory quota* is
  warned, because that is the only cell where "full" is bad news deferred.

---

## 6.5 Document viewer — a queue screen

Optimised for the tenth document in a row, not the first.

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ← Verification queue  ·  4 of 12          Aarav Sharma · APP-0142      [↑][↓]    │
├────────────────────────────────────────────────┬─────────────────────────────────┤
│                                                │ BIRTH CERTIFICATE               │
│                                                │ uploaded 2h ago · 1.2 MB · PDF  │
│            [ document render ]                 │ ──────────────────────────────  │
│                                                │ CHECK AGAINST THE FORM          │
│         ⊕ ⊖  ⟲ ⟳  ⛶  ⤓                        │ Name    Aarav Sharma      ✓     │
│                                                │ DOB     12 Mar 2020       ⚠     │
│                                                │         form says 12 Mar 2020   │
│                                                │         doc  says 21 Mar 2020   │
│                                                │ Father  Rajesh Sharma     ✓     │
│                                                │ ──────────────────────────────  │
│                                                │ [✓ Verify]      [✗ Reject]      │
│                                                │                                 │
│                                                │ Reject reason (required)        │
│                                                │ ┌─────────────────────────────┐ │
│                                                │ │ ▾ DOB mismatch              │ │
│                                                │ │ ▾ Illegible                 │ │
│                                                │ │ ▾ Wrong document            │ │
│                                                │ │ ▾ Expired                   │ │
│                                                │ │ ▾ Other…                    │ │
│                                                │ └─────────────────────────────┘ │
│                                                │ ☑ Notify the parent with this   │
│                                                │   reason                        │
├────────────────────────────────────────────────┴─────────────────────────────────┤
│ Documents:  ✓Aadhaar  ✓Photo  ●Birth cert  ○TC  ○Report card  ✓Address  …        │
│ J / K next-previous  ·  V verify  ·  R reject  ·  Esc back to queue               │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**The comparison panel is the feature.** The verifier's actual job is checking the document against
what was typed, and the system already holds both — so it pre-compares the fields it can and flags
the mismatch. Without it, the verifier reads a PDF, remembers a date, opens another tab, and
mis-remembers on document forty.

**Reject reasons are a picklist plus free text**, because the reason is sent to the parent verbatim
and "wrong" is not an actionable message. **Keyboard-first**: `J`/`K`/`V`/`R`/`Esc`. A queue screen
that requires the mouse is a queue that does not get cleared.

---

## 6.6 Marks entry — 200 rows, nothing lost

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ← Grade I entrance · 12 Apr 2026 · 09:00      96 candidates    Saved 14:32:08  ✓  │
│   English 40 · Maths 40 · Reasoning 20            Entered 62/96   Absent 3       │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Roll │ Name              │ Eng/40 │ Mth/40 │ Rea/20 │ Total │ %    │ Status      │
│ 001  │ Aarav Sharma      │ [ 34 ] │ [ 36 ] │ [ 14 ] │  84   │ 84.0 │ ✓ saved     │
│ 002  │ Diya Patel        │ [ 28 ] │ [ 31 ] │ [ 16 ] │  75   │ 75.0 │ ✓ saved     │
│ 003  │ Kabir Singh       │ [    ] │ [    ] │ [    ] │   —   │  —   │ ☐ absent    │
│ 004  │ Meera Reddy       │ [ 39 ] │ [ 42 ]⚠│ [ 18 ] │   —   │  —   │ ⚠ > max 40  │
│ 005  │ Vivaan Gupta      │ [ 31 ] │ [ 29 ] │ [ 12 ] │  72   │ 72.0 │ ● saving…   │
├──────────────────────────────────────────────────────────────────────────────────┤
│ Tab / ↵ next field · ↑↓ same column · A mark absent · ⌘S save all                │
│ Autosaves per row. Cut-off 60% → 71 of 96 qualify.        [Publish merit list]   │
└──────────────────────────────────────────────────────────────────────────────────┘
```

**Per-row autosave with a visible save state.** The entry clerk must never wonder. `Saved 14:32:08`
in the header is the reassurance that lets someone type for an hour.

**Validation is inline and non-blocking** — `42` in a `/40` column flags the row and excludes it
from the total but does not steal focus or open a dialog. Interrupting a typist with a modal is how
data entry gets slower and less accurate at once.

**Keyboard grid semantics**: `Tab`/`Enter` advance across, arrows move within a column (how people
actually enter marks — one subject at a time down the sheet). Absent is one key.

**The cut-off consequence is shown live**: *"71 of 96 qualify"* updates as marks land, so the
coordinator sees the shape of the cohort before publishing rather than after.

---

## 6.7 Stage & transition editor — the screen that makes ADR-A1 real

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ← Pipelines › Standard admission          v4 draft · v3 live (312 applications)  │
│                              [Validate] [Preview] [Discard] [Publish version 4]  │
├──────────────────────────────┬───────────────────────────────────────────────────┤
│ STAGES                       │  ┌──────────┐   ┌──────────┐   ┌──────────┐       │
│ ⠿ Lead              lead     │  │ Document │──▶│ Entrance │──▶│Interview │       │
│ ⠿ Walk-in enquiry   enquiry  │  │collection│   │   test   │   │          │       │
│ ⠿ Follow up      engagement  │  └────┬─────┘   └────┬─────┘   └────┬─────┘       │
│ ⠿ Counselling    engagement  │       │              │ below         │            │
│ ⠿ Campus visit   engagement  │       │ no test      │ cut-off       ▼            │
│ ⠿ Document coll. assessment  │       ▼              ▼         ┌──────────┐       │
│ ⠿ Entrance test  assessment  │  ┌──────────┐  ┌─────────┐    │Verificat.│       │
│ ⠿ Interview      assessment  │  │Verificat.│  │Rejected │◀───│          │       │
│ ⠿ Verification  verification │  └──────────┘  └─────────┘    └──────────┘       │
│ ⠿ Waiting list      decision │                                                    │
│ …                            │  ⚠ 2 issues                                       │
│                              │  • "Counselling" has no exit transition —          │
│ [+ Add stage]                │    14 applications would be stranded               │
│                              │  • "Campus visit" SLA (168h) exceeds the           │
│ ─────────────────────────    │    session window                                  │
│ SELECTED: Verification       │                                                    │
│ Label      [Verification   ] │  TRANSITIONS FROM VERIFICATION                     │
│ Category   [verification ▾]  │  → Seat allocation   advance   all docs verified   │
│ Colour     [indigo ▾]        │  → Document coll.    return    any doc rejected    │
│ Owner role [Verifier ▾]      │  → Waiting list      branch    no seat in quota    │
│ SLA hours  [72             ] │  → Rejected          terminate reason required     │
│ Entry rule [1+ doc uploaded] │  [+ Add transition]                                │
│ Exit rule  [all mandatory ✓] │                                                    │
│ ☐ Auto-advance  ☑ Allow skip │                                                    │
└──────────────────────────────┴───────────────────────────────────────────────────┘
```

**Validation before publish, naming the consequence.** *"Counselling has no exit transition — 14
applications would be stranded"* is the difference between a configurable workflow and a footgun.
The publish button stays disabled until the graph is sound: every non-terminal stage reachable and
escapable, no orphan stage holding live records, at least one start and one terminal.

**Live version and draft side by side, with the live application count**, so an admission head
editing in March understands exactly what they are about to affect.

---

## 6.8 Pipeline board

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ Pipeline    [Board] List Calendar    Grade ▾ Source ▾ Owner ▾ 🔍   [Saved ▾][+]  │
├─────────────┬─────────────┬─────────────┬─────────────┬─────────────┬────────────┤
│ Enquiry  42 │ Follow-up 68│ Documents 31│ Assessment22│ Decision  18│ Onboard  12│
│ ─────────── │ ─────────── │ ─────────── │ ─────────── │ ─────────── │ ────────── │
│ ┌─────────┐ │ ┌─────────┐ │ ┌─────────┐ │ ┌─────────┐ │ ┌─────────┐ │ ┌────────┐ │
│ │Aarav S. │ │ │Diya P.  │ │ │Kabir S. │ │ │Meera R. │ │ │Vivaan G.│ │ │Anaya M.│ │
│ │Grade I  │ │ │LKG      │ │ │Grade II │ │ │Grade I  │ │ │UKG      │ │ │Grade I │ │
│ │● 2d     │ │ │⚠ 6d     │ │ │● 1d 6/8 │ │ │● 3d  84%│ │ │● 1d ₹—  │ │ │◐ 7/10  │ │
│ │Referral │ │ │Website  │ │ │Walk-in  │ │ │Referral │ │ │Referral │ │ │Walk-in │ │
│ └─────────┘ │ └─────────┘ │ └─────────┘ │ └─────────┘ │ └─────────┘ │ └────────┘ │
│      ⋮      │      ⋮      │      ⋮      │      ⋮      │      ⋮      │     ⋮      │
└─────────────┴─────────────┴─────────────┴─────────────┴─────────────┴────────────┘
```

**Columns are stage *categories*, not stages** — six columns, not twenty-six. Expanding a column
splits it into its stages. A twenty-six-column board is unusable on any screen, and grouping by
category is exactly what the fixed-category decision (§0.4) was for.

**Drag = transition**, validated on drop: an illegal move snaps back with the reason
(*"Verification needs all mandatory documents verified — 2 remaining"*), and a move requiring a
reason opens the dialog before committing. **Cards carry the four things that drive triage**: name,
class, time-in-stage with SLA colour, source — plus one stage-specific signal (`6/8` documents,
`84%` marks, `₹—` unpaid).

**Virtualised columns.** At 50,000 applications the board renders what is visible; the count in the
header is a server aggregate, not `rows.length`.

---

## 6.9 Responsive behaviour

| Layout | Desktop ≥ 1280 | Tablet 768–1279 | Mobile < 768 |
|---|---|---|---|
| Frame | Sidebar + content | Collapsible sidebar | Bottom tab bar (Worklist · Pipeline · Search · More) |
| Workspace | 2-column + right rail | 2-column, rail becomes a tab | Single column; "At a glance" collapses to an expander |
| Pipeline board | 6 columns | 3 columns, horizontal scroll with snap | **List, not board.** Grouped by category with sticky headers |
| Seat matrix | Full table | Horizontal scroll, sticky class column | Card per class, quota as a stacked bar |
| Document viewer | Split | Stacked, viewer 60% | Full-screen viewer, actions in a bottom sheet |
| Marks entry | Grid | Grid, horizontal scroll | **One candidate per screen**, swipe to advance |
| Wizard | Stepper left, form right | Stepper collapses to a progress bar | Progress bar + one step per screen |
| Dashboard | 12-col grid | 6-col | Single column, priority-ordered, tasks first |
| Tables | Full | Priority columns + row expander | Cards |

**Two deliberate non-shrinks.** The pipeline board becomes a *list* on mobile rather than a
squeezed board, and marks entry becomes *one candidate per screen* rather than a scrollable grid.
Both are cases where the desktop interaction has no honest small-screen equivalent, and pretending
otherwise produces something worse than a different design.

---

## 6.10 Component inventory

Reused from the existing design system: `DataTable`, `PageHeader`, `StatCard`, `EmptyState`,
`ConfirmDialog`, `Form` + `form-fields`, `Badge`, `Card`, `Command` (⌘K), `Sheet`, `Tabs`.

New, admission-specific:

| Component | Used by |
|---|---|
| `StageBadge` | Everywhere a stage appears — colour + label + optional ageing chip |
| `StageStepper` | Workspace, wizard, portal tracker |
| `NextActionCard` | Workspace, portal |
| `PipelineBoard` + `PipelineCard` | Board view |
| `SeatMatrixGrid` | Seat matrix, dashboard widget |
| `QuotaBar` | Matrix, dashboard, reports |
| `DocumentViewer` + `FieldComparison` | Verification |
| `MarksGrid` | Marks entry |
| `ScoringSheet` | Interviews |
| `FunnelChart` · `SourceTable` · `AgeingHistogram` | Dashboard, reports |
| `TransitionGraph` | Stage editor |
| `RuleBuilder` + `RuleTester` | Rules settings |
| `CompletionChecklist` | Onboarding |
| `ApprovalTimeline` | Approvals |
| `ActivityTimeline` | Workspace, lead detail |
| `SlotPicker` | Visits, tests, interviews |
| `DuplicateCandidates` | Lead/application create |

---

## 6.11 Accessibility

Beyond the inherited AA baseline, three admission-specific commitments:

- **Stage is never colour-only.** Badge = colour + label; overdue = colour + explicit chip.
- **The document viewer is keyboard-complete**, and every rejection reason is real text — a
  screen-reader user must be able to verify documents, and a parent must receive a reason that reads
  as a sentence.
- **Marks entry is fully operable without a mouse** and announces save state politely (`aria-live`
  polite, not assertive — a live region shouting after every field is worse than silence).
