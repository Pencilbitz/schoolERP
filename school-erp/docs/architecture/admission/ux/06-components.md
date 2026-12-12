# 06 — Component Inventory

Every component the module needs, with its states. Built on shadcn/ui where one exists; listed here
only when admission adds behaviour, states or constraints beyond the primitive.

---

## 6.1 Reused from the existing design system

`Button` · `Input` · `Textarea` · `Select` · `Checkbox` · `Radio` · `Switch` · `Slider` · `Label` ·
`Card` · `Tabs` · `Accordion` · `Dialog` · `Sheet` · `Drawer` · `Popover` · `Tooltip` · `HoverCard` ·
`DropdownMenu` · `ContextMenu` · `Command` · `Toast` · `Alert` · `Badge` · `Avatar` · `Separator` ·
`Skeleton` · `Progress` · `Calendar` · `DatePicker` · `DataTable` · `Form` + `form-fields` ·
`PageHeader` · `StatCard` · `EmptyState` · `ConfirmDialog`.

These are used as-is. The eight states in `01-design-system.md` §1.9 apply to all of them, and any
that does not implement `disabled + reason` is amended rather than worked around.

---

## 6.2 Admission components

### Status and identity

**`StageBadge`** — the most-rendered component in the module.
Props: `stage`, `size` (`sm|md`), `showAge`, `interactive`.
States: default · with ageing chip (`4d`) · overdue (amber) · critical (red) · terminal (muted) ·
interactive (opens a transition menu on click).
Rules: colour + label always; the ageing chip is separate text, never a colour change alone; truncates
with a tooltip carrying the full label at `sm`.

**`StageStepper`** — the record's whole story in one line.
Props: `stages`, `current`, `history`, `orientation`, `compact`.
States: complete (`●` + duration beneath) · current (`◐` + live timer) · upcoming (`○`) ·
skipped (`—` + tooltip with who skipped and why) · returned-to (`↺`).
Horizontal on desktop, vertical on mobile, compact (dots only) in table cells.

**`RecordHeader`** — identity, stage, owner, blocker, one primary action.
States: normal · blocked (blocker line visible, primary disabled with reason) · terminal (actions
collapse to an overflow) · read-only (archived session).

**`NextActionCard`** — one sentence and one button.
States: actionable · blocked (states the blocker, links to it) · waiting on someone else (names them)
· nothing to do (collapses).

### Lists and tables

**`DataTable`** in admission mode adds: column pinning (left/right), grouping with collapsible
group headers and counts, row selection with a "select all N" banner, inline quick-edit on two
designated columns, density binding, virtualisation above 200 rows, and a per-row overflow that
mirrors the context menu.
States: loading (skeleton at correct density) · refreshing (previous rows at 55% + top progress) ·
empty (three variants, §6.4) · error (retry card, filters preserved) · partial failure (row-level
error markers).

**`FilterBar`** + **`FilterChip`** — URL-backed. Chips are removable, show the value, and overflow
into `+3 more`. `Clear all` appears only when something is set.

**`SavedViewMenu`** — personal and shared views, with an indicator when the current filter set has
diverged from the saved view and a `Save changes / Save as new` choice.

**`BulkActionBar`** — docks to the bottom of the viewport when a selection exists. Shows the count,
the actions permitted **on every selected record** (actions valid for only some are shown disabled
with "valid for 12 of 18"), and a clear button. Announced politely.

**`QuickViewDrawer`** — deep-linked, `J`/`K` navigable without closing, with an "open full record"
affordance. Never a modal — the list stays visible and scrollable behind it.

### Pipeline

**`PipelineBoard`** / **`PipelineCard`** — columns are stage *categories* (six), expandable to
stages. Virtualised. Drag = transition, validated on drop.
Card states: normal · overdue · blocked · selected · dragging (6° tilt, shadow) · drop-invalid (red
outline + the reason as a floating label) · optimistic (55% opacity until confirmed) · reverting.

**`TransitionGraph`** — the stage editor canvas. Nodes draggable, edges labelled by kind, invalid
configurations outlined with the problem stated in a panel. Read-only mode for published versions.

### Documents

**`DocumentViewer`** — PDF and image, zoom/rotate/fit/fullscreen/download, page navigation, keyboard
complete, per-document-type rotation memory.
States: loading (page-shaped skeleton at correct aspect) · rendered · unsupported format (download
fallback, **decision panel still enabled**) · scan pending (disabled with reason) · scan failed
(blocked, never previewed) · missing file.

**`FieldComparison`** — form value vs document value per configured field.
States: match (`✓`) · mismatch (`⚠` with both values) · not extracted (`—`, manual check) ·
not configured (component hidden entirely).

**`DocumentChecklist`** — per-application, grouped mandatory/optional, each row showing status,
version count and last action. Inline upload where permitted.

**`ReasonPicker`** — picklist plus free text, with the constraint that the chosen reason is sent to
the applicant verbatim. `Other` requires text ≥ 10 characters.

### Assessment

**`MarksGrid`** — per-row autosave, keyboard grid semantics (`Tab`/`↵` across, arrows within a
column, `A` for absent), inline non-blocking validation, live cut-off consequence.
Row states: empty · editing · saving (`●`) · saved (`✓` + timestamp) · error (`⚠`, excluded from
totals, focus not stolen) · absent · locked (published).

**`ScoringSheet`** — criteria with rating controls, recommendation radio, remarks, and panel progress
that reveals others' scores **only after submission**.

**`SlotPicker`** — capacity-aware, shows remaining per slot, disables full ones with the count,
warns on double-booking with the clash named.

### Seats

**`SeatMatrixGrid`** — class × quota with `Cap/Adm/Held/Free`, fill bars, cell drill-through,
optional heat-map layer, projection callout. Realtime cell updates animate.

