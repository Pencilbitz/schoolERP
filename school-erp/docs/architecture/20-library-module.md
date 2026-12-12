# 20 — Library Management (Phase 10)

Greenfield, built from a 38-page requirements brief covering the full lifecycle:
setup → catalogue & stock → circulation → control → reports & analytics. Before
`0205` there was no table, no page key and no route — `admission`'s own delivery
set (§0.6) already named library membership as a hook admission would one day
emit an event toward, and this is that module arriving.

The brief describes 38 screens across three phases. Building all of them in one
pass isn't reviewable, so delivery is sequenced into increments (§4) mirroring
the brief's own Phase 1/Core → Phase 2/Control → Phase 3/Advanced split. This
document is intentionally one file, not a multi-document set like `admission/`
or `iam/` — the module doesn't yet carry that much irreversible design risk,
and `17`–`19` set the precedent that a module this size gets one page here,
expanded only if a later increment turns out to need the deeper treatment.

---

## 1. Two decisions worth arguing about

**Book Master and Book Copy are separate tables, from day one.** A title
("Wings of Fire", 3rd edition, Penguin) is catalogued once; a school then holds
several physical copies of it, each with its own accession number, barcode,
condition and shelf location, and each independently issuable. Conflating them
— one row per physical book, title fields repeated on every copy — is the
mistake the brief explicitly calls out (§6), and it is expensive to unwind once
circulation exists, because every issue/return record would need to migrate to
a copy that has to be invented retroactively. `library_books` (L2) and
`library_book_copies` (L2) are separate from the start, matching the pattern
`fixed_assets` uses for "one row is one physical unit" elsewhere in this
codebase.

**A location hierarchy is new territory for this codebase, and is real, not
free text.** Inventory's own "locations" (`asset_locations`) is a flat master;
its `location` column on `inventory_stores` is a free-text field with a
placeholder suggesting a school type `"Block A, Floor 1, Room No. 101"` into
one box. The brief's Library → Building → Floor → Room → Rack → Shelf → Bin
(§4.3) is a genuine tree, and a stock-verification report that says "3 books
are in the wrong location" needs a real parent/child structure to walk, not a
string to parse. `library_locations` (§3) is self-referencing, the first table
of its kind in this codebase.

**A school may run more than one library, decided in `0206`.** L1 shipped
`library_settings` as one row per school, reading brief §4.1 literally. A
school that runs a separate junior-section library and senior-section library
(or multiple campuses) needed more than one, so it became `libraries` — a
proper archivable list, like every other master in this module — days after
first shipping, before any circulation data existed to migrate around. Two
follow-on decisions, made deliberately rather than defaulted into:
- **Membership Types, Fine Settings and Issue Rules stay school-wide.** One
  policy applies across every library a school runs. The alternative — each
  library setting its own book limits and fine rates — was rejected because it
  turns three simple screens into "pick a library first" for schools that want
  the same rule everywhere, which is most of them.
- **Locations became per-library.** The Building/Floor/Rack tree is rooted
  under one specific physical library, not the school as a whole, so
  `location_type = 'library'` (a location standing in for the library itself)
  was retired in favour of a real `library_id` column every location belongs
  to, and the code-uniqueness index moved from `(school_id, code)` to
  `(school_id, library_id, code)` — two libraries may each have their own
  "Rack 1".

## 2. Everything else follows an existing pattern

Nothing else here is new engineering — it is applying patterns already proven
in `fees`, `inventory`, `health` and Front Office:

| Concern | Pattern reused | From |
|---|---|---|
| Master-data CRUD | `createCrudActions` + `RecordManager` — one dialog-based list screen per master | `bank_accounts` / fees |
| Tenant scoping & RLS | `school_id` + `apply_tenant_rls('<table>', 'library')`; no `iam.scope_map` row for a school-wide master with nothing to narrow | `health_medicines` (0164) |
| Non-deletable masters | `archived_at`/`archived_by` once a row is referenced elsewhere, never a hard delete | fee masters (0126) |
| Document numbering | The shared `next_series_no()` engine (`src/features/numbering`), extended with new `doc_type`s when circulation lands | staff letters, refunds |
| Barcode | `jsbarcode` (already a dependency) — CODE128, canvas render, print sheet via `window.print()` | `inventory` barcode workbench |
| Unified Member (Student/Staff/Teacher) | Discriminated reference (`member_type`, `member_id`), not an FK — a teacher is a `staff` row, there is no separate `teachers` table | Front Office `person_type`/`person_id` |
| Fine engine | Computed at return time from settings, not a stored mutable balance; charged/paid/waived events are immutable ledger rows | the fee fine engine's philosophy |
| Stock verification | Session header + per-scan line + discrepancy rollup, with the actual adjustment gated behind an explicit approval — **not** `asset_verifications`' pattern of auto-adjusting the master on every scan with no approval step, which this module deliberately does not copy | `inventory_transfers`' real state machine, avoiding `asset_verifications`' flaw |
| Reports | Bespoke server component + `server-only` data loader (row cap + `truncated` flag) + GET-form filters + client-side CSV export | fees `reports-data.ts` |
| Notifications | `sendSms`/`sendEmail`/`sendWhatsapp` + `notifyUsers()`, guardians resolved via `guardian_students`/`guardians` | health `notify-incident.ts` |

Subjects are **not** duplicated: `public.subjects` (0015) is already the
school's canonical subject list, gated on the `subjects` page. A book's
subject mapping (L2) reads it directly; Settings → Library links back to
`/settings/subjects` rather than shipping a second list.

## 3. Shape — what `0205` + `0206` (increment L1) built

Ten tables, all gated on a `library` page key via `apply_tenant_rls`. Two are
one row per school; `libraries` and the rest are lists.

