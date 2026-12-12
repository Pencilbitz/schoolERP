# 14 — Form Designer: CKEditor, Merge Fields, Templates, Print

The capability documents 00–12 missed entirely. Ported from the Flutter reference
(`admission_form_editor_page.dart`, `admission_pdf_forms_page.dart`, `merge_fields_page.dart`,
`application_form.dart`, `merge_field.dart`, `web/index.html`).

---

## 14.1 What it is

A **WYSIWYG designer** that lets a school lay out its own admission form, offer letter, receipt and
certificates as HTML, drop `{{tokens}}` in by clicking a label, and print at A4/A5/A6 with real data
merged in.

This is not a nice-to-have. Every Indian school has a form it has printed for twenty years, with its
own crest, its own field order and its own declaration text. An ERP that cannot reproduce it is an
ERP the school runs alongside a Word document.

**Flow, unchanged from the reference:**

```
PDF Forms list  →  [Edit]  →  CKEditor designer
                                ├── Labels panel   → click a token → inserts {{token}} at the cursor
                                ├── Assets panel   → click a block → inserts HTML at the cursor
                                ├── Source view    → raw HTML / CSS
                                ├── Page size      → A4 · A5 · A6
                                ├── Stage          → enquiry · application · both
                                └── [Save] [Versions] [Preview] [Print]
                                                       ↓
Record → Print → template picked by stage → renderTemplate(html, mergeValuesFor(record)) → print window
```

---

## 14.2 Template model

```
admission_templates
  id · school_id
  name           text        'Application Form'
  kind           text        admission | letter | receipt | certificate | id_card
  stage          text        enquiry | application | both     ← which stage may print it
  page_size      text        A4 | A5 | A6
  html           text        the design
  is_default     boolean     one default per (kind, stage)
  is_active      boolean
  + audit columns
```

`appliesToStage(status) = stage == 'both' || stage == status` — ported verbatim. Schools differ:
some print at enquiry, some at application, some at both.

`kind` is extended beyond the reference's `admission | letter` to cover receipts, certificates and ID
cards, because those are the same mechanism and already exist elsewhere in the product as separate
half-implementations.

---

## 14.3 Merge tokens — the built-in catalogue

Five categories, ported exactly. These are the tokens the Labels panel offers.

### Admission-Student-Details
`admission_no` · `admission_date` · `application_no` · `enquiry_no` · `student_name` · `first_name` ·
`middle_name` · `last_name` · `dob` · `age_as_on` · `gender` · `birth_place` · `nationality` ·
`religion` · `caste` · `category` · `blood_group` · `identification_marks` · `class` · `section`

### Parent-Contact-Details
`parent_name` · `father_name` · `mother_name` · `phone` · `email` · `address` · `annual_income` ·
`occupation`

### Previous-School-Details
`previous_school` · `passout_class` · `board` · `percentage` · `passout_year`

### School-Details
`school_name` · `date`

### Fee-Receipt-Details
`receipt_no` · `fee_amount` · `amount_words` · `payment_mode` · `payment_date` · `fee_for` ·
`academic_year`

**Rendering:**

```ts
renderTemplate(html, values) =>
  html.replace(/\{\{\s*(\w+)\s*\}\}/g, (m, k) => values[k] ?? m)
```

An unknown token renders **as itself**, not as blank. A form printing `{{guardian_phone}}` visibly is
a typo someone fixes; a form printing an empty space is a form that goes out wrong for a year.

**New tokens to add** (the new model has data the reference did not): `quota` · `waiting_rank` ·
`offer_no` · `offer_expiry` · `test_marks` · `test_rank` · `interview_score` · `roll_number` ·
`house` · `campus` · `guardian_name` · `guardian_phone` · `mother_tongue` · `sub_caste`.

---

## 14.4 School-editable merge variables

The reference calls this the **VM table** — a school adds its own token and maps it to a data source.

```
admission_merge_fields
  id · school_id
  category    text     shown as a Labels group
  label       text     'Bus Route'
  token       text     'bus_route'      → {{bus_route}}
  source_key  text     'details.transport_route'
  sort_order  int
```

Constraints: `token` unique per school, matching `^[a-z][a-z0-9_]*$`; it may not shadow a built-in
token (checked on save, with the built-in named); `source_key` is chosen from a **picker of known
data sources**, never typed free-hand — the reference's `DataSource(key, label, group)` type exists
precisely so the school picks rather than guesses.

