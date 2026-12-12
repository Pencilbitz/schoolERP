# 03 — Screen Specifications: Core

Five screens, each against the 15-point template (`00-README.md` §0.4). These five carry ~80% of
staff time in the module.

---

# S1 · Admission Dashboard

### 1. Purpose
Tell whoever opens it what needs doing in the next hour, and whether the season is on track.

### 2. User journey
Admission head opens the browser at 09:00 → dashboard → sees 12 documents awaiting verification and
6 offers expiring in 48 h → clicks the call list → works it. A counsellor lands on their own worklist
instead (`03-navigation.md` NR-6); only watchers land here.

### 3. Navigation
`/admission` · sidebar item 1, logo click, `⌘1`. Every tile links into the filtered list behind it.
Breadcrumb `Admission › Dashboard`. No back state to preserve — this is a root.

### 4. Layout
Full layout in `04-dashboard.md` §4.2. 12-column grid, tiles sized 1×1 to 2×2. Order is fixed by
role default, drag-reorderable, persisted per user.

**The largest tile is "Needs action", not a KPI.** Everything else on the screen is context for it.

### 5. Components
`StatCard` ×4 · `TaskList` · `SeatMatrixGrid` (compact) · `FunnelChart` · `SourceTable` ·
`AgeingHistogram` · `RevenueStack` · `ActivityFeed` · `MiniCalendar` · `QuotaBar` · `SavedViewMenu` ·
`FilterBar` · `WidgetGrid` (drag, resize).

### 6. User actions
| Action | Clicks | Notes |
|---|---:|---|
| Open a worklist from a task row | 1 | The primary path |
| Change session / class / source filter | 2 | Applies to every tile that declares support |
| Save the current filter set as a view | 3 | Named; optionally published tenant-wide |
| Reorder or resize tiles | drag | Persisted immediately, undo toast |
| Add or remove a widget | 3 | From a catalogue filtered by permission |
| Export a chart | 2 | CSV, or the table view |
| Drill from any number to its records | 1 | **Every number on this screen is a link** |

### 7. Validation
None — read-only. Filters validate ranges (`from ≤ to`), and an impossible combination shows the
"no match" empty state with a one-click widen rather than an error.

### 8. Success states
Not an action screen; "success" is freshness. Every tile shows `Updated 2 min ago`; the header
carries a manual refresh. After a drag-reorder: a toast with `Undo`.

### 9. Error states
Per-tile error boundary — one failed widget shows a retry card, the rest render. If the metrics job
is stale beyond 4× its interval the tile shows its last value with `updated 2 h ago` in warning
colour. Total shell failure shows one card with a retry and a link to status, never a blank page.

### 10. Empty states
- **New tenant, unconfigured:** the grid is replaced by a setup checklist (session → classes →
  capacity → documents → pipeline → publish form). Eleven zeros is not a dashboard.
- **Configured, no data:** *"No enquiries in this session yet."* + `[New enquiry]` + `[Publish the public form]`.
- **Filtered to nothing:** *"No records match. Try the last 90 days, or clear the class filter."*
- **Good news:** *"No documents awaiting verification."* with a check glyph.

### 11. Loading states
Shell renders instantly. Each tile is its own `<Suspense>` boundary with a skeleton matching its
final shape — a KPI skeleton is a number-sized block, not a grey rectangle, so the layout does not
jump. Streaming order: tasks → KPIs → seats → charts. Budget: shell < 1 s, each tile < 2 s p95.

### 12. Mobile
Single column, priority-ordered: **Needs action** first, then the four KPIs as a 2×2 grid, then
seats, then charts (each collapsed to a summary line with tap-to-expand). No drag-reorder on touch —
the order is the role default. Pull-to-refresh.

### 13. Tablet
6-column grid. Tasks span full width at the top; KPIs go 2×2; charts stack one per row. Sidebar is
an icon rail.

### 14. Accessibility
Each tile is a `<section>` with an `aria-labelledby` heading, so a screen-reader user can jump
between tiles by heading. Every chart has a table-view toggle that is itself keyboard-reachable and
is the announced representation. Numbers use `aria-label` with units spelled out (`"₹4.2 lakh at
risk"`, not `"4.2L"`). Live regions are polite and only on the activity feed. Tile drag has a
keyboard alternative (select, then arrow keys, in a documented reorder mode).

