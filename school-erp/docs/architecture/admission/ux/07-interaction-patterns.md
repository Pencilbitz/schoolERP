# 07 — Interaction Patterns

The cross-screen behaviours the brief lists under "UX requirements". Specified once; every screen
inherits them.

---

## 7.1 Minimum clicks

Measured, not asserted. These are the module's click budgets, and a screen that exceeds its budget is
a bug.

| Task | Budget | Path |
|---|---:|---|
| Capture a walk-in enquiry | 8 | `⌘N` → 6 fields → Save |
| Log a call outcome | 3 | Row context menu → Log call → outcome → Save |
| Verify a document | 1 | `V` in the queue |
| Reject a document with a reason | 3 | `R` → reason → Confirm |
| Move a record one stage | 1 | Primary action in the header |
| Move 40 records one stage | 4 | Select all → Bulk → Move stage → Confirm |
| Approve an admission | 1 | Approve in the queue |
| Promote waiting-list rank 1 | 2 | Cell → Promote |
| Record a payment | 4 | Record payment → amount → mode → Save |
| Enter marks for a candidate | 3 keys | Three numbers, `Tab` between |
| Find a record by phone | 2 | `⌘K` → type → `↵` |
| Reach any list filtered | 1 | From any dashboard number |

**Two rules that produce these numbers.** First, one primary action per screen, derived from state —
the user never chooses which of eleven buttons applies. Second, every number on every dashboard and
every count in every badge is a link to the records behind it; navigation-by-number removes an entire
class of "go to the list, then filter" sequences.

---

## 7.2 Keyboard

### Global
Specified in `02-global-shell.md` §2.13.

### List and table
| Key | Action |
|---|---|
| `↑` `↓` | Move row focus |
| `↵` | Open the focused record |
| `Space` | Toggle selection |
| `⇧↑` `⇧↓` | Extend selection |
| `⌘A` | Select all on page |
| `E` | Quick-edit the focused row |
| `X` | Open the row context menu |
| `F` | Focus the filter bar |
| `[` `]` | Previous / next page |

### Queue (verification, approval)
| Key | Action |
|---|---|
| `J` `K` | Next / previous item |
| `V` | Verify / approve |
| `R` | Reject (opens the reason) |
| `U` | Request re-upload |
| `W` | Waive |
| `O` | Open the full record in a new tab |
| `Esc` | Back to the queue, position preserved |

### Grid (marks, scoring)
| Key | Action |
|---|---|
| `Tab` `↵` | Next field, across |
| `⇧Tab` | Previous field |
| `↑` `↓` | Same column, next row — how marks are actually entered |
| `A` | Mark absent |
| `⌘S` | Save all |

### Board
| Key | Action |
|---|---|
| `←` `→` | Move between columns |
| `↑` `↓` | Move between cards |
| `M` | Move the focused card (opens a stage picker) |
| `↵` | Open |

**Every shortcut is discoverable.** `?` opens a sheet grouped by context, showing only the shortcuts
valid where the user is. Shortcut hints appear in menus next to their items and in the footer of
queue screens. A shortcut nobody knows about is not a feature.

**No single-letter shortcut fires while a text input has focus.** This is the defect that makes
keyboard-heavy web apps hostile, and it is checked in review.

---

## 7.3 Undo and redo

Not a global undo stack — a per-action undo with an honest scope. A universal `⌘Z` across a
multi-user server-backed system is a promise that cannot be kept, and breaking it is worse than not
offering it.

| Action | Undo | Window | Mechanism |
|---|:--:|---|---|
| Create enquiry / lead | ✓ | 60 s | Soft delete |
| Inline field edit | ✓ | 30 s | Value restore |
| Assign owner | ✓ | 60 s | Reassign |
| Set follow-up date | ✓ | 60 s | Restore |
| Add / remove tag | ✓ | 60 s | Restore |
| Bulk assign / tag / date | ✓ | 60 s | Batch restore |
| Dashboard tile reorder | ✓ | 60 s | Layout restore |
| Import batch | ✓ | 24 h | Batch rollback |
| Soft delete | ✓ | 30 days | Restore from the archive screen |
| **Stage transition** | ✗ | — | A `return` transition, audited — not an undo |
| **Approval / rejection** | ✗ | — | A `revert`, requiring approval and a reason |
| **Payment** | ✗ | — | A reversal row (invariant I-10) |
| **Document verification** | ✗ | — | A new review decision, appended |
| **Student creation** | ✗ | — | An admission reversal, principal-approved |

The line is: **anything another person may have already acted on is not undoable, it is correctable**,
and the correction is a first-class audited event rather than a quiet rewind.

Redo exists only within the wizard and the rich-text editor, where it is local and safe.

---

## 7.4 Bulk actions

| Property | Rule |
|---|---|
| Selection | Header checkbox selects the page; a banner offers "select all N matching" |
| Scope clarity | The bar always states the count and whether it is the page or the whole filter |
| Permission | Actions valid for only some of the selection are shown disabled with "valid for 12 of 18" |
| Confirmation | Anything irreversible names the count and the consequence, and requires typing the count for > 50 records |
| Execution | Chunked server-side; a progress toast for > 20 records |
| Result | **Per-record outcomes**, never "some failed" — a downloadable list of what succeeded and why the rest did not |
| Undo | Where the action is reversible (§7.3), one undo reverses the whole batch |
| Limit | 500 per operation, stated in the UI before the user selects 3,000 |