The Labels panel merges built-ins and custom fields into one list, grouped by category, with the
category dropdown and search box the reference has.

---

## 14.5 The editor

### Which CKEditor

The reference pins **CKEditor 4.7.1** from CDN with `allowedContent: true` and `removePlugins:
'elementspath,exportpdf'`.

Two facts that have to be stated before this is ported as-is:

1. **CKEditor 4 reached end of life in June 2023.** 4.7.1 is from 2017. It receives no security
   patches outside a paid LTS contract.
2. `allowedContent: true` plus a toolbar that permits `<script>` via Source view means **a saved
   template is stored HTML that later executes in another user's browser**. A user who can edit
   templates can run script in the session of every user who previews or prints one. That is stored
   XSS, and it is the design as it stands.

**Recommendation: CKEditor 5** with the same toolbar and the same bridge surface, plus sanitisation
(§14.9). Same product family, same editing model, same look — a supported version.

**If CKEditor 4 is required** for exact fidelity (its Source view and template plugin behave
differently from 5's), then it must be **self-hosted rather than CDN-loaded**, pinned, and paired
with the server-side sanitiser in §14.9 — the sanitiser is what actually closes the hole, and it is
required either way.

Either way the decision is the tenant's to make on fidelity, not one to make silently. The bridge
below is written so the editor is swappable.

### Toolbar

Ported exactly from `window.erpToolbar`:

| Group | Items |
|---|---|
| document | Source · Save · NewPage · Preview · Print · Templates |
| clipboard | Cut · Copy · Paste · PasteText · PasteFromWord · Undo · Redo |
| editing | Find · Replace · SelectAll · Scayt |
| basicstyles | Bold · Italic · Underline · Strike · Subscript · Superscript · RemoveFormat |
| paragraph | NumberedList · BulletedList · CreateDiv · Outdent · Indent · Justify L/C/R/Block |
| links | Link · Unlink · Anchor |
| insert | Image · Table · HorizontalRule · SpecialChar · PageBreak |
| styles | Styles · Format · Font · FontSize |
| colors | TextColor · BGColor |
| tools | Maximize |

`PasteFromWord` matters more than it looks: the school's existing form is a Word document, and
pasting it in is the first thing anyone does.

### Bridge

The reference's JS interop becomes a React wrapper with the same seven operations:

| Reference | React |
|---|---|
| `erpInitEditor(id, html)` | mount with `initialData` |
| `erpGetData(id)` | `editorRef.current.getData()` |
| `erpSetData(id, html)` | `setData()` — used by version restore |
| `erpInsertText(id, text)` | `insertToken()` — **plain text, so `{{ }}` is never escaped** |
| `erpInsertHtml(id, html)` | `insertAsset()` |
| `erpDestroyEditor(id)` | unmount cleanup |
| `erpPrintHtml(html, size)` | §14.8 |

`insertToken` uses plain-text insertion deliberately. HTML insertion escapes the braces and produces
`&#123;&#123;student_name&#125;&#125;`, which never matches the render regex — a bug that looks like
"merge fields don't work" and takes a day to find.

The editor component is `'use client'` and dynamically imported with `ssr: false`.

---

## 14.6 Panels

Left rail, two tabs — ported exactly.

**Labels** — a category dropdown, a search box that searches **across all categories** (not just the
selected one), and a list of tiles. Click the tile or its `+` to insert. Tooltip: `Insert {{token}}`.

**Assets** — reusable blocks, inserted as HTML:

| Asset | HTML |
|---|---|
| Page break | `<div style="page-break-after:always;"></div>` |
| 2-column table | `<table border="1" cellpadding="6" style="border-collapse:collapse;width:100%;"><tr><td>Label</td><td>Value</td></tr></table>` |
| Signature line | `<p>Signature: ____________________</p>` |
| Photo box | `<div style="width:90px;height:110px;border:1px solid #999;float:right;">&nbsp;</div>` |

Additions worth making: school header (logo + name + address, pre-merged), declaration block,
fee table, QR block, three-column parent grid, and a bordered page frame.

Below 880 px the panel collapses above the editor, as in the reference.

---

## 14.7 Version history

```
admission_template_versions
  id · template_id · school_id
  version int · page_size text · html text · note text
  created_at · created_by
```

A snapshot is written on every save. The dialog lists versions newest-first with timestamp and note;
`Restore` calls `setData()` on the live editor — it does **not** write to the database. The user sees
the restored design and must save it, which makes a restore reversible by simply not saving.

Reference behaviour preserved: *"Save the form once to start version history."*

Retention: last 50 versions per template, plus every version that was ever printed from (those are
evidence of what a school issued).

---

## 14.8 Print

```
@page { size: {A4|A5|A6}; margin: 12mm; }
body  { font-family: Arial, Helvetica, sans-serif; color:#111; margin:0; padding:12mm; }
table { border-collapse: collapse; }
td,th { padding: 4px 8px; }
```

Reference flow: open a window, write the merged HTML with that stylesheet, `window.print()` on load.

**Kept**, with three corrections:

1. **Rendered server-side.** `renderTemplate()` runs on the server so the values are the ones RLS
   permits, and so printing is auditable (`document.printed` with template, version and record).
   The reference merges client-side, which means the browser holds every merge value regardless of
   permission.
2. **Popup blockers.** `window.open` on an async boundary is blocked by default in current browsers.
   The print window is opened synchronously in the click handler and filled when the HTML arrives.
3. **Bulk print.** Print 40 hall tickets or offer letters as one document with a page break between
   records — the reference prints one at a time, which is unusable at season volume.

Preview renders the same HTML in an iframe at the page size, so what is previewed is what prints.

---

## 14.9 Security

Not optional, and independent of which CKEditor version is chosen.

| Control | Rule |
|---|---|
| Who may edit templates | `admission.settings:configure` only. This is effectively a code-authoring permission and should be held by few people |
| Sanitisation | **On save**, server-side, allow-list: structural tags, tables, images, inline styles. **Strip** `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, every `on*` attribute, and `javascript:` / `data:text/html` URLs |
| Rendering | Sanitised again on render — defence in depth, because templates predate the sanitiser |
| Images | Uploaded to the tenant's storage bucket only. No remote `<img src>`; remote images leak print activity to third parties and break offline printing |
| CSS | Allowed, including `@page`. `position: fixed` and `@import` stripped |
| Merge values | HTML-escaped at substitution. A student named `<script>` must never become markup |
| Audit | Template create, edit, restore, delete and print all emit registered events (ADR-A11) |
| CSP | The print window inherits a policy forbidding inline script except the single injected `window.print()` call |

**The `<script>` question.** The reference explicitly permits script in templates (*"free HTML/CSS/
`<script>` editing"*). Some schools use it for print-time layout tweaks. The specification here
**strips it**, and provides the two legitimate uses as first-class features instead: auto-print on
open (built in) and page-break control (an Asset). If a tenant genuinely needs script, that is a
per-tenant flag, off by default, with the risk stated in the UI — not the default for everyone.

---

## 14.10 Screens

| Screen | Route | Purpose |
|---|---|---|
| Templates list | `/admission/settings/templates` | List, filter by kind and stage, duplicate, set default, activate, delete |
| **Designer** | `/admission/settings/templates/[id]/edit` | CKEditor + Labels + Assets + page size + stage + Save/Versions/Preview/Print |
| Version history | dialog | List, compare, restore into the editor |
| Merge variables | `/admission/settings/merge-fields` | School-editable tokens, category, source picker |
| Preview | dialog / `?preview=1` | Rendered against a chosen real record at page size |
| Print | print window | Merged, sanitised, page-sized |

### Designer layout

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ ← Edit Application Form        A4 ▾  Application ▾   [Versions] [Preview] [Save] │
├───────────────────────┬──────────────────────────────────────────────────────┤
│ [Labels]   [Assets]   │  Source │ B I U │ Font ▾ Size ▾ │ ≡ ≡ ≡ │ ⊞ 🖼 ⏎     │
│ ┌───────────────────┐ │ ┌──────────────────────────────────────────────────┐ │
│ │ Admission-Stud… ▾ │ │ │                                                  │ │
│ └───────────────────┘ │ │        GREENWOOD HIGH SCHOOL                     │ │
│ ┌───────────────────┐ │ │        Application for Admission                 │ │
│ │ 🔍 Search         │ │ │                                                  │ │
│ └───────────────────┘ │ │  Application No: {{application_no}}   ┌────────┐  │ │
│ ┌───────────────────┐ │ │  Date: {{date}}                      │ photo  │  │ │
│ │ Admission No    ⊕ │ │ │                                      └────────┘  │ │
│ │ Admission Date  ⊕ │ │ │  Name of Student : {{student_name}}              │ │
│ │ Student Name    ⊕ │ │ │  Date of Birth   : {{dob}}                       │ │
│ │ Date Of Birth   ⊕ │ │ │  Class Applied   : {{class}}                     │ │
│ │ Gender          ⊕ │ │ │                                                  │ │
│ └───────────────────┘ │ └──────────────────────────────────────────────────┘ │
└───────────────────────┴──────────────────────────────────────────────────────┘
```

### 15-point notes

**Purpose** Let a school reproduce its own printed form exactly.
**Journey** Settings → Templates → Edit → paste from Word → click tokens in → set page size → Save →
Preview against a real record → Print.
**Actions** Insert token (1 click) · insert asset (1) · Source (1) · page size (2) · stage (2) ·
Save (1) · Versions (2) · Preview (1) · Print (1).
**Validation** Unknown tokens listed on save as a warning, never a block (a half-built form must
save). Unbalanced HTML auto-corrected by the editor. Sanitiser removals are **reported**, not
silent: *"Removed 1 `<script>` block."*
**Success** *"Form saved."* + version number.
**Errors** Editor fails to load → Source-only textarea fallback, so the template is still editable.
Save conflict → diff dialog. Preview with no record → a sample record with placeholder values.
**Empty** No templates → three starters (Application Form · Offer Letter · Fee Receipt) offered.
Blank designer → the reference's `_starter()` skeleton, not an empty page.
**Loading** Editor is dynamically imported; a skeleton toolbar shows while it loads. Reference used a
250 ms delay before init — replaced by an `onReady` callback, which is correct rather than lucky.
**Mobile** Read-only preview with *"Open on a larger screen to edit."* A WYSIWYG page designer on a
phone is not worth building.
**Tablet** Editable in landscape; panel collapses above the editor at < 880 px, as in the reference.
**Accessibility** CKEditor 5 ships an accessible toolbar with `Alt+F10`. The Labels panel is a
keyboard-navigable list where `↵` inserts. A live region announces *"Inserted {{student_name}}"*.
The Source view is a labelled textarea. Preview HTML is announced as a document region.
**Future** Drag-and-drop tokens onto the canvas, side-by-side version diff, a starter gallery, DOCX
import, and per-class template variants.

---

## 14.11 Migration

The repo already has `document_templates` and `/settings/admission-forms`. This extends rather than
replaces:

| Existing | Change |
|---|---|
| `document_templates` | Add `stage`, `kind`, `page_size`, `is_default`, `is_active` |
| Template HTML | Unchanged — `{{token}}` syntax is identical |
| `/settings/admission-forms` | Becomes the templates list |
| `/settings/admission-forms/[id]` | Becomes the designer |
| — | New: `admission_template_versions`, `admission_merge_fields` |

Migration **A13** (`0034_adm_templates.sql`), landing in phase **A-4** alongside offers and letters,
since that is when printed output first matters.

---

## 14.12 Parity checklist

- [ ] Toolbar matches §14.5 group for group
- [ ] Labels panel: category dropdown, cross-category search, click-to-insert, `+` button, tooltip
- [ ] Token inserted as **plain text** at the cursor, never HTML-escaped
- [ ] All five built-in categories and every token in §14.3 present
- [ ] School-editable merge variables with a source picker, unique non-shadowing tokens
- [ ] Four reference assets present and inserting the exact HTML
- [ ] Page size A4 / A5 / A6 affecting preview and print
- [ ] Stage enquiry / application / both, honoured by `appliesToStage()` when picking a print template
- [ ] Version history: snapshot on save, restore into editor without writing
- [ ] Print: `@page` size, 12 mm margins, auto-print on load, popup-blocker-safe
- [ ] Bulk print with page breaks
- [ ] Unknown tokens render as themselves
- [ ] Merge values HTML-escaped
- [ ] Sanitiser strips script/handlers on save **and** on render, and reports what it removed
- [ ] `amountInWords()` backs `{{amount_words}}`, with boundary tests
- [ ] Print emits an audit event naming template, version and record