### 15. Future
Anomaly callouts ("applications down 22% week-on-week for LKG only"), forecast bands on the funnel,
cost-per-admission once source spend is captured, and a shared TV-mode board for the admission office
wall during season.

---

# S2 · Enquiry / Application List

### 1. Purpose
Find a set of records and act on them — individually or in bulk.

### 2. User journey
Counsellor needs everyone in Follow-up for Grade I who hasn't been contacted in 5 days → filters →
selects 18 → bulk-assigns a follow-up date → works the list. Or: front desk takes a call, searches by
phone, opens one record.

### 3. Navigation
`/admission/applications` (and `/admission/leads`). Views are URL state:
`?stage=follow_up&class=grade-1&owner=me&sort=-days_in_stage`. Every filter is shareable and
back/forward works. Exits: a row opens the quick-view drawer; the drawer's title opens the workspace.

### 4. Layout
```
┌────────────────────────────────────────────────────────────────────────────────┐
│ Applications                            [Import] [Export] [Print]  [+ New]     │
│ ┌──────────────┐ Stage ▾  Class ▾  Source ▾  Owner ▾  More ▾   [Saved views ▾] │
│ │ 🔍 Search    │ ● Follow-up ×   ● Grade I ×   ● Mine ×          Clear all      │
│ └──────────────┘                                                                │
│ 312 records · 18 selected                    ⚏ Density  ⚙ Columns  ⌗ Group      │
├────────────────────────────────────────────────────────────────────────────────┤
│ ☑ │ Name          │ App no  │ Class │ Stage        │ Days │ Owner  │ Next  │ ⋯ │
│ ☑ │ ◉ Aarav Sharma│ APP-0142│ I     │ ● Follow-up  │  6 ⚠ │ R.Nair │ Today │ ⋯ │
│ ☐ │ ◉ Diya Patel  │ APP-0187│ LKG   │ ● Documents  │  2   │ R.Nair │ 12 Apr│ ⋯ │
├────────────────────────────────────────────────────────────────────────────────┤
│ ▸ 18 selected   [Assign owner] [Set follow-up] [Move stage] [Export] [×]       │
├────────────────────────────────────────────────────────────────────────────────┤
│ ◂ 1 2 3 … 13 ▸        50 per page ▾                       Showing 1–50 of 312  │
└────────────────────────────────────────────────────────────────────────────────┘
```

### 5. Components
`DataTable` (TanStack) · `FilterBar` · `FilterChip` · `SavedViewMenu` · `ColumnSettings` ·
`DensityToggle` · `BulkActionBar` · `QuickViewDrawer` · `StageBadge` · `AvatarStack` · `Pagination` ·
`ContextMenu` · `ImportDialog` · `ExportMenu`.

### 6. User actions
| Action | Clicks | Notes |
|---|---:|---|
| Search | type | Debounced 250 ms, matches name/phone/email/numbers |
| Quick filter (chip) | 1 | Common ones as one-click chips: Mine · Overdue · Unassigned · Today |
| Advanced filter | 2–4 | Drawer; AND/OR groups; every field |
| Save current view | 3 | Named, optionally shared |
| Column settings | 2 | Show/hide, reorder by drag, **pin left/right** |
| Group by | 2 | Stage, class, owner, source — collapsible groups with counts |
| Open quick view | 1 | Drawer, deep-linked, `J`/`K` to move between records without closing |
| Open full record | 2 | Or `↵` on a focused row |
| Row context menu | right-click | Call · Log activity · Assign · Move stage · Copy link · Open in new tab |
| Bulk select | 1 | Header checkbox selects the page; a banner offers "select all 312" |
| Bulk action | 2 | Assign owner · Set follow-up · Move stage · Export · Print · Tag |
| Inline quick edit | 2 | Owner and next-follow-up are editable in-cell; nothing else |
| Import | 3 | §05 S16 |
| Export | 2 | CSV / Excel / PDF, respecting current filters and column choice |