---

## 7.5 Quick edit

Only two column types are inline-editable in any list: **owner** and **next follow-up date**. These
are the two fields staff change in bulk while scanning, and they are both low-risk.

Everything else opens the record. An ERP where every cell is editable is an ERP where every mis-click
is a data change, and the audit trail fills with accidents.

Pattern: click (or `E`) → the cell becomes a control with the current value selected → `↵` saves,
`Esc` cancels, `Tab` saves and moves to the next editable cell in the column. Saving flashes the cell
`success` for 400 ms. Failure reverts with a toast naming the reason.

---

## 7.6 Context menu

Right-click on any row, card or record header. Also reachable by `X` and by the row's `⋯` — never
right-click only, which is invisible on touch and to keyboard users.

Contents, in this order: the record's available transitions (blocked ones shown with the reason) ·
Log activity · Assign owner · Set follow-up · Copy link · Open in new tab · Print · Archive.

Filtered by permission. Never more than nine items; overflow goes to a submenu.

---

## 7.7 Drag and drop

Used in exactly four places, and each has a full keyboard equivalent:

| Where | Drag | Keyboard equivalent |
|---|---|---|
| Pipeline board | Card between columns | Focus card → `M` → pick stage |
| Interview calendar | Applicant into a slot | Focus applicant → `↵` → pick slot |
| Dashboard | Tile reorder | Focus tile → `Space` to lift → arrows → `Space` to drop |
| Column settings | Column reorder | Focus → `Space` → arrows → `Space` |
| Import mapping | Column mapping | Select from a dropdown |

Rules: a drag shows a 6° tilt and elevation; valid targets highlight; invalid targets show a red
outline **and the reason as a floating label**; dropping is optimistic with a snap-back and an
explanation on rejection; a drag that would move a record backwards prompts for a reason before
committing; touch requires a 200 ms long-press to start, so scrolling still works.

---

## 7.8 Optimistic updates

Applied where the server almost always agrees and the failure is cheap to explain:

| Action | Optimistic | Why |
|---|:--:|---|
| Stage transition | ✓ | Guards are known client-side; a rejection snaps back with the reason |
| Inline edit | ✓ | |
| Comment | ✓ | Appears immediately, greyed until confirmed |
| Tag, assign, follow-up date | ✓ | |
| Mark entry | ✓ | Per row, with a visible save state |
| Document verify | ✓ | The queue advances immediately; a rejection re-inserts the item |
| **Seat allocation** | ✗ | It can genuinely fail under contention (EC-1). Showing a seat as held and then taking it back is worse than a 400 ms wait |
| **Payment** | ✗ | Money is never shown as received before it is |
| **Approval** | ✗ | A decision shown as made and then reversed is unacceptable |
| **Student creation** | ✗ | |

The rule: optimistic where failure is rare and recoverable; never where the user would act on the
false state.

---

## 7.9 Offline

Progressive, not a full offline app:

| Capability | Support |
|---|---|
| Read visited routes | ✓ from cache, with an `Offline` strip and the cache age |
| Read unvisited routes | ✗ — an offline empty state with retry |
| Draft the wizard | ✓ IndexedDB, syncs on reconnect |
| Enter marks | ✓ queued per row, syncs on reconnect |
| Score interviews | ✓ queued — school Wi-Fi in an interview room is unreliable |
| Log activities and comments | ✓ queued |
| Create an enquiry | ✓ queued, gets a temporary reference until synced |
| Upload documents | ✓ queued, resumable |
| Verify documents | ✗ — requires the file and a fresh decision state |
| Allocate seats, approve, take payment | ✗ — contended or financial; never queued |

The strip shows a queued-mutation count and a `Sync now`. Conflicts on reconnect show a diff with
`Keep mine / Take theirs` rather than silently resolving. A queued item that fails validation on sync
surfaces in the notification centre with the record and the reason — it never disappears.

---

## 7.10 Motion in practice

Tokens in `01-design-system.md` §1.5. Where they are used:

| Interaction | Motion |
|---|---|
| Drawer / sheet open | `slow`, translate from the edge |
| Dialog | `base`, fade + 4 px rise |
| Dropdown / popover | `base`, fade + 2 px, origin at the trigger |
| Tab change | Content cross-fade `fast`; the indicator slides `base` |
| Pipeline card move | `stage` — the one expressive duration, because the user must follow where the record went |
| Row save confirmation | `fast` background flash, 400 ms hold, `fast` fade |
| Skeleton → content | `fast` cross-fade, never a pop |
| Toast | `base` slide from the bottom-right (bottom-centre on mobile) |
| Stepper advance | `stage`, the fill sweeping forward |
| Number change (counts, balances) | Count-up over 300 ms for changes < 20; instant beyond, because a spinning four-digit number is illegible |