| Table | Notes |
|---|---|
| `libraries` | A physical library the school runs — a school may have more than one (0206; was `library_settings`, one row per school, until then). Name, code, librarian (`staff.id`), working days as an int array (ISO weekday numbers), opening/closing time, `archived_at`/`archived_by` like every other list master here. |
| `library_membership_types` | School-wide (0206 §1). Per member category (Student/Teacher/Staff/…): book limit, loan period, renewal count, and which of reservation/fine/overdue-restriction apply. |
| `library_categories` | Category + code + a free-text subcategory (Physics, Chemistry, …), matching the brief's own flat model rather than a second hierarchy. |
| `library_book_types` | Textbook, Reference, Story, Magazine, … — an open list, not a fixed enum, so a school can add its own. |
| `library_authors` | No name-uniqueness constraint — real authors can share a name. |
| `library_publishers` | Contact and address fields; no name-uniqueness either, for the same reason. |
| `library_languages` | A short, closed-feeling list — unique per school. |
| `library_locations` | Per-library (0206 §1): a required `library_id`, self-referencing `parent_id`, `location_type` one of building/floor/room/rack/shelf/bin (`'library'` retired — the library itself is now `libraries`, not a node in its own tree), a unique `code` per `(school, library)` — two libraries may each have their own "Rack 1". A trigger blocks a location from being its own direct parent; a full cycle-safety check is not built, given the tree is shallow (six levels) and edited by hand. |
| `library_fine_settings` | School-wide (0206 §1), one row per school. Fine type, grace period, per-day rate, a maximum cap, and separate charge rules for lost vs. damaged books. Waiver/adjustment permission is **not** a stored role list — it is the existing `approve` grant on the `library` page, the same mechanism fee waivers already use. |
| `library_issue_rules` | School-wide (0206 §1), one row per school — the defaults a membership type falls back to. |

None of these are pointed at by anything yet, so the delete-refusal trigger
(`refuse_library_delete()`, mirroring `refuse_fee_delete()`) arrives with L2/L4,
once a book or a circulation record can actually reference one.

## 3b. Shape — what `0207` (increment L2) built

Book Master and Book Copy are separate from day one (§1). Four new tables plus
one view, gated the same way as L1:

| Table | Notes |
|---|---|
| `library_books` | The title. Trims the brief's sixteen field groups (§5) to what a librarian fills in and a later screen reads: bibliographic identity, classification, one academic-mapping field (`class_id`), primary language, a handful of physical facts, and the three §5.15 circulation overrides (`can_issue`/`can_renew`/`can_reserve`/`reference_only`). `book_code` is stamped by a `before insert` trigger calling `next_series_no(school_id, 'library_book_code')` — the shared engine, not a parallel counter. Archived, not deleted, like every other master here. |
| `library_book_authors` | Many-to-many onto `library_authors`, with a `role` (Main Author/Co-Author/Editor/Translator/Illustrator/Contributor) and a `sort_order`. Written by `createLibraryBook`/`updateLibraryBook` as a delete-then-reinsert of the whole set — the same shape `saveFeeType` uses for its class map. |
| `library_book_subjects` | Many-to-many onto the school's existing `subjects` table (0015) — not a new list, matching L1's decision not to duplicate it. |
| `library_book_copies` | One row per physical copy. `accession_number` and `barcode` are stamped the same way `book_code` is, from `library_accession` (resets yearly, `LIB-{session}-000001`) and `library_barcode`. `copy_number` is assigned by a trigger reading `max(copy_number) + 1` for the book — no gaps, no client-side race. Retiring a copy is `status = 'withdrawn'`, not a delete or an `archived_at` column — the brief's own status enum already says so. |
| `vw_library_book_catalogue` | One row per book, authors pre-aggregated (`string_agg`) and copy counts pre-computed (`total_copies`, `available_copies`). Both Book Search & Filters and Book 360° read it, so the two screens cannot disagree about a book's counts. |

**Deliberately not built, and why:** acquisition/purchase fields (brief §5.10)
wait for L8's PO/receiving workflow, so a book isn't asked "how was this
bought" before that exists to answer it. The cover & attachment set (§5.13)
needs a real file-storage decision this module doesn't own; `cover_image_url`
is a plain URL field for now; a school pastes a link rather than uploading a
file. Digital library fields (§5.14) wait for L12. QR codes and RFID have
columns (`qr_code` on copies) but no generation UI — that lands with L7's
barcode workbench, alongside jsbarcode-based barcode label printing.

**Numbering is not yet on the Settings → Numbering screen.** `library_book_code`,
`library_accession` and `library_barcode` were added to the database's
`number_series` check constraint and `number_series_defaults()`, so every
book and copy gets a real, working number today — but they are not yet added
to `SERIES_CATALOGUE` (`src/features/numbering/catalogue.ts`), so a school
cannot yet re-prefix them from that screen. The built-in shapes
(`BOOK-000001`, `LIB-2025-26-000001`, `BC-000001`) are exactly how
`enquiry`/`employee` worked before anyone customised them — a follow-up, not
a blocker.

## 3c. Shape — what `0208` (increment L3) built

| Table | Notes |
|---|---|
| `library_members` | A discriminated reference (`member_type` — student/staff, `member_id`), not a foreign key into two tables and not a copy of the person's data — the same shape Front Office's `person_type`/`person_id` uses (0154), for the same reason: "a target whose row is gone simply stops matching." A teacher is a `staff` row; there is no separate teachers table. Membership is school-wide (`unique(school_id, member_type, member_id)`), not per-library, matching 0206's decision that membership rules are shared across every library. `status` is active/inactive/blocked per the brief (§8); there is no `archived_at` — the status column already says what happened. |
| `vw_library_members` | One row per member, `display_name`/`identifier`/class-or-department resolved via `left join students` / `left join staff` on whichever side `member_type` names. `person_missing` flags a membership whose underlying person row is gone, so the UI can say so instead of showing blank fields silently. |