### 7. Validation
Bulk stage moves validate **per record** and report per record: *"14 moved. 4 could not: 2 missing
documents, 2 lack permission."* — never a single "some records failed". Inline edits validate on
blur and revert with a toast on rejection. Filters with impossible ranges are corrected inline.

### 8. Success states
Inline edit: the cell flashes `success` for 400 ms. Bulk: a toast with the counts and `Undo` where
the action is reversible (owner, tags, follow-up date — not stage moves, which are audited
transitions). Export: a toast with the file, plus a download-centre entry for large jobs.

### 9. Error states
| Failure | Treatment |
|---|---|
| Query failed | Table region replaced by a retry card; filters preserved |
| Timeout on a wide filter | *"That search is taking too long. Narrow the date range?"* with a suggested range |
| Partial bulk failure | Per-record result list, downloadable |
| Permission lost mid-session | Rows remain, actions disable with a reason, toast explains |
| Stale row (edited elsewhere) | On save: *"This changed 2 minutes ago."* with a diff and Keep mine / Take theirs |

### 10. Empty states
- **No records at all:** *"No applications yet."* + `[New application]` + `[Import]` + a link to the public form.
- **Filtered to nothing:** shows the active filters as removable chips, plus *"Clear all"* and the nearest wider filter as a one-click suggestion.
- **Search no-match:** *"Nothing matches 'shrama'. Did you mean **Sharma**?"* — trigram suggestion, not a dead end.
- **No permission:** the screen is not reachable; the sidebar link is absent.

### 11. Loading states
First paint: header and filter bar are real (from URL), the table shows 10 skeleton rows at the
chosen density with realistic column widths. Subsequent filter changes keep the previous rows at 55%
opacity with a top progress bar — **the old data stays visible while the new loads**, so the user
keeps their place. Pagination and sort do the same. Infinite scroll is available as a per-user
preference; pagination is the default because staff need "how many" and "page 3".

### 12. Mobile
Cards, not a table. Each card: name, class, stage badge, days-in-stage, owner avatar, next action.
Tap opens the record; long-press opens the context menu. Filters move into a full-screen sheet with
the active count on the trigger. Bulk selection via a "Select" mode toggle. Sort in the sheet.

### 13. Tablet
Table with priority columns (name, class, stage, days, owner) and a row expander for the rest.
Filters remain a bar; advanced filter is a sheet. Bulk bar docks to the bottom.

### 14. Accessibility
Real `<table>` semantics with `<caption>` stating the filter and result count. Sortable headers are
buttons with `aria-sort`. Row selection is a checkbox with a label naming the record. The bulk bar is
`role="region"` with `aria-live="polite"` announcing the selection count. `J`/`K`/`↵`/`Space` work
without a mouse; focus is never trapped in the drawer without an `Esc` exit. Column pinning does not
break reading order.

### 15. Future
Server-side saved segments with membership counts, per-column filter popovers, an "explain this
filter" plain-English summary, and a diff view showing what changed in a saved view since last opened.

---

# S3 · New Enquiry

### 1. Purpose
Capture a walk-in or phone enquiry in under four minutes without losing the person on the other side
of the desk.

### 2. User journey
A parent walks in. The front desk opens Quick create → New enquiry (`⌘N`) → types a name and phone →
duplicate check runs → picks class and source → saves → the record opens with a follow-up already
scheduled.

### 3. Navigation
A **drawer** from anywhere (`⌘N`), or `/admission/applications/new` as a full page for deep-linking
and for the "expand" affordance. The drawer never loses the user's place. Escape prompts if dirty.

### 4. Layout
```
┌──────────────────────────────────── Drawer 560px ──┐
│ New enquiry                              ⤢    ×    │
│ ─────────────────────────────────────────────────  │
│ Student name *      [ Aarav Sharma              ]  │
│ Parent name         [ Rajesh Sharma             ]  │
│ Phone *             [ +91 98765 43210         ✓ ]  │
│   ⚠ 1 possible match                               │
│   ┌──────────────────────────────────────────────┐ │
│   │ Rohan Sharma · +91 98765 43210 · LKG · 3d ago│ │
│   │ Same parent, different child?                 │ │
│   │        [Link as sibling]  [Not a match]      │ │
│   └──────────────────────────────────────────────┘ │
│ Email               [                           ]  │
│ Class of interest * [ Grade I                 ▾ ]  │
│ Session             [ 2026-27                 ▾ ]  │
│ Source *            [ Walk-in                 ▾ ]  │
│ ─────────────────────────────────────────────────  │
│ ▸ More details (DOB, address, notes, tags)         │
│ ─────────────────────────────────────────────────  │
│ Owner  [ Me ▾ ]     Follow up  [ Tomorrow ▾ ]      │
│                                                     │
│           [Save & new]  [Save & open]  [Save]      │
└─────────────────────────────────────────────────────┘
```