**`QuotaBar`** — `filled/allotted` with a fill bar; shortfall against a statutory quota is the only
warned state (full is success).

**`WaitingListDrawer`** — ranked, with the rank basis expandable, promote actions, and manual
promotion gated behind a reason.

### Decision and money

**`ApprovalTimeline`** — ordered route with each approver's state, decision, timestamp and comment.
Pending steps show who is expected. Current step highlighted.

**`SignaturePad`** — draw or type. Always offers the typed alternative (a drawn signature is not
keyboard-operable). Labelled as a record of assent, not a cryptographic signature.

**`FeeSummary`** — line items where every reduction names its approver and date.

**`PaymentTimeline`** — append-only. Reversals and refunds appear as their own entries linked to the
original; nothing is ever edited in place.

### Onboarding

**`CompletionChecklist`** — saga steps with status, attempts, error and retry.
Step states: pending · running (spinner + elapsed) · done (+ result link) · failed (+ error +
`Retry`) · skipped (+ reason) · **blocked (+ the missing dependency named)**.
The blocked state is the one that matters: *"ID card — file storage not configured"* is actionable;
a missing row is not.

**`StudentCard`** + **`QRPreview`** + **`BarcodePreview`** — client-rendered, with text alternatives
stating what they encode.

### Cross-cutting

**`ActivityTimeline`** — grouped by day, filterable by kind, infinite-scrolling upward, with
absolute timestamps in `<time datetime>` and relative text as the label.

**`CommentThread`** — `@` mentions with notification, edit within 5 minutes, soft delete leaving a
tombstone, attachments.

**`DuplicateCandidates`** — candidate cards with the matching signals shown, and three actions:
`Link as sibling` · `Not a match` · `Open existing`.

**`RuleBuilder`** + **`RuleTester`** — subject/operator/value/scope/effect/message, and a tester that
reports how many open applications a change would newly block.

**`ImportPreviewGrid`** — editable cells, issue filter, per-row status.

**`ProgressTracker`** (portal) — the applicant-facing stepper, plain language, no internal stage
names.

---

## 6.3 Component states matrix

Every component is reviewed against this table. A component ships when all applicable cells are
implemented — not when the happy path renders.

| | Default | Hover | Focus | Active | Selected | Disabled | Loading | Error | Empty |
|---|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|:--:|
| Button | ✓ | ✓ | ✓ | ✓ | — | ✓+reason | ✓ | — | — |
| Input | ✓ | ✓ | ✓ | — | — | ✓+reason | ✓ | ✓ | ✓ placeholder |
| StageBadge | ✓ | ✓* | ✓* | — | — | — | ✓ | — | — |
| DataTable row | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — |
| DataTable | — | — | — | — | — | — | ✓ | ✓ | ✓ ×3 |
| PipelineCard | ✓ | ✓ | ✓ | ✓ drag | ✓ | ✓ | ✓ optimistic | ✓ revert | — |
| DocumentViewer | ✓ | — | ✓ | — | — | ✓ | ✓ | ✓ ×4 | ✓ |
| MarksGrid cell | ✓ | ✓ | ✓ | ✓ | — | ✓ locked | ✓ saving | ✓ | ✓ |
| SeatMatrix cell | ✓ | ✓ | ✓ | — | — | — | ✓ | ✓ | ✓ |
| CompletionStep | ✓ | — | ✓ | — | — | — | ✓ running | ✓ failed | ✓ blocked |

\* interactive variants only.

---

## 6.4 The three empty states

Every list, queue and table implements all three. Conflating them is the most common empty-state
failure, and it produces the message *"No data"* — which tells the user nothing about what to do.

| Variant | When | Message shape | Action |
|---|---|---|---|
| **First use** | The tenant has never had one of these | What this is for, in one sentence | The action that creates the first one |
| **Filtered to nothing** | Filters exclude everything | The active filters, as removable chips | `Clear all` + the nearest wider filter as one click |
| **Good news** | The queue is legitimately empty | Positive framing + today's count | Nothing, or a link to the next queue |

Example, same screen, three states:

- *"No applications yet. Applications appear here once someone enquires."* → `[New application]` `[Import]`
- *"No applications match Stage: Follow-up · Class: Grade I · Owner: Me."* → `[Clear all]` `[Show all owners]`
- *"Nothing to verify. 12 documents verified today."* → `[Go to approvals]`

---

## 6.5 Toast and notification policy

| Situation | Treatment |
|---|---|
| Single-record action with a consequence | Toast, 5 s, with `Undo` where reversible |
| Repeated action in a queue (verify, mark, score) | **No toast.** Inline confirmation only — 34 toasts is noise |
| Bulk action | Toast with counts and a link to the per-record result |
| Background job finished | Notification centre entry, not a toast (the user may have moved on) |
| Error the user caused | Inline, at the control — never a toast |
| Error the system caused | Toast with retry |
| Destructive action | Never a toast alone; a confirm dialog naming the consequence first |

**Errors the user caused go next to the control that caused them.** A toast that disappears while the
user is reading their own form is the worst possible place for a validation message.

---

## 6.6 Skeleton rules

1. A skeleton matches the **shape** of what replaces it — a KPI skeleton is number-shaped, a table
   skeleton has the right column count and row height for the current density.
2. Skeletons never animate faster than 1.5 s per cycle; faster reads as an error.
3. Content that is already cached renders immediately — a record's name and stage come from the list
   row, so a workspace header never skeletons.
4. Nothing skeletons for less than 200 ms; below that it flashes and reads as a glitch. Below the
   threshold the previous content stays.
5. Above 3 s, the skeleton is replaced by a message with what is being loaded and a cancel.
