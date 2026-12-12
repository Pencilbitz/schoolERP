# 05 — Screen Specifications: Reports, Settings, Import, Portal

Fifteen screens. Reports and Settings are specified as **families** — one 15-point spec plus a table
of the variants — because eleven settings screens with individually enumerated loading states is
ceremony, not design.

---

# S13 · Reports

### 1. Purpose
Answer a question with numbers that can be exported, printed and defended.

### 2. User journey
Trustee asks for the season's admissions by source. Head opens Reports → Source analysis → sets the
date range → exports to Excel → attaches it to the board pack. Or: a scheduled version arrives by
email every Monday.

### 3. Navigation
`/admission/reports` (catalogue) and `/admission/reports/[key]` (runner). Every report URL carries its
parameters, so a link reproduces the exact numbers. Rendered by the IAM M16 engine — a report here is
a definition, not a page.

### 4. Layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Reports › Source analysis                    [Schedule] [Export ▾] [Print] │
│ Session 2026-27 · 01 Jan – 02 Aug 2026 · All classes · Whole school          │
├──────────────────────────────────────────────────────────────────────────────┤
│ Parameters   Session ▾  From 📅  To 📅  Class ▾  Campus ▾      [Run]         │
├──────────────────────────────────────────────────────────────────────────────┤
│  [Chart]  [Table]                                     Generated 14:32 · 0.8s │
│                                                                              │
│  Source        Leads   Enq    App    Adm   Conv%   Days   Cost   ₹/Adm        │
│  Referral        180   142     96     61   33.9%     18      —       —        │
│  Walk-in         240   198    112     48   20.0%     22      —       —        │
│  Website         290   181     78     31   10.7%     31  ₹48,000  ₹1,548      │
│  Social          150    64     22      8    5.3%     39  ₹36,000  ₹4,500      │
│  ──────────────────────────────────────────────────────────────────────────  │
│  Total           860   585    308    148   17.2%     24  ₹84,000    ₹568      │
└──────────────────────────────────────────────────────────────────────────────┘
```

**The parameter line is repeated as text under the title**, and it is what prints. A number without
its filters is not evidence.

### 5. Components
`ReportCatalogue` · `ParameterBar` · `ChartTableToggle` · `DataTable` (report mode: totals row,
frozen header) · `ExportMenu` · `ScheduleDialog` · `SavedReportMenu` · chart components from §01.9.

### 6. User actions
Run, change parameters and re-run, toggle chart/table, sort any column, drill from any cell into the
underlying records, export (PDF/Excel/CSV), print, schedule (recipients, cadence, format), save as a
personal or shared preset, copy a link.

### 7. Validation
`From ≤ To`. Ranges beyond the retention window warn. A range wide enough to be slow prompts before
running rather than timing out. Scheduling requires at least one recipient and a delivery channel
that exists (blocked with an explanation while F5 is outstanding).

### 8. Success states
Generation time and timestamp shown. Export produces a toast with the file; large exports go to a
download centre and notify on completion rather than blocking. Scheduling confirms with the next run
time in the user's timezone.

### 9. Error states
Timeout → *"This range produced too much data. Try a shorter period or a single class."* with a
narrower range offered as a button. Permission-scoped emptiness is labelled as such (*"Showing your
leads only"*) rather than looking like no data. Export failure keeps the on-screen result and offers
retry.

### 10. Empty states
No data in range: *"No admissions between these dates."* + the nearest range that has data. New
tenant: the catalogue explains what each report will show once there is data.

### 11. Loading states
Parameters render instantly from the URL; results show a table skeleton with the correct column
count. Cached results appear immediately with `Generated 2 h ago` and a refresh control — for a
report a board reads weekly, instant-and-labelled beats slow-and-fresh.

### 12. Mobile
Parameters in a sheet. Results as cards, one per row, with the primary metric large. Charts collapse
to their table. Export shares via the native sheet.

### 13. Tablet
Full table with horizontal scroll; parameters stay a bar.

### 14. Accessibility
Every chart has a table equivalent that is the announced representation, reachable by keyboard.
Tables use `<caption>` carrying the full parameter line. Totals rows use `<tfoot>`. Sort state is
`aria-sort`. Numbers carry units in their accessible labels.

### 15. Future
A custom report builder (IAM M16 FE-2), cohort comparison against last season overlaid by default,
and anomaly annotations on trend lines.

### The catalogue — 17 reports

| Key | Report | Answers |
|---|---|---|
| `enquiry-register` | Enquiry register | The statutory list of everyone who enquired |
| `application-register` | Application register | Everyone who applied |
| `admission-register` | Admission register | Everyone admitted — the board-facing document |
| `funnel` | Admission funnel | Where are we losing people |
| `sources` | Source analysis | Where should we spend |
| `campaigns` | Campaign analysis | Did that campaign work |
| `conversion` | Conversion analysis | Are we improving, by stage and by owner |
| `counsellor` | Counsellor performance | Who converts, and how fast |
| `seats` | Seat and quota fill | Can we still sell; are we statutorily safe |
| `waiting-list` | Waiting list movement | Is the list moving |
| `documents` | Document compliance | What is missing, per class |
| `entrance-test` | Entrance test analysis | Score distribution, cut-off impact, subject difficulty |
| `interviews` | Interview analysis | Success rate, panel calibration |
| `revenue` | Fee collection | Collected, pending, at risk |
| `rejections` | Rejection analysis | Why we say no |
| `withdrawals` | Withdrawal analysis | Why they say no — **the most actionable report in the module** |
| `rte-return` | Statutory RTE return | The regulator's format, exportable |

Daily, weekly, monthly and yearly variants are **parameters**, not separate reports. Seventeen
reports × four periods = 68 catalogue entries nobody can find; seventeen with a period picker is a
catalogue people use.

---

# S14–S24 · Settings (11 screens)

### 1. Purpose
Make the module fit this school without a developer.

### 2. User journey
Admission head in December configures next season: capacity, quotas, documents, the pipeline, age
rules. Tests a rule against a real record. Publishes. No support ticket.

### 3. Navigation
`/admission/settings/*`, a two-level index: a left list of the eleven areas, content on the right.
Each area is its own route. Unsaved changes prompt on navigation.

### 4. Layout
Consistent across all eleven: a header with the area name and a `Save` (or `Publish`) action, a
description line explaining what this controls and what it affects, then the editor. Destructive or
wide-reaching changes carry an impact statement above the save button.

### 5–11. Common contract

| Point | Rule applied to all eleven |
|---|---|
| **Components** | `SettingsShell` · `SettingsNav` · `Form` · `ImpactNotice` · `PublishBar` · area-specific editor |
| **Actions** | Edit · Save · Discard · Reset to default · Duplicate (where the entity is a set) · **Preview/Test** where the setting has consequences |
| **Validation** | Validated on save, not on publish alone. Any change with in-flight consequences states them: *"14 applications are in Counselling. Move them, or keep the stage."* |
| **Success** | Toast plus, where the change affects live records, a count: *"Saved. 312 open applications now require a birth certificate."* |
| **Errors** | Field-level; a failed save never loses the form. Conflicting concurrent edits show a diff |
| **Empty** | Every area ships seeded defaults, so "empty" means the tenant deleted them; the empty state offers `Restore defaults` |
| **Loading** | Form skeleton matching the final field layout; config is small and cached, so this is brief |
| **Mobile** | Settings are desktop-first by design. Mobile renders read-only summaries with *"Open on a larger screen to edit"* — except Notifications and Numbering, which are simple enough to edit |
| **Tablet** | Full editing, single column, nav as a top dropdown |
| **A11y** | Every setting has a visible label and helper text; no setting is explained by a tooltip alone. Impact notices are live regions |

### The eleven areas

| # | Area | Editor | Distinctive requirement |
|---:|---|---|---|
| S14 | **Pipelines & stages** | Visual graph editor (`06-ui-layouts.md` §6.7) | **Publish is blocked until the graph validates**: every stage reachable and escapable, no stranded records, one start, ≥1 terminal. Live version and draft shown side by side with the live application count |
| S15 | **Rules** | Rule builder: subject → operator → value → scope → effect → message | A **tester** that runs the rule against a real application and reports *how many open applications this change would newly block*. Publishing a stricter age rule in February without that number is an accident waiting to happen |
| S16 | **Capacity & quotas** | Class grid with capacity, then quota rows per class | Σ quota ≤ capacity enforced live with a remaining counter; reducing capacity below current allocations warns and never evicts |
| S17 | **Document types** | List with per-type config | Class scope, quota scope, formats, size, expiry, original-required, **which form fields to auto-compare** (drives S6's comparison panel) |
| S18 | **Entrance exam** | Per-class subject list | Max/pass marks with `pass ≤ max` enforced; changing marks after a sitting is published is blocked with the sitting named |
| S19 | **Interview panels** | Panel list with members and criteria | Criteria carry weights that must sum to 100; minimum panelist count |
| S20 | **Approval matrix** | Decision × route table | Self-approval cannot be configured (separation of duties); routes resolve roles at request time, and the editor says so |
| S21 | **Numbering** | Prefix + padding + next value per sequence | **Live preview** of the next three numbers; lowering a next-value below the highest issued is blocked |
| S22 | **Templates** | Existing PDF designer | Merge-field picker scoped to admission entities; preview against a real record |
| S23 | **Notifications** | Event × channel matrix | The 16 mandatory events are shown **locked with an explanation**, not hidden — a school must be able to see what it cannot switch off |
| S24 | **Public form** | Field picker, branding, embed code | Live preview beside the editor; a copyable `<iframe>` and a direct URL; only fields marked portal-visible are offered |

### 15. Future (settings as a whole)
Configuration diffing and rollback, an export/import of a whole configuration set (so a group of
schools can share a template), a sandbox tenant for trying a season's configuration against last
season's data, and change approval for settings themselves.

---

# S25 · Import

### 1. Purpose
Get a list of leads or applications into the system without creating a mess.

### 2. User journey
An admission fair produces 380 rows in a spreadsheet. The head uploads it → maps columns → sees 12
duplicates and 6 invalid phone numbers → fixes them in place → imports 374 → gets a batch record they
can roll back.

### 3. Navigation
`/admission/leads/import`, four steps as URL states (`?step=upload|map|preview|result`).
`/admission/leads/import/[batchId]` for history and rollback.

### 4. Layout
```
┌──────────────────────────────────────────────────────────────────────────────┐
│ Import leads              ① Upload  ②	Map  ③ Preview  ④ Import              │
├──────────────────────────────────────────────────────────────────────────────┤
│ 380 rows · 374 ready · 12 duplicates · 6 errors                              │
│ [All 380] [Ready 374] [Duplicates 12] [Errors 6]                             │
├──────────────────────────────────────────────────────────────────────────────┤
│ ⚠ │ Row │ Student      │ Phone         │ Class   │ Issue                     │
│ ✕ │  14 │ Aarav Sharma │ 98765         │ Grade I │ Phone must be 10 digits ✎ │
│ ⧉ │  22 │ Diya Patel   │ +919876543210 │ LKG     │ Matches ENQ-0231 (2d ago) │
│   │     │              │               │         │ [Skip] [Import anyway]    │
│ ✓ │  23 │ Kabir Singh  │ +919812345678 │ Grade II│ —                         │
├──────────────────────────────────────────────────────────────────────────────┤
│ Duplicates:  (•) Skip   ( ) Import anyway   ( ) Update existing               │
│                                        [Back]  [Import 374 rows]             │
└──────────────────────────────────────────────────────────────────────────────┘
```

**Errors are editable in the grid.** The alternative — download, fix in Excel, re-upload — is how
imports get abandoned at row 14.

### 5. Components
`FileDrop` (xlsx/csv) · `ColumnMapper` · `ImportPreviewGrid` (editable) · `IssueFilter` ·
`DuplicatePolicySelector` · `ImportProgress` · `ImportResult` · `BatchHistory`.

### 6. User actions
Upload, download a template, auto-map columns (fuzzy-matched from headers) and correct the mapping,
save a mapping for reuse, filter to errors, edit cells inline, choose a duplicate policy, import,
watch progress, download the result, **roll back the whole batch**.

### 7. Validation
Per row, every rule the manual form applies: required fields, phone and email format, class exists
and is open, age band, duplicate score. Plus file-level: size, extension, row count ceiling, and a
header row that maps to at least the required fields.

### 8. Success states
*"374 leads imported. 12 skipped as duplicates. Batch IMP-0043."* with links to the imported set as a
filtered list and to the batch record. The batch remains rollback-able for a configurable window.

### 9. Error states
File unreadable → the parser error in plain language with the template offered. Import interrupted →
resumes from the last committed row; partial batches are visible and rollback-able. All rows invalid
→ *"No rows could be imported"* with the top three issue types summarised so the user fixes the
source once rather than 380 times.

### 10. Empty states
Zero-row file: *"That file has no data rows."* No import history: *"No imports yet."* + template
download.

### 11. Loading states
Parsing shows a determinate progress bar with the row count. Validation streams results into the grid
as it goes — rows appear and colour in rather than waiting for the whole file. Import shows
`n of 374` with an estimated finish and a cancel that stops cleanly at a row boundary.

### 12. Mobile
Upload and result only; mapping and preview require a larger screen and say so. A user can start an
import on a phone and finish it on a laptop — the batch persists.

### 13. Tablet
Full flow, grid horizontally scrollable.

### 14. Accessibility
The stepper is a real nav with `aria-current`. The grid is a table with row-level error text in a
cell, not colour alone. Progress uses `role="progressbar"` with live value. The result summary is
announced on completion.

### 15. Future
Google Sheets and direct CRM connectors, scheduled recurring imports, ML column mapping from prior
batches, and a dry-run mode that produces the result report without writing.

---

# S26–S27 · Applicant Portal

### 1. Purpose
Let a parent apply, upload, pay and track without phoning the school.

### 2. User journey
Parent gets an SMS with a link → signs in with a phone OTP → sees a progress tracker → uploads two
documents from the phone camera → sees the offer → pays → done. Zero phone calls.

### 3. Navigation
`/portal` (my applications) → `/portal/[id]` (tracker) with sub-routes for form, documents, payments
and offer. Its own route group, its own shell, its own middleware (ADR-A9). No tenant navigation is
reachable from it.

### 4. Layout
```
┌────────────────────────────────────────────────────┐
│  Greenwood High                          Rajesh ▾  │
├────────────────────────────────────────────────────┤
│  Aarav Sharma · Grade I · 2026-27                  │
│  Application APP-0142                              │
│                                                    │
│  ●━━━●━━━●━━━◐━━━○━━━○                             │
│  Applied Docs Test Verify Seat Fee                 │
│                                                    │
│  ┌──────────────────────────────────────────────┐  │
│  │ 2 documents need your attention              │  │
│  │                                              │  │
│  │ ✕ Birth certificate                          │  │
│  │   "The date of birth on this document does   │  │
│  │    not match your application (21 Mar vs     │  │
│  │    12 Mar). Please upload a clearer copy or  │  │
│  │    correct your application."                │  │
│  │                          [Upload again]      │  │
│  │ ○ Transfer certificate — not yet uploaded    │  │
│  │                          [Upload]            │  │
│  └──────────────────────────────────────────────┘  │
│                                                    │
│  WHAT HAPPENS NEXT                                 │
│  Once your documents are verified (usually within  │
│  3 working days) we will confirm your entrance     │
│  test slot by SMS.                                 │
│                                                    │
│  Questions? admissions@greenwood.edu · 020 1234    │
└────────────────────────────────────────────────────┘
```

**Mobile-first, literally.** This is the only screen in the module designed at 360 px first and
widened, because that is where it will be used.

**Rejection reasons are shown verbatim** — which is why S6 forces the verifier to write a sentence.

### 5. Components
`PortalShell` · `ProgressTracker` · `ActionCard` · `DocumentUploader` (camera-first on mobile) ·
`OfferCard` · `PaymentButton` · `NextStepsPanel` · `ContactCard` · `LanguageSwitch`.

### 6. User actions
Sign in with phone OTP, view progress, resume the wizard, upload and re-upload documents, view and
accept an offer, pay, download the offer letter and receipts, update contact details, switch language,
sign out.

### 7. Validation
Everything the staff wizard validates, minus the override path — an applicant cannot override a rule
(`07-application-wizard.md` §7.7). File type and size checked before upload starts. OTP rate-limited
with a clear cooldown.

### 8. Success states
Every action confirms in plain language and updates the tracker. Upload: *"Received. We will review
it within 3 working days."* Payment: receipt on screen and by email.

### 9. Error states
Written for someone who is not a software user: *"We couldn't read that file. Please take a clearer
photo, or upload a PDF."* Never an error code, never a stack, never "an error occurred". Session
expiry re-authenticates and returns to the same place. If the application was withdrawn or rejected,
the tracker says so with the reason and a contact route.

### 10. Empty states
No applications: *"You haven't started an application yet."* + `[Start one]`. No documents required
yet: *"Nothing to upload right now."*

### 11. Loading states
Tracker skeleton on first paint; content streams. Uploads show per-file progress with retry.
Everything is designed to be legible on 3G — the shell is under 40 KB of JS.

### 12. Mobile (primary)
Single column, 360 px baseline. Camera-first upload with automatic edge detection and cropping.
Native share for receipts. Large tap targets. Works offline for reading; uploads queue.

### 13. Tablet
Same layout, wider max-width, two-column on the review step.

### 14. Accessibility
The tracker is an ordered list with each step's state in text. Rejection reasons are real prose.
Every action is keyboard-reachable. Text is 16 px minimum (iOS zooms below that on focus). Language
switch is prominent — a parent whose English is limited must be able to find it without help.
Colour contrast is checked against the tenant's brand colour on load.

### 15. Future
WhatsApp status updates, DigiLocker document fetch, a sibling-application shortcut that reuses the
family record, saved payment methods, and an in-portal message thread with the counsellor.