The Add Member screen only offers students/staff who do not already hold a
membership — enforced by the unique constraint, checked up front so the
common case doesn't round-trip a duplicate error. Member 360° shows real
personal and membership data; the circulation summary cards (current books,
overdue, pending fine) are placeholders reading zero, with a note that they
arrive with L4 (Issue/Return) and L5 (Fines) — there is no loan or fine table
yet for them to read from.

## 3d. Shape — what `0209` (increment L4) built

The one part of this module where a raw insert is the wrong tool. Issue,
Return, Renewal and Reservation are each several rule checks and two or three
row changes that must commit together — so each is a `security definer` RPC,
row-locked with `for update`, matching `inventory_transition_item_transfer`'s
state-machine pattern and deliberately not `asset_verifications`' anti-pattern
(raw inserts trusting client-computed state — see §2's table).

| Table / RPC | Notes |
|---|---|
| `library_loans` | `status` is only `issued`/`returned`/`lost` — **overdue is computed**, not stored (`status = 'issued' and due_date < current_date`), read at query time via `vw_library_loans`. A stored `'overdue'` status would need a nightly job to keep true; a computed one cannot drift. A partial unique index (`copy_id where status = 'issued'`) is the real double-issue guard, matching `transport_assignments`' "one live row" pattern — the RPC's own check is the friendly error message, the index is what makes it true under concurrency. |
| `library_reservations` | A reservation is for the **book**, not a copy (brief §13) — `held_copy_id` is only set once a returned copy is actually held for that specific reservation, which is what lets Issue tell a walk-in apart from the person a copy is being held for. |
| `library_transactions` | Append-only, one row per action (brief §14) — issue, return, renewal, reservation today; fine/fine_payment (L5), lost/damaged (L9), transfer/stock_adjustment (L9/L10) are already in the type check for when those increments write to it. |
| `library_issue_book` | Checks, in order: member blocked/inactive, `book.can_issue`, reference-only vs `issue_rules.reference_only_restriction`, copy availability (including "held for someone else"), max books (from the member's `library_membership_types` row directly — no fallback needed, every membership type already carries concrete values), and overdue restriction. Collects a matching reservation if the copy was being held for this exact member. |
| `library_return_book` | Sets the copy's condition and decides its next status: `damaged` if reported so, `reserved` (held for the next queued reservation, with a 2-day expiry) if one exists, else `available`. Reports overdue days back to the caller for display — **does not** create a fine. Fine calculation is explicitly out of scope here; L5 owns it. |
| `library_renew_loan` | Refuses if renewal isn't allowed for the membership type, the renewal-count cap is hit, or **another member has an active/available reservation on the book** (brief's own rule, §12). |
| `library_create_reservation` | Refuses a second live reservation by the same member on the same book, and refuses reserving a book the member already holds a copy of. Queue position is `max(queue_number) + 1` among active reservations for that book. |

**What "pending fine restriction" still can't check:** `library_issue_rules.pending_fine_restriction` exists (L1) but there is no fine ledger yet for it to query — L5 wires this check in, it isn't silently skipped forever.

**Screens:** `/library/circulation/issue` and `/library/circulation/return` are
scan-first — a text input doubles as a barcode-scanner target (Enter submits,
same convention noted as a gap in inventory's own barcode research). `/library/circulation`
lists every loan with an inline Renew button. `/library/reservations` lists
the queue with cancel. Book 360° gained a reservation queue and a "reserve for
a member" widget; Member 360°'s circulation cards are now real numbers instead
of L3's placeholder zeros — except pending fine, which stays a placeholder
until L5.

## 3e. Shape — what `0210` (increment L5) built

Two decisions, made with the user before writing the migration, drive
everything here: a fine can only be paid or waived once its loan is
**returned** (an open loan only ever shows an *estimate*), and the amount is
**always live-computed**, never a stored mutable balance — the fee module's
own fine philosophy (§2's table), reused literally rather than by analogy.

| Table / function | Notes |
|---|---|
| `library_fine_for_loan(due_date, as_of, fine_type, grace_period_days, fine_per_day, maximum_fine)` | One SQL function, the sole place the formula lives — mirrors `daysLate`/`lateFeeFor` in fees' `money.ts`. Used by `vw_library_loans` and by `library_issue_book`'s restriction check, so there is exactly one implementation to get right. `fine_type in ('percentage', 'replacement_cost')` returns 0 — no price basis exists for an overdue calc from this table; replacement cost is L9's lost/damaged territory, priced off `library_book_copies.purchase_price`. |
| `vw_library_loans` (extended) | Four more columns: `fine_amount` (final once returned, an **estimate** while still issued), `fine_paid`, `fine_waived`, `fine_outstanding`. `fine_outstanding` is deliberately `0` while `status = 'issued'` — that is what encodes "collectible only after return" for every screen that reads the view, in one place. |
| `library_fine_waivers` | Structurally identical to `fee_waivers` (0129): pending → approved/rejected/withdrawn, a mandatory reason, a decision stamped server-side (reuses `stamp_waiver_decision()` as-is — it was already generic), never deleted. One pending request per loan; approved ones may stack. |
| `refuse_library_delete()` | Mirrors `refuse_fee_delete()` (0126). The delete-refusal trigger §5 said would arrive "once a book or a circulation record can actually reference one" didn't land with L2/L4 as expected — L5 is where the first real money record (a waiver, a `fine_payment` transaction) shows up, so it lands here, applied to `library_fine_waivers` and `library_transactions`. |
| `library_collect_fine` | The one RPC that moves fine money — row-locks the loan, recomputes the outstanding figure under the lock (so a race with a concurrent payment or waiver can't double-spend), refuses to overpay, writes a `fine_payment` transaction. `fine_payment` was already in `0209`'s `transaction_type` check constraint, unused until now. |
| `library_issue_book` (patched) | `library_issue_rules.pending_fine_restriction` — present since L1, unwired since — is now checked: a member with any `fine_outstanding` across their loans is refused a new issue. Full redefinition of the L4 RPC, one new block. |

**Screens:** `/library/overdue` (Overdue Management) lists currently open
overdue loans, read-only — the estimated fine shown there is explicitly not
collectible, matching the view's own `fine_outstanding = 0` for an open loan.
`/library/fines` (Fine Collection) has two tabs: Collect (scan-resolve a
member, pay or request a waiver against their returned-and-unpaid loans) and
Waivers (a pending queue, decidable only under the `approve` grant on
`library` — checked explicitly in the action, the same idiom `decideWaiver`
uses for fees, rather than through `requirePage`'s `mode` param). Member
360°'s "Pending fine" card, a placeholder since L3, now sums
`fine_outstanding` across the member's loans.

## 3f. Shape — what `0211` (increment L6) built

The brief's own "Phase 1 Reports" list isn't transcribed anywhere in this
codebase's docs — unlike every other named screen in this document, which
cites a brief `§`, this one cites none. The seven reports below are a
reasonable set confirmed with the user rather than a literal transcription.

| Piece | Notes |
|---|---|
| `vw_library_transactions` | Denormalises `library_transactions` the same way `vw_library_loans`/`vw_library_reservations` already do — book/copy/member names plus `performed_by_name` (joined from `profiles`), so every report and the Transactions screen read book/member names from exactly one place. |
| `library_dashboard()` | One `jsonb` aggregate, `SECURITY INVOKER` like every other module dashboard (`0092`) — RLS narrows it exactly as it narrows the module's own list screens, no bypass needed. Totals, today's issue/return counts, currently-overdue, fines collected this month, fines outstanding, a gap-free 14-day circulation trend, top 8 books by issue count (last 30 days), and a membership-type breakdown. |
| `/library/dashboard` | New landing page — `DashField`/`DashHero`/`MetricTile`/`GlassPanel`/`BarList`/`ShareBar`/`TrendArea`, the same kit `inventory`/`fees`/`exams` use. `/library` now redirects here instead of to `/library/books`. |
| `/library/transactions` | The ledger screen `library_transactions` has had no reader since L4. Server fetch (GET-form date range, defaulting to the last 30 days) → client `DataTable`, matching the in-module convention `/library/circulation` already uses, not fees' bespoke Day Book table. |
| `/library/reports` + `/library/reports/[slug]` | Seven reports (`circulation-summary`, `overdue-books`, `fine-collection`, `outstanding-fines`, `popular-books`, `member-activity`, `membership-summary`) behind one dynamic route, mirroring `admission`'s `definitions.ts` + `[slug]` pattern — a typed catalogue, GET-form filters (a report is a link), a `fetchAll` pager that refuses to silently truncate past PostgREST's 1000-row cap. Four of the seven are point-in-time snapshots (no date filter); three are period-based, defaulting to the last 30 days. |

## 3g. Shape — what `0212` (increment L7) built

There was nothing to *generate*. `library_book_copies.barcode`/
`.accession_number` have been auto-stamped at insert time since L2 —
unlike `inventory`'s own barcode workbench (this module's own cited
pattern, §2), where an item's barcode starts null and is only ever
populated on demand. `qr_code` (same table, same migration) was the one
column that existed but was genuinely untouched. QR itself was 100%
greenfield in this codebase — no `qrcode` package, no rendering precedent
anywhere (Front Office's `gate_passes.qr_token` stores a value but nothing
renders it). Asked directly, the user confirmed the QR payload: the same
scan value as the barcode, not a URL — a QR label is a drop-in alternate for
the CODE128 one at Issue/Return's scan box, not a link to a page that sits
behind a staff-login wall today.

That decision collapsed "generate" into a one-line trigger patch: `assign_
library_book_copy_defaults()` now stamps `qr_code := barcode` alongside the
barcode it already assigns, and a backfill statement caught every
pre-existing copy in the same migration. No RPC, no manual generate step, no
per-copy confirm dialog — L7's entire real surface is a **print/label
workbench**, reusing `inventory`'s `jsbarcode` canvas-render and print-sheet
technique directly (`BarcodePreview` itself is imported straight from
`src/features/inventory/`, not duplicated — it's fully generic) plus a new
`qr-preview.tsx` doing the equivalent with the `qrcode` package.

| Piece | Notes |
|---|---|
| `/library/barcodes` | Select copies (row-selection `DataTable`, filterable by library), configure a label (size, copies-per-label, which fields show), print. No generate/quick-custom/status-filter dimension exists — every row already has both codes, which is what makes this workbench a fraction of inventory's size. |
| Copies Manager | `books/[id]/copies-manager.tsx` gained a per-row "Label" button — the brief's "reprint" path: a librarian who notices a torn label reprints it right from the copy's own row, pre-loaded, no trip to the global workbench required. |

## 3h. Shape — what `0213` (increment L8) built

Not built on inventory's own procurement stack. Every inventory purchasing
table hardcodes `item_id references inventory_items(id)` — there was no
generic "purchasable thing" to extend — and inventory's own GRN-receiving
step is largely unwired (`inventory_process_grn` exists in SQL but nothing
in the UI calls it; its Purchase Request table has never connected to its
Purchase Order table at all). L8 is its own linear, fully-wired
`library_purchase_requests → library_purchase_orders → library_purchase_grns`
pipeline, keyed to `library_books`. Two decisions confirmed with the user
first: a PO/PR line can only reference an already-catalogued book (no
free-text new-title line — catalogue it first, then order it), and creating
a PO does not require an approved request first (an optional link for
traceability, matching how inventory's own PO creation actually behaves).

| Piece | Notes |
|---|---|
| `inventory_suppliers` | Reused directly as the vendor master — a book publisher/distributor is just another supplier row. Given one small, additive permissive SELECT policy so `library`-only staff can read supplier names for a picker even without any `inventory` grant; creation/editing of a supplier stays inventory-only. |
| Receiving | Structurally *simpler* than inventory's, not harder: inserts N new `library_book_copies` rows (one per accepted unit, running through `assign_library_book_copy_defaults()`, L2/L7) instead of incrementing a stock counter — there is no separate ledger to keep in sync. One atomic RPC (`library_receive_grn`) creates the GRN and processes it together, unlike inventory's draft-then-a-separate-never-wired-process-step shape. |
| PO status | `ordered / partially_received / completed / cancelled` — deliberately not inventory's `draft/pending_approval/approved/in_progress` shape, which nothing in that module's own UI actually drives. A line that arrives short (a rejected/damaged unit, never replaced) leaves the PO honestly `partially_received` forever rather than being papered over as `completed`. |
| `library_transactions` | Gained an `'acquisition'` transaction type — one row logged per accepted GRN line, so the Transactions ledger (L6) already shows acquisition activity with no further work. |

**Screens:** `/library/purchase-requests` (+ `/new`) and
`/library/purchase-orders` (+ `/new`, `/[id]` detail with receiving history,
`/[id]/receive`) — inline Approve/Refuse on the request list, gated by the
`approve` grant on `library`, the same idiom `decideLibraryFineWaiver` (L5)
uses.

## 3i. Shape — what `0214` (increment L9) built

Every table and check-constraint value this migration writes into was already
reserved for it: `library_transactions.transaction_type` has allowed `'lost'`,
`'damaged'`, `'transfer'` and `'stock_adjustment'` since `0209`, and
`library_loans.status` has allowed `'lost'` since `0209`, both unused until
now. No new tables — everything hangs off `library_book_copies`/
`library_loans`/`library_transactions`, already RLS-protected.

Three decisions:

- **A lost/damaged charge is collected through the same ledger as an overdue
  fine, not a separate one.** `vw_library_loans.fine_outstanding` now adds up
  any `'lost'`/`'damaged'` transaction amount on the loan, additive with the
  live overdue formula on a returned loan, or standing alone on a lost one (a
  lost loan is never `'returned'`, so there is no overdue-calc basis for it —
  the replacement charge is the whole story). `library_collect_fine` (L5) is
  redefined to accept a `'lost'` loan alongside a `'returned'` one, and to
  read the outstanding figure from the view itself rather than re-deriving
  the overdue formula inline — one fewer place that has to agree with the
  view on what "outstanding" means. `requestLibraryFineWaiver` gets the same
  widened status check, client-side. Nothing else in the fines/waiver flow
  changes: `/library/fines`, `collectLibraryFine`, `decideLibraryFineWaiver`
  all work on a lost/damaged charge exactly as they already worked on an
  overdue one.
- **Report Lost only ever closes an open loan** (matches `0209`'s own
  comment: "reserved for L9's Report Lost workflow, which resolves the open
  loan instead of leaving it 'issued' forever"). **Report Damaged** is scoped
  to a copy that is *not* currently issued: it auto-attributes the charge to
  the most recent *returned* loan on that copy if one exists — the
  retroactive charge L5 explicitly deferred (`library_return_book` records
  `condition = 'damaged'` on return but never charges anything) — or records
  the damage with no charge at all if there is no loan to pin it on (a shelf
  copy, nobody's fault). Both charges default to `library_fine_settings`'
  `lost_book_fine_type`/`damaged_book_fine_type` (replacement cost off
  `library_book_copies.purchase_price`, or a fixed amount), with an optional
  per-report override — a school's list price from years ago is not always
  today's replacement cost.
- **Copy Transfer is one RPC, immediate effect, one `'transfer'` row per copy
  moved** — not a draft/approve/dispatch document like `inventory_transfers`.
  No transfer-document table was ever reserved here, and this module's only
  approval flow (fine waivers) is reserved for money, not stock moves. A
  currently-issued copy is refused; everything else, including a copy
  crossing from one library to another, is a single call.

| Piece | Notes |
|---|---|
| `library_book_copies.replaced_by_copy_id` | The only schema addition — a self-reference set when a lost/damaged copy is replaced rather than written off. |
| `library_report_lost` / `library_report_damaged` | RPCs, row-locked like every other circulation write (`0209`/`0210`) — the charge, the status flip, and the loan close (for Lost) have to land together. |
| `library_resolve_lost_damaged_copy` | Write-off retires the copy (`status = 'withdrawn'`, the same terminal status a plain retirement already uses, L2). Replace does the same *and* inserts a fresh copy row through `assign_library_book_copy_defaults()` (L2/L7) — a new accession number, barcode and QR, no different from any other copy insert. |
| `library_transfer_copies` | Per-copy destination resolution, not one upfront target — a batch can legitimately span copies that started in different libraries, all landing at the same destination. |
| `vw_library_book_catalogue.total_copies` | Now excludes `'withdrawn'` copies. Write-off/replace is what finally makes `'withdrawn'` mean "no longer part of the collection" rather than just an at-rest status that still inflated the count forever. |

**Screens:** `/library/lost-damaged` — scan a copy, report it lost (only if
issued) or damaged (only if not), then a queue of copies still awaiting
resolution with Write off / Replace actions. `/library/transfers` — the
barcode workbench's row-selection `DataTable` pattern (L7) reused directly
for bulk copy selection, plus a destination library/location picker.

## 3j. Shape — what `0215` (increment L10) built

The pattern table (§2) named this from day one: "Session header + per-scan
line + discrepancy rollup, with the actual adjustment gated behind an
explicit approval — **not** `asset_verifications`' pattern of auto-adjusting
the master on every scan with no approval step, which this module
deliberately does not copy." `asset_verifications` (`0079`, inventory's own
physical-check table, re-read before writing this migration) is exactly that
anti-pattern: one RPC per scan writes straight to `fixed_assets` immediately,
no batching, no review step. This increment mirrors `inventory_transfers`
(`0078`) instead: nothing is written to a copy until the terminal,
explicitly-approved action.

A session is **Started** (scoped to one library, and optionally one location
— everything under it counts too, walked recursively over the existing
location tree), **scanned** against freely (cheap, no side effects beyond the
log), then **Completed** — which locks the session, computes every
discrepancy exactly once, and freezes it as rows in
`library_stock_verification_discrepancies`. That freeze matters: an approver
reviewing the session later sees exactly what was true at Complete time, not
a live recomputation that could have drifted. Only **Approve** applies
anything, one pass over the frozen rows, under the session's own lock.

| Table / RPC | Notes |
|---|---|
| `library_stock_verification_sessions` | Header. `open → pending_approval → approved/rejected`, or `open → cancelled`. |
| `library_stock_verification_scans` | Append-only, one row per scan — including a code that matched nothing, so a mis-scanned label is visible rather than silently dropped. |
| `library_stock_verification_discrepancies` | Frozen at Complete. Seven types; only `missing`, `unexpected_location` and `recovered` ever change a copy at Approve. The rest (`wrong_library`, `unexpected_issued`, `unexpected_lost_damaged`, `unrecognized_code`) are real anomalies surfaced for a librarian to look into, not automated — an issued copy turning up on a shelf scan, say, is worth investigating, not silently returning. |
| `library_book_copies.status = 'missing'` | New, softer than `'lost'`. No member is charged — a stock-take miss on its own isn't evidence of who took it — and it isn't final: scanning it again in a later session flips it back to `'available'` (`recovered`) at that session's own approval. |
| `library_resolve_lost_damaged_copy` (widened) | A copy stuck at `'missing'` writes off or replaces through L9's *existing* screen (`/library/lost-damaged`) — no new UI needed for the dead-end case. |

No new transaction types: `'transfer'` and `'stock_adjustment'` were already
reserved for this exact increment (`0209`'s own comment: "transfer/
stock_adjustment (L9/L10)").

**Screens:** `/library/stock-verification` lists sessions;
`/library/stock-verification/new` starts one; `/library/stock-verification/[id]`
is the whole lifecycle in one page — a scan panel while `open`, a
findings review with Approve/Reject (gated by the `approve` grant, same idiom
`decideLibraryFineWaiver` uses) while `pending_approval`, and a read-only
record once decided.

## 3k. Shape — what `0216` (increment L11) built

The pattern table (§2) already named the template: `sendSms`/`sendEmail`/
`sendWhatsapp` + `notifyUsers()`, guardians resolved via
`guardian_students`/`guardians`, from health's `notify-incident.ts`. Half of
that held; half didn't survive contact with how this increment actually has
to run.

**What holds:** the channel senders (`src/lib/messaging/send.ts`) are
single-recipient, fire-and-forget, never throw, and log every attempt —
exactly as `notify-incident.ts` and fees' `deliverDuesReminder` already use
them. `Promise.all([sendSms, sendWhatsapp, sendEmail])`, a category is only
recorded once at least one channel reports `'sent'`, same idiom both times.

**What didn't:** `notifyUsers`/`notify_users` (the in-app bell) reads
`current_school_id()` off the *caller's own session* — every existing use of
it (`notify-incident.ts`, chat, everywhere else) runs inside a request a real
user made. A due-date reminder has no such moment: nobody is sitting at a
screen when a loan crosses its due date, so this has to be a **scheduled
sweep**, not a request-triggered side effect — and a sweep, run by an
external scheduler with a shared secret, has no session, only the service
role. Calling `notify_users` from there would silently no-op. Checked: neither
of the two *existing* scheduled dispatch routes (`/api/attendance/
report-dispatch`, `/api/communication/dispatch`) touches it either, for the
same reason — this isn't a new problem, just the first time the library
module has run into it. **This increment is SMS + WhatsApp + email only.**

| Piece | Notes |
|---|---|
| `library_notification_log` | One row per notification actually *sent*. Two partial unique indexes (`category, loan_id` / `category, reservation_id`) are the real duplicate-send guard — a sweep can run every few minutes forever and never re-notify the same loan for the same reason twice. |
| `/api/library/notifications-dispatch` | Same skeleton as the two existing dispatch routes: HMAC-signed (`X-Dispatch-Timestamp`/`X-Dispatch-Signature`, `LIBRARY_NOTIFICATIONS_DISPATCH_SECRET`), `createAdminClient()` scoping every query by hand, `MAX_PER_SWEEP` cap per category, registered in `PUBLIC_PREFIXES` (`src/lib/supabase/middleware.ts`) — the same class of bug `18-communication-module.md` documents (an unregistered route reports success while the auth middleware silently 302s every real call) is exactly what that registration avoids. |
| Four sweeps, one route | **Due reminder**: `status='issued'` and `due_date` is tomorrow. **Overdue**: `status='issued'` and `due_date` is past — matches `vw_library_loans`'s own computed-overdue expression. **Reservation ready**: `library_reservations.status='available'` (set by `library_return_book`, L4). **Fine due**: `fine_outstanding > 0` on a returned/lost loan — reads the same `vw_library_loans` column L9's lost/damaged charges already feed into, so a lost-book charge gets a reminder exactly like an overdue fine does, with no extra code. |

**Deliberately not built:** any settings screen to turn a category on/off,
adjust the one-day lead time, or view a notification history. No other
module-scheduled feature (health's auto-notify, fees' reminders) has that
either — this fires unconditionally once a condition is met, matching the
one convention that already exists rather than inventing a new one. `docs/
architecture/09-notification-engine.md`'s generalized per-user
`notification_preferences` table (category × channel, opt-out) is designed
but not built anywhere in the codebase; this increment doesn't build it
either, and doesn't need to, since it fires at the account on file (guardian
phone/email for a student member, the staff member's own for a staff one) —
the same contact-resolution priority `autoNotifyIncidentParent` already uses.

## 3l. Shape — what `0217` + `0218` (increment L12) built

The one increment left, and the first library screen a student or a parent
opens directly. Three parts, delivered together: the portal view (§23), the
Digital Library (§27), and the advanced reports (§21's remainder).

**The portal reads through a function, not a widened policy.** `/parent/fees`
reads `fee_challans` directly because `0133 §5` OR'd a guardian arm into that
table's SELECT policy. The library tables can't be widened the same way in one
line: `apply_tenant_rls` took its *legacy* shape for every `library_*` table
(`0205`'s own note — "no `iam.scope_map` row is needed"), and the legacy shape
hardcodes `can_access('library', false)` with **no `self_select_expr` arm at
all** — the widening slot `0133` used simply isn't generated for these tables.
Plus the module's `vw_library_*` views are not `security_invoker` (unlike
`exams`' — `0112`), so a portal page pointed at `vw_library_loans` would read
every school's loans. So L12a adds `library_portal_summary(p_student_id)` — a
`security definer` function that proves the child belongs to the caller
(`iam.guardian_student_ids()`, the same union every other portal clause is
built on), checks the `parent_library` grant, and returns current loans,
history, reservations and pending fine as one jsonb blob. Shape borrowed from
`library_dashboard()` (§3f); discipline borrowed from the circulation RPCs
(§3d). One key, `parent_library`, added to `ensure_parent_role()`'s seed
(`0217`, extending `0133`) — it serves both `/parent/library` and `/my/library`
because the student portal already shares the parent page-key vocabulary.

| Piece | Notes |
|---|---|
| `library_portal_summary(uuid)` | `0217`. `security definer`, scoped to one child this login may see. Returns `{member, current[], history[], reservations[], pending_fine_total}`. A caller without the grant gets `{denied:true}`; an unknown/foreign child gets empty arrays, never an error. |
| `LibraryPortalScreen` | `src/features/library/portal/` — one server component both portal pages render, so `/parent/library` and `/my/library` cannot drift. Summary tiles + Card lists, styled like `/parent/fees`. |
| `library_digital_resources` | `0218`. An uploaded file **or** an external link (`check` enforces at least one), optionally pinned to a `class_ids[]` list and an `audience`. Legacy-shape RLS for staff CRUD **plus** one additive permissive SELECT policy: a `parent_library`-granted login sees a *published* resource whose class list includes one of its children (or that is school-wide) — the technique `0213` used for supplier names. |
| `library-digital` bucket | `0218`. Private, `{school_id}/{uuid}.{ext}`, path stored not URL, signed per view — `0150`'s playbook exactly. Object writes gated on `can_access('library', true)`; reads are school-scoped so a family's signed-URL mint passes (the *resource row* policy is what actually gates them). |
| `/library/digital` | Staff manager — `DataTable` + a dialog form with an upload-or-link toggle and per-class checkboxes. `uploadLibraryDigitalFile()` (new, `src/lib/supabase/storage.ts`) uploads client-side, then `createLibraryDigitalResource` stores the path. `libraryDigitalResourceLink()` mints a short-lived open link. |
| Advanced reports | `src/features/library/reports/{definitions,queries}.ts` only — no migration, purely additive to L6's catalogue. Sixteen new reports across two new groups (`Stock`, `Usage`) plus the existing four: issue/return/renewal/reservation registers, book master, books-by-category/publisher, copies-by-location, member directory, members-by-class, missing/lost + damaged copies, stock-verification log, least-issued books, most-active students, monthly usage. Same `fetchAll` pager, GET-form filters and CSV export as L6. |

**Deliberately not built:** the `vw_library_*` views stay non-`security_invoker`
— flipping them is a module-wide change with its own review, and the portal
doesn't need it now that reads go through the definer function. Author-wise and
some section-level report breakdowns from §21 are left for a follow-up — the
sixteen here are the high-value set confirmed with the user, not a literal
transcription (same note L6 made about its seven).

## 3m. Shape — what `0219` + `0220` + `0221` (gap close-out) built

A pass over the 38-page brief against the shipped module, closing the
field-depth, screen and export gaps L2–L12 deferred or trimmed. Additive
only — no behaviour of an existing screen changes, every new column is
nullable or defaulted.

| Migration | What it adds |
|---|---|
| `0219` | **Book Master depth (§5.2–§5.16).** ~45 columns onto `library_books` — the bibliographic (`doi`, `part_number`, `table_of_contents`), classification (`collection`, `dewey_decimal`, `lc_number`), edition (`reprint_*`, `copyright_year`, `original_publication_year`, `publication_place`), academic (`section_id`, `academic_year`), physical (dimensions, `paper_type`, four `*_included` flags), acquisition (`acquisition_type` … `donation_value`), digital (`digital_available`, `ebook_url`, …), circulation-override (`max_loan_days`, `special_fine_note`, `member_restrictions_note`) and §5.16 extra-remarks groups the brief lists and L2 trimmed. Plus `additional_language_ids uuid[]`, `attachments jsonb`, and `library_book_copies.rfid_tag_id` (§5.11 — the one copy field L2 skipped). `library_find_duplicate_books()` powers the §29 duplicate prompt. `vw_library_book_catalogue` gains the columns Book Search & Filters (§24) needs to filter and search on — ISBN/ISSN, subject names + ids, `acquisition_type`, `digital_available`, and a space-joined blob of every copy's accession/barcode/RFID so a scan code resolves to its title from the search box. |
| `0220` | **`library-covers` private bucket** for §5.13 cover images + documents, keyed `{school_id}/{uuid}.{ext}`, path stored not URL — 0150/0218's playbook. |
| `0221` | **Barcode Settings (§4.12)** and **Notification Settings (§22)** — one row per school each, `apply_tenant_rls` legacy shape, upserted by their screens like Fine Settings / Issue Rules. Also widens `library_notification_log` to carry a fifth category (`stock_verification`) and a `session_id` target. |

**Screens (no migration of their own):**
- **Add/Edit Book** grew from six field cards to fifteen, plus a cover/document upload panel (`BookAttachments`) and the §29 duplicate dialog (View existing / Add copy / Continue as new edition).
- **Book Search** — new Subject / Publisher / Acquisition-type filters, a free-text box that now also matches ISBN, accession number and barcode, and a "Digital" badge.
- **Book 360°** gained Issue-&-return history, Transaction-&-stock history and (for `audit_logs`-granted readers) an Audit-history section. **Book Copy 360°** is a new route (`/library/books/[id]/copies/[copyId]`) — per-copy issue / transfer / damage / verification history.
- **Overdue** got inline Renew and links to Return / Collect fine / Member. **Transactions** got member and performed-by filters.
- **Reports** — six added (`books-by-author`, `members-by-section`, `members-by-department`, `waived-fines`, `class-wise-usage`, `stock-adjustments`), bringing the catalogue to 29, plus a real **Excel export** (via the shared `exceljs` workbook builder — no new dependency) alongside the existing CSV and Print/PDF.
- **`/library/stock`** — the copies grid the brief's page 32 names, filterable by library / location / status / condition. **`/library/analytics`** — page 38: class-wise and category-wise reading over 90 days, and the monthly circulation shape, on the same dashboard kit.
- **Settings → Library** gained the Barcode Settings and Notifications screens.
- **Audit** — `recordAudit()` (the codebase's own trail, `0011`) is now called on book create/update/archive, member status change, fine-waiver decisions, lost/damaged reports, copy transfer, PR decisions and stock-verification decisions. Eleven `library.*` events registered in `src/lib/audit/registry.ts`.
- **Numbering** — `library_book_code` / `library_accession` / `library_barcode` / `library_transaction` are now in `SERIES_CATALOGUE` (a "Library" group), so a school can re-prefix them from Settings → Numbering. They were already real series in the DB since `0207`/`0209`.
- **Portal** — `/parent/library` and `/my/library` gained a read-only catalogue search & availability box (§23).

**Still deliberately not built:** the `vw_library_*` `security_invoker` sweep (§5), Smart Recommendations (§31 Phase 3), and a manual per-loan "send reminder" button on Overdue (the scheduled sweep covers it; a manual trigger would duplicate the whole contact-resolution path).

## 4. Delivery increments

| # | Increment | Screens (brief §) | Status |
|---|---|---|---|
| **L1** | Foundation + Masters | Libraries, Membership Type, Categories, Book Type, Authors, Publishers, Languages, Locations, Fine Settings, Issue Rules | **Built** — `0205`+`0206`, `/settings/library/*` |
| **L2** | Book Catalogue | Add/Edit Book, Book Copies, Book Search & Filters, Book 360° | **Built** — `0207`, `/library/books/*` |
| **L3** | Members | Members list (derived from students+staff), Member 360° | **Built** — `0208`, `/library/members/*` |
| **L4** | Circulation core | Issue, Return, Renewal, Reservation (barcode-driven) | **Built** — `0209`, `/library/circulation/*`, `/library/reservations` |
| **L5** | Fines & Overdue | Fine engine, Overdue Management, Fine Collection | **Built** — `0210`, `/library/overdue`, `/library/fines` |
| **L6** | Ledger, Dashboard, Basic Reports | Transactions, Library Dashboard, Phase-1 Reports | **Built** — `0211`, `/library/dashboard`, `/library/transactions`, `/library/reports/*` |
| **L7** | Barcode/QR Management | Generate/bulk print/reprint barcode+QR — needs a new `qrcode` dependency (none exists yet) | **Built** — `0212`, `/library/barcodes` |
| **L8** | Acquisition | Purchase Request → PO → Receiving → auto-adds copies | **Built** — `0213`, `/library/purchase-requests`, `/library/purchase-orders` |
| **L9** | Lost/Damaged + Copy Transfer | Report lost/damaged, replace/write-off, location transfer | **Built** — `0214`, `/library/lost-damaged`, `/library/transfers` |
| **L10** | Stock Verification | Session-based scan vs. system, discrepancies, approval, adjustment | **Built** — `0215`, `/library/stock-verification` |
| **L11** | Notifications | Due reminder, overdue, reservation-ready, fine events | **Built** — `0216`, `/api/library/notifications-dispatch` |
| **L12** | Student/Parent Portal + Digital Library + Advanced Reports | `/my/library`, `/parent/library`, digital resources, remaining reports | **Built** — `0217`+`0218`, `/parent/library`, `/my/library`, `/library/digital`, `/library/reports/*` |

**Sequencing rule.** L2 before everything else in Control/Advanced — every
later table (copies, circulation, stock) hangs off `library_books`/
`library_book_copies`. L4 before L5/L6, because fines and the transaction
ledger are computed from loans, not the other way round.

## 5. What is left

- **The `library` page key is legacy-engine only.** `apply_tenant_rls` and
  `PageKey`/`PERMISSION_MODULES` are enough for the app to enforce access
  correctly today (`shadowCan` always returns the legacy answer — see
  `src/lib/auth/shadow.ts`). It is not yet registered in `iam.resources`/
  `RESOURCE_FOR_PAGE`, so the newer IAM engine has nothing to compare against
  for this module and shadow-mode logs no disagreement either way. Add it if
  a later increment needs branch/department/class-level scoping the legacy
  engine can't express — L1's masters are school-wide and don't.
- **The `vw_library_*` views are not `security_invoker`.** They enforce tenant
  isolation only through the explicit `.eq('school_id', …)` every staff query
  already carries, not through RLS — a gap the exams module closed for its own
  views (`0112`). L12 works around it (its portal reads go through a
  `security definer` function, §3l) rather than fixing it; flipping the flag on
  every library view, with a verification block like `0112`'s, is a worthwhile
  follow-up but a module-wide change that deserves its own review.
- **All twelve increments are built** (§4). Everything from masters through the
  student/parent portal (§3a–§3l) is delivered and documented. Remaining
  polish: the numbering-screen registration L2 deferred (§3b), author-wise and
  section-level report breakdowns from brief §21, and the `security_invoker`
  view sweep above.