**Six required fields, and one collapsed section for everything else.** The version of this screen
that asks for twenty fields is the version staff bypass by writing on paper.

### 5. Components
`Sheet` · `Form` + `form-fields` · `PhoneField` (normalising) · `DuplicateCandidates` ·
`ClassSelect` (session-scoped) · `SourceSelect` · `TagInput` · `DatePicker` (with relative presets) ·
`Collapsible` · `PhotoUpload` · `FileDrop`.

### 6. User actions
| Action | Clicks | Notes |
|---|---:|---|
| Save | 1 | Closes the drawer, toast with a link |
| Save & open | 1 | Goes to the workspace |
| Save & new | 1 | Keeps the drawer, clears the child fields, **retains parent, phone, source, owner** — the sibling case |
| Expand to full page | 1 | Preserves everything typed |
| Link as sibling | 1 | Prefills parent, address and contact from the matched record |
| Add photo / documents | 2 | Optional at this stage |
| Add tag / label / priority | 2 | In the collapsed section |
| Attach a campaign | 2 | Only shown when campaigns exist |

### 7. Validation
Inline, on blur, never blocking a save-as-draft:

| Field | Rule | Message |
|---|---|---|
| Student name | 2–120, letters/space/`.`/`'`/`-` | *"Enter the student's name."* |
| Phone | Normalises to E.164; 10-digit Indian numbers accepted bare | *"Enter a 10-digit mobile number."* |
| Email | Syntax + known-typo domains | *"Did you mean rajesh@gmail.com?"* |
| Class | Must be open for the chosen session | *"Grade I is closed for 2026-27. [Open admissions] or choose another class."* |
| DOB (if given) | Age rule for that class | *"Aarav will be 5y2m on 1 Apr 2026. Grade I needs 5y10m. [Apply for UKG] [Request relaxation]"* |
| Duplicate | Score ≥ 60 blocks, 30–59 warns | Candidate cards with actions, never a bare "duplicate found" |

### 8. Success states
Toast: *"Enquiry ENQ-0421 created. Follow-up set for tomorrow."* with `View` and `Undo` (60 s window,
because a mis-typed walk-in is caught immediately). If a duplicate was overridden, the record header
carries a dismissible note recording that.

### 9. Error states
Save failure keeps the drawer open with every value intact and a retry — **never a closed drawer and
a lost form**. Offline: saved locally, badge shows `Queued`, syncs on reconnect. Class list empty:
inline link to academic setup instead of an empty dropdown. Permission revoked: fields disable, the
typed content remains copyable.

### 10. Empty states
No sources configured → the Source select shows *"No sources yet — [Add one]"* and defaults to
Walk-in. No open session → the drawer refuses to open and instead shows a card explaining what to
configure, with a link.

### 11. Loading states
The drawer opens immediately with the form skeleton-free (it is a static form); only the class and
source selects show a 3-line skeleton while their options load, and they are pre-populated from cache
on repeat opens. Duplicate check runs debounced at 500 ms after the phone field, with an inline
spinner in the field — never a blocking modal.

### 12. Mobile
Full-screen sheet, not a drawer. Fields stack; the keyboard type is set per field (`tel`, `email`).
The duplicate card appears inline under the phone field. Actions dock to a sticky footer. `Save & new`
is the primary on mobile for event capture (a counsellor at an admission fair entering forty leads).

### 13. Tablet
Drawer at 640 px. Two-column field layout for the collapsed "More details" section.