`prefers-reduced-motion: reduce` collapses everything to a 40 ms opacity change, including the
pipeline card move, which becomes an instant reposition with a 600 ms highlight so the destination is
still findable.

---

## 7.11 Accessibility

WCAG 2.2 AA across the module, plus five commitments specific to admission:

1. **No stage, status or result is conveyed by colour alone.** Badge = colour + label. Overdue =
   colour + an explicit chip. Mismatch = colour + the word.
2. **The document viewer is keyboard-complete**, and every rejection reason is prose, because it is
   sent to a parent and read by a screen reader.
3. **Marks entry and scoring are fully operable without a mouse**, and announce save state politely —
   an assertive live region firing after every field is worse than silence.
4. **Amounts and dates carry spelled-out accessible labels.** `₹82,250` and `12/03/2020` are both
   mangled by screen readers; the `aria-label` says "eighty-two thousand two hundred and fifty
   rupees" and "twelfth of March twenty twenty".
5. **The applicant portal meets AA against the tenant's own brand colour**, checked at upload, with
   an auto-darkened UI variant when the brand fails.

Structural rules: one `<h1>` per page; landmarks on every region; focus visible always and never
removed; focus returns to the trigger when an overlay closes; focus moves to the heading of newly
revealed content; no keyboard trap anywhere; `Esc` closes the top-most overlay; text resizes to 200%
without loss; 44 × 44 px touch targets below `md`; every form control has a visible label (never
placeholder-as-label); errors are linked by `aria-describedby` and summarised at the top of long
forms as a focusable list.

Testing: axe in CI on every route, manual keyboard-only pass per screen before sign-off, and NVDA +
VoiceOver spot checks on the five flagship screens and the portal.

---

## 7.12 Performance budgets

Interaction budgets, because "premium" is mostly latency:

| Interaction | Budget |
|---|---|
| Route change (shell already loaded) | < 100 ms to first content |
| Filter applied | < 300 ms with previous data retained |
| Row open (quick view) | < 150 ms — prefetched on hover/focus |
| Queue advance (`J`) | < 50 ms — next item prefetched |
| Keystroke to render in any grid | < 16 ms |
| Autosave round trip | < 400 ms, never blocking input |
| Optimistic action to confirmation | < 800 ms, or it shows a pending state |
| Board with 50,000 applications | p95 < 800 ms |
| Dashboard shell | < 1 s; each tile < 2 s |
| Portal on 3G | Interactive < 3 s, shell JS < 40 KB |

Techniques: virtualise above 200 rows; prefetch on hover and focus; stream with `<Suspense>` per
region; keep tab content in separate boundaries; cache config (stages, rules, classes, document
types) aggressively since it changes rarely; debounce search at 250 ms and filters at 150 ms; never
re-render a table on an unrelated state change.

---

## 7.13 Error message style

Every message in the module follows one shape: **what happened · why · what to do**, in the user's
language, with the action as a button where one exists.

| Instead of | Write |
|---|---|
| "Invalid date of birth" | "Aarav will be 5y2m on 1 April 2026. Grade I needs 5y10m. `[Apply for UKG]` `[Request age relaxation]`" |
| "Duplicate found" | "Rohan Sharma has the same phone number, enquired 3 days ago. `[Link as sibling]` `[Not a match]`" |
| "Seat allocation failed" | "That seat was just taken. Diya has been placed at waiting-list rank 1. `[View waiting list]`" |
| "Permission denied" | "You cannot approve management-quota admissions. This needs the Principal. `[Request approval]`" |
| "Some records failed" | "14 moved. 4 could not: 2 missing documents, 2 lack permission. `[See details]`" |
| "An error occurred" | "We couldn't save that. Your work is still here. `[Try again]`" |
| "Upload failed" | "We couldn't read that file. Take a clearer photo, or upload a PDF. `[Choose file]`" |

Never shown to a user: error codes, stack traces, table or column names, the word "invalid" without a
reason, or the word "error" where a plain sentence will do.

---

## 7.14 Review checklist

A screen is not done until every line is true. This is the checklist used in PR review.

- [ ] One primary action, derived from state, never a row of equal buttons
- [ ] Every disabled control has a reason, visible or on hover/focus
- [ ] All three empty states implemented and distinguishable
- [ ] Loading skeleton matches the final shape; cached content does not skeleton
- [ ] Error states cover user-caused, system-caused, permission and concurrency
- [ ] Every filter and tab is in the URL; back and forward behave
- [ ] Keyboard-complete; shortcuts listed in `?`; no single-letter key fires in a text field
- [ ] Focus visible, ordered, returned on close; no traps
- [ ] Nothing conveyed by colour alone
- [ ] Works at 360 px; touch targets ≥ 44 px; hover affordances have tap equivalents
- [ ] Renders correctly in light and dark
- [ ] Respects `prefers-reduced-motion`
- [ ] Amounts, dates and units have spelled-out accessible labels
- [ ] Print stylesheet produces something a school would actually file
- [ ] Interaction budgets met (§7.12)
- [ ] axe clean; manual keyboard pass done