### 14. Accessibility
Focus moves to the first field on open and returns to the trigger on close. The drawer is a
`role="dialog"` with `aria-modal`, labelled by its title, focus-trapped with `Esc` to exit.
Duplicate candidates are announced via a polite live region (*"1 possible match found"*) — not
assertive, which would interrupt typing. Required fields use `aria-required` and the error is linked
by `aria-describedby`, not conveyed by red alone.

### 15. Future
Voice capture for phone enquiries (transcribe while talking), business-card scan, WhatsApp
click-to-chat from the phone field, and a "capture mode" for admission fairs — full-screen, one field
at a time, offline-first, tuned for volume.

---

# S4 · Application Form (12-step wizard)

Behaviour, field lists, validation layers, autosave semantics and edge cases are fully specified in
`07-application-wizard.md`. Not repeated. What follows is the **presentation** contract.

### 1. Purpose
Capture a complete application without the applicant abandoning it.

### 2. User journey
A parent receives a portal link, opens it on a phone during a commute, completes four steps, resumes
on a laptop that evening, uploads documents, submits. Or: a counsellor completes it at the desk with
the parent present, overriding one rule with a reason.

### 3. Navigation
`/admission/applications/[id]/edit` (staff) and `/portal/[id]/form` (applicant) — **one
implementation**. Each step is a URL (`?step=4`) so browser back moves between steps, which is what
users expect and almost no wizard implements. Leaving with unsaved changes prompts; drafts persist
regardless.

### 4. Layout
Wireframe in `07-application-wizard.md` §7.2. Stepper rail left (240 px), form centre (max 720 px),
sticky summary right on `≥ xl`. Sticky footer: `Back` · `Save draft` · `Next`.

The **sticky summary** shows what has been captured so far — name, class, quota, age check, document
count — so a parent on step 9 can see that step 1 is still right without navigating.

### 5. Components
`WizardShell` · `StepperRail` · `ProgressBar` (weighted by remaining required fields, not step count)
· `FieldRenderer` (config-driven) · `SaveIndicator` · `ConditionalSection` · `FileDrop` ·
`DocumentChecklist` · `ReviewPanel` · `ConsentCheckbox` · `ConflictDialog`.

### 6. User actions
`Next` (validates and reveals — **never disabled**), `Back`, `Save draft` (bypasses validation),
jump to any visited step via the rail, edit-from-review (jumps back with the field focused), submit.
Staff additionally: override a rule with a reason, mark a document physically received, submit
incomplete with a documented reason.

### 7. Validation
Six layers, `07-application-wizard.md` §7.4. Presentation rules: errors appear under the field and in
a persistent cross-step counter (`2 fields need attention`) in the rail; the counter is clickable and
walks the user through them.

### 8. Success states
Per-step: the rail dot fills, the save indicator stamps a time. On submit: a confirmation screen with
the application number, what happens next in plain language, the fee if due, and a portal link.

### 9. Error states
Autosave failure shows `Save failed — retrying` in the header and retries with backoff; the user can
keep typing. Conflict (two devices) shows a diff dialog. Upload failure is per-file with retry.
Session expiry re-authenticates and returns to the same step and field.

### 10. Empty states
A step switched off by configuration is removed from the rail entirely (renumbered), not shown
disabled. A conditional step that does not apply shows `—` in the rail with a tooltip.

### 11. Loading states
Step content is client-rendered from already-fetched config — moving between steps is instant, with
no spinner. Only the initial load has a skeleton (rail + one field group). Document thumbnails load
lazily.

### 12. Mobile
Rail collapses to a progress bar with `Step 4 of 12 · Previous school`. One step per screen. Sticky
footer with `Back` and `Next` at 48 px height. The summary becomes a collapsible header. Autosave on
every field blur, because a mobile session is far likelier to be interrupted.

### 13. Tablet
Rail as icons + numbers (80 px), form full width, summary as a collapsible right panel.

### 14. Accessibility
The stepper is a `<nav>` with an ordered list; each step reports `aria-current="step"` and its state
in text (`"Step 4 of 12, in progress"`). Moving steps moves focus to the step heading and announces
it. The save indicator is a polite live region. Every conditional reveal is announced. Error summary
at the top of each step is a focusable list linking to fields — the pattern screen-reader users
actually rely on.

### 15. Future
Field-level presence when staff and applicant are both in the form, PDF pre-fill from an uploaded
form, resumable upload for large scans, and per-step analytics showing where applicants abandon.

---

# S5 · Application Details (workspace)

### 1. Purpose
Everything about one applicant, and the single next action.

### 2. User journey
A verifier opens it from the queue, checks documents, moves it forward. A counsellor opens it before
a call and reads the last three activities. A principal opens it from the approval queue and needs
context in five seconds.

### 3. Navigation
`/admission/applications/[id]` with tab sub-routes (`/documents`, `/assessment`, `/fees`,
`/timeline`, `/audit`). Entry from: list, board, queue, search, palette, notification. **The
breadcrumb preserves the route in**, so Back returns to the queue with filters intact.

### 4. Layout
Full wireframe in `06-ui-layouts.md` §6.3. Header (identity + stage + owner + blocker + one primary
action) → tabs → two-column content with a sticky right rail.

### 5. Components
`RecordHeader` · `StageBadge` · `StageStepper` · `NextActionCard` · `Tabs` (as routes) ·
`AtAGlancePanel` (sticky) · `ActivityTimeline` · `CommentThread` · `DocumentChecklist` ·
`ApprovalTimeline` · `PaymentSummary` · `AuditDrawer` · `ContextMenu`.

### 6. User actions
| Action | Clicks | Notes |
|---|---:|---|
| Primary transition | 1 | Derived from stage + permission; blocked ones state the blocker |
| Secondary transitions | 2 | Overflow menu, grouped by kind (advance / branch / return / terminate) |
| Log an activity | 2 | Drawer, prefilled with the record |
| Add a comment | 1 | Inline composer at the bottom of the timeline; `@` mentions notify |
| Assign / reassign owner | 2 | Inline in the header |
| Edit the application | 1 | Opens the wizard at step 1, or at the section clicked from the Form tab |
| Withdraw | 3 | Reason required; releases the seat |
| Copy link / open in new tab | right-click | |
| Print / export the record | 2 | Full application PDF |

### 7. Validation
Transitions run guard rules and show failures as a list with links: *"Cannot move to Seat allocation:
2 documents unverified. [Open documents]"*. Comment composer requires non-empty text; reason fields
enforce a minimum length where the transition demands it.

### 8. Success states
A stage move animates the stepper forward (`stage` duration), the header updates in place, a toast
confirms with `Undo` where the transition is a `return` or an assignment (never for terminal or
audited decisions). The timeline gains an entry immediately, optimistically.

### 9. Error states
Guard failure: an inline card under the primary action, not a toast — the user must see it next to
the thing they clicked. Optimistic transition rejected: the stepper snaps back with a reason.
Concurrent edit: diff dialog. Deleted/merged record: a redirect to the survivor with an explanation.

### 10. Empty states
Per-tab: *"No documents required for this class."* · *"No assessment configured."* ·
*"No payments recorded."* · *"No comments yet — start the thread."* Each with the relevant action
where one exists.

### 11. Loading states
Header and tabs render from the list's cached row (name, class, stage) so the identity is instant;
tab content streams. Each tab is its own boundary — the Documents tab loading does not block the
timeline. Skeletons match final shape.

### 12. Mobile
Header collapses to name + stage + a sticky bottom action bar holding the primary action. Tabs become
a horizontally scrolling chip row. The right rail moves to a collapsed "At a glance" accordion at the
top. The timeline is the default tab on mobile — it is what people check on a phone.

### 13. Tablet
Two columns; the right rail becomes a fourth tab. Header keeps the full identity block.

### 14. Accessibility
Header is `<h1>` with the applicant's name; stage and blocker are text, not only colour. Tabs are a
real tablist with arrow-key navigation and `aria-controls`. The timeline is an ordered list with
absolute timestamps in `<time datetime>` (relative text is `aria-label`led with the absolute value).
The primary action button's disabled state carries `aria-describedby` pointing at the blocker text.

### 15. Future
Side-by-side compare of two applicants (for borderline decisions), an inline call widget writing an
activity automatically, a "why is this stuck" explainer tracing the blocking rule, and presence
indicators when two staff open the same record.
