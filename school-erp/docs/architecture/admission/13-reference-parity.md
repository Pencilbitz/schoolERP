# 13 — Reference Parity: the Flutter app

**Source audited:** `/Users/mac/Flutter Code /schoolerp` — 113 Dart files, of which 24 files and
8,023 lines are the admission feature. Read on 2026-08-02.

> **Why this document exists.** Documents 00–12 specified admission from the Next.js repo, the
> Supabase schema, and the brief. They did **not** specify it from the Flutter reference — and the
> reference contains a working form designer, a merge-field system, a six-tab record form with ~50
> fields, an edit-mode pattern and a read-only-year rule that none of those documents mention.
>
> That is a real gap, not a difference of opinion. This document closes it: it lists everything the
> reference does, marks what the new design covers, and specifies what has to be added.

---

## 13.1 What the reference actually contains

```
lib/features/admission/
├── domain/
│   ├── enquiry.dart              409   Enquiry · EnquiryFollowup · AdmissionDocument
│   │                                   EnquiryHistory · EnquiryDocument · AdmissionSettings
│   ├── application_form.dart     289   AdmissionFormTemplate · AdmissionFormVersion
│   │                                   MergeKey · MergeCategory · kMergeCategories
│   │                                   mergeValuesFor() · receiptMergeValues() · renderTemplate()
│   ├── merge_field.dart           69   MergeField (school-editable "VM table") · DataSource
│   ├── exam_subject.dart         110   ExamSubject — class-wise entrance subjects
│   └── fees.dart                 139   FeeReceipt · amountInWords()  ← Indian crore/lakh
├── presentation/
│   ├── admission_page.dart      1317   Pipeline list: stage tabs, counts, filters, pagination
│   ├── enquiry_detail_page.dart 1776   THE record screen — 6 tabs, 5 sub-menus, ~50 fields
│   ├── admission_form_editor_page.dart 527  CKEditor designer + Labels/Assets panel + versions
│   ├── admission_pdf_forms_page.dart   549  Template list, duplicate, print, preview
│   ├── merge_fields_page.dart    241   School-editable merge variables
│   ├── evaluation_setup_page.dart 380  Class-wise entrance subjects, marks, duration
│   ├── admission_setup_page.dart  314  Sessions on/off, class admission_open, sequences
│   ├── admission_documents_page.dart 271  Required-document master
│   ├── application_fees_page.dart 201  Class-wise application fee
│   ├── admission_dashboard_page.dart 228  Stage counters
│   ├── admission_reports_page.dart 211  Class × stage matrix
│   └── widgets/
│       ├── ckeditor_bridge{,_stub,_web}.dart  67  JS interop to CKEditor 4
│       ├── fee_widgets.dart      470   Fee collection + receipt print
│       ├── followup_widgets.dart 239   Follow-up timeline
│       └── history_widgets.dart  145   Audit history
web/index.html                          CKEditor 4.7.1 CDN + erp* JS bridge + print window
```

---

## 13.2 Gap analysis

| # | Reference capability | In docs 00–12? | Action |
|---:|---|---|---|
| 1 | **CKEditor form designer** | ⛔ absent | `14-form-designer.md` |
| 2 | **Merge fields — 5 categories, ~50 tokens** | ⛔ absent | `14-form-designer.md` §14.3 |
| 3 | **School-editable merge variables (VM table)** | ⛔ absent | `14-form-designer.md` §14.4 |
| 4 | **Assets panel — page break, table, signature, photo box** | ⛔ absent | `14-form-designer.md` §14.6 |
| 5 | **Template version history + rollback** | ⛔ absent | `14-form-designer.md` §14.7 |
| 6 | **Page size A4/A5/A6 + stage + kind (admission/letter)** | ⛔ absent | `14-form-designer.md` §14.2 |
| 7 | **Print pipeline (`@page size`, print window)** | ◐ mentioned, unspecified | `14-form-designer.md` §14.8 |
| 8 | **`amountInWords()` — Indian crore/lakh** | ⛔ absent | §13.6 |
| 9 | **Six-tab record form, ~50 fields** | ◐ 12-step wizard specified instead | §13.3 — **both are needed** |
| 10 | **Exact dropdown vocabularies** | ⛔ absent | §13.4 |
| 11 | **View-first / Edit-toggle** | ⛔ absent | §13.5 |
| 12 | **Read-only past academic year** | ◐ noted in shell | §13.5 |
| 13 | **Record sub-menu: Form · Documents · Follow up · Fees · History** | ✅ as tabs | — |
| 14 | **Evaluation setup: class subjects, duration, max/pass** | ◐ table only | §13.7 |
| 15 | **Admission setup: session on/off, class open, sequences** | ✅ | — |
| 16 | **Reports: class × stage matrix** | ◐ 17 reports, not this one | §13.8 |
| 17 | **`house` on the record** | ◐ as a saga step | §13.3 |
| 18 | **Stage tabs with live counts** | ✅ | — |
| 19 | **Fee collection + receipt print from the record** | ✅ | — |

**Six capabilities were entirely missing. Five more were mentioned but never specified.**

---

## 13.3 The record form — six tabs

The reference opens a record as a **full page** with a top info band, a coloured left record sub-menu
and a tabbed form. Documents 05–07 specified a 12-step wizard instead.

**Both are required, and they are not alternatives.** They serve different users:

| | Six-tab form | 12-step wizard |
|---|---|---|
| User | Staff, at a desk, with the record open | Applicant, self-service, on a phone |
| Shape | All fields reachable in 6 tabs, any order | Linear, one concern per step, resumable |
| Entry | Existing record → View → Edit | New application → step 1 |
| Optimised for | **Editing** — jump to the wrong field and fix it | **Completing** — never show 50 fields at once |

A staff member correcting a mother's mobile number should not walk twelve steps. An applicant on a
bus should not face a 50-field grid. `07-application-wizard.md` §7.9 already makes steps and fields
configuration — the six-tab form is a **second renderer over the same `wizard_fields` config**, not a
second field catalogue.

### The tabs

| # | Tab | Groups |
|---:|---|---|
| 1 | Student | Personal · Contact |
| 2 | Parent | Father · Mother |
| 3 | Guardian | Guardian Details |
| 4 | Medical | Medical Details |
| 5 | Siblings | Sibling Details |
| 6 | Admission | Admission No · House · Section |

### Record sub-menu (left rail, coloured)

`Form` · `Documents` · `Follow up` · `Fees` · `History` — already built in the Next.js repo as
workspace tabs. Parity confirmed.

---

## 13.4 The complete field catalogue

Every field in the reference, with its type, options and requirement. This is the **seed for
`wizard_fields`** — the default configuration a new tenant receives.

### Tab 1 — Student · Personal

| Key | Label | Type | Required | Options / notes |
|---|---|---|:--:|---|
| `first_name` | First Name | text | **✅** | The only hard-required field in the reference |
| `middle_name` | Middle Name | text | | |
| `last_name` | Last Name | text | | |
| `dob` | Date of Birth | date | | Drives the age rule |
| `gender` | Gender | dropdown | | Male · Female · Other |
| `nationality` | Nationality | text | | |
| `mother_tongue` | Mother Tongue | text | | |
| `birth_place` | Birth Place | text | | |
| `religion` | Religion | dropdown | | Hindu · Muslim · Christian · Sikh · Buddhist · Jain · Other |
| `category` | Category | dropdown | | General · OBC · SC · ST · EWS · Other |
| `caste` | Caste | text | | |
| `sub_caste` | Sub-caste | text | | |
| `blood_group` | Blood Group | dropdown | | A+ A− B+ B− O+ O− AB+ AB− |
| `identification_marks` | Identification Marks | multiline | | |

### Tab 1 — Student · Contact

| Key | Label | Type | Options |
|---|---|---|---|
| `phone` | Mobile No. | text | |
| `email` | Email | text | |
| `source` | Source | dropdown | Walk-in · Referral · Online · Phone |
| `parent_name` | Primary Contact Name | text | |
| `address` | Address | multiline | |
| `previous_school` | Previous School | text | |

### Tab 2 — Parent

Father and mother, symmetric — six fields each:
`{father,mother}_name` · `_occupation` · `_qualification` · `_mobile` · `_email` · `_income`.

### Tab 3 — Guardian

`guardian_name` · `guardian_relation` (dropdown: Father · Mother · Brother · Sister · Uncle · Aunt ·
Grandfather · Grandmother · Other) · `guardian_mobile` · `guardian_email` · `guardian_occupation` ·
`guardian_address` (multiline).

### Tab 4 — Medical

`height_cm` · `weight_kg` · `doctor_name` · `doctor_phone` · `allergies` (multiline) ·
`medical_conditions` (multiline).

### Tab 5 — Siblings

`sibling1_name` · `sibling1_class` · `sibling2_name` · `sibling2_class`.

> **Deviation, deliberate.** The reference stores two flat sibling slots. `08-data-model.md` models
> `adm.application_siblings` as rows with a link to a real `students.id`, because that is what gates
> the sibling quota (`11-business-rules.md` §11.4) and what enables the parent-details autofill that
> saves the most typing in the module. **The two flat slots are kept as the default UI**, backed by
> rows — a school sees the same two fields, and the system gets a verifiable link.

### Tab 6 — Admission

`admission_no` (read-only until confirmation) · `house` · `section`.
Helper text, preserved verbatim: *"Section & admission number are finalised on 'Confirm Admission'."*

### Fields used by merge tokens but not on the form

`age_as_on` · `passout_class` · `board` · `percentage` · `passout_year` · `annual_income` ·
`occupation`. The reference resolves these from `details` for printing. They belong on the form
(previous-school and parent groups) — adding them is part of the parity work.

---

## 13.5 Flow parity

Three behaviours the reference has that the new design must reproduce.

### View-first, then Edit

> `_editing = !_isEdit;` — *"An existing record opens read-only ('View Admission'); the user taps
> Edit to change details. A brand-new enquiry is editable straight away."*

This is correct and worth keeping. An admission record is read far more often than written — a
counsellor checking a phone number before a call should not be one keystroke from corrupting it.

**Specification:** existing record → read-only, primary action `Edit`. New record → editable. Entering
edit mode is a mode change with `Save` / `Cancel`; `Cancel` restores. Autosave does **not** apply to
the staff record form (unlike the wizard) — an explicit save is the point of the mode.

### Locked records

> `bool get _locked => (widget.existing?.isLocked ?? false) || ref.read(viewReadOnlyProvider);`

Two lock sources:
1. **Confirmed admission** — `outcome == 'confirmed' || student_id != null`. Already enforced by
   `guard_enquiry_transitions()` and carried into the new model as `status = 'admitted'` plus
   invariant I-8.
2. **Past academic year** — viewing a non-current session makes everything read-only.

The second is missing from docs 00–12. `02-global-shell.md` §2.7 describes the year switch and an
amber strip, but not the **read-only enforcement**. Specified now: selecting an archived session
disables every create and edit control across the module, with the reason on each disabled control
(*"2024-25 is archived"*), and the server rejects writes to it regardless of the UI.

### Validation on save

> `validator: f.required ? (val) => (val == null || val.trim().isEmpty) ? 'Required' : null : null`
> and on failure: `_tabs.animateTo(0); // surface the required name field`

The reference validates on save and **navigates to the tab holding the first error**. That behaviour
is the parity requirement — a validation message on a tab the user cannot see is invisible.

**Specification:** save runs the full rule set; on failure focus moves to the first failing field's
tab, the tab shows an error marker, and the field is focused. This is the tabbed-form equivalent of
the wizard's cross-step error counter (`07-application-wizard.md` §7.4).

### Validation, reference vs specified

| | Reference | Docs 00–12 | Resolution |
|---|---|---|---|
| Required fields | `first_name` only | 6 required at capture | Reference default kept for the **staff record form**; the capture drawer and portal keep their required set. Requirement is per-field config (`wizard_fields.requirement`) |
| Message | `'Required'` | Sentences with a fix | **Sentences win.** `07-interaction-patterns.md` §7.13. `'Required'` on a 50-field form makes the user hunt |
| Age | none | Age band rule | New capability, not a regression |
| Phone / email format | none | Normalised, checked | New capability |
| Duplicates | none | Score-based | New capability |
| Section + admission no on confirm | Both required | Same | Parity |

---

## 13.6 `amountInWords()` — keep it exactly

```
crore = n ÷ 10,000,000 · lakh = (n mod 10,000,000) ÷ 100,000
thousand = (n mod 100,000) ÷ 1,000 · hundred = n mod 1,000
```

Indian numbering, not Western — `1,25,000` is *One Lakh Twenty Five Thousand*, and a receipt that
says *"One Hundred Twenty Five Thousand"* is wrong on an Indian document. It backs the
`{{amount_words}}` merge token and must be ported verbatim, with a test at each boundary
(999 / 1,000 / 99,999 / 1,00,000 / 99,99,999 / 1,00,00,000).

---

## 13.7 Evaluation setup

`ExamSubject`: `class_name` · `subject_name` · `duration` (free text, e.g. *"1 hr 30 min"*) ·
`max_marks` (default 100) · `pass_marks` (default 35) · `sort_order`.
Screen shows `{n} subjects · Total marks: {sum}` per class and blocks with *"Pick a class"* first.

Already in the repo as `admission_exam_subjects` and in `08-data-model.md` as an extended table.
Parity items to preserve: the **free-text duration**, the **live total-marks line**, `pass ≤ max`
enforcement, and delete confirmation naming both subject and class.

---

## 13.8 Class × stage report

The reference's one report: rows = class, columns = the four stages, cells = counts, plus a totals
row and column, scoped to the viewed academic year.

`05-screens-admin.md` lists 17 reports and does not include this one. It is added as
`admission-matrix` — the fastest possible answer to *"where is everything right now"*, and the report
a principal actually looks at. Columns become **stage categories** in the new model so it survives
pipeline reconfiguration.

---

## 13.9 Pipeline list, follow-ups, history, fees

Second audit pass, over `admission_page.dart`, `followup_widgets.dart`, `history_widgets.dart`,
`fee_widgets.dart` and `fees.dart`.

### The follow-up filter — adopt it

```dart
String _followupFilter = 'all'; // all | today | overdue | upcoming | on
String? _followupOnDate;        // yyyy-MM-dd, when _followupFilter == 'on'
```

Documents 00–12 specify a "Follow-ups due" queue and an `Overdue` chip. The reference has **five
states, on the main pipeline list**, and that is better: `today` is the counsellor's call list,
`overdue` is the shame list, `upcoming` is tomorrow's planning, and `on <date>` answers *"who am I
calling on Monday?"* without leaving the screen everyone already lives on.

Added to the list filter set (`03-screens-core.md` S2) as a first-class filter, not a chip.

### Full filter set on the pipeline list

| Filter | Reference | In docs? |
|---|---|---|
| Stage tabs with live counts | ✅ | ✅ |
| Search — name, phone, class | ✅ | ✅ (widened to email + all numbers) |
| Academic session | ✅ defaults to active | ✅ |
| Class | ✅ | ✅ |
| **Outcome — only at the confirmation stage** | ✅ | ⛔ **add** |
| **Follow-up — all/today/overdue/upcoming/on** | ✅ | ⛔ **add** |
| **Entry-date range (`created_at`)** | ✅ | ◐ generic date range |
| Rows per page, default 10 | ✅ | ✅ (default 50 — see below) |

**Contextual filters are a pattern worth keeping.** The outcome filter appears only when the stage
tab is `confirmation`, because an outcome is meaningless anywhere else. Generalised: a filter whose
subject does not exist in the current view is hidden, not shown empty.

**Rows per page** stays at 50 in the new design (bigger screens, virtualised table), with 10 · 25 ·
50 · 100 offered and the choice persisted per user.

### History event vocabulary

Ten event types, each with an icon, colour and label. This is the seed for the timeline renderer and
maps onto the IAM audit events (ADR-A11):

| Event | Label | Colour |
|---|---|---|
| `created` | Created | blue |
| `stage_changed` | Stage moved | orange |
| `outcome_changed` | Decision | purple |
| `fee_collected` | Fee collected | green |
| `fee_deleted` | Fee deleted | red |
| `document_collected` | Document collected | teal |
| `document_uploaded` | Document uploaded | blue |
| `document` (generic) | Document | blue-grey |
| `confirmed` | Confirmed | green |
| `edited` | Edited | blue-grey |

`fee_deleted` in red is the one to notice: the reference treats deleting a receipt as a
**highlighted, audited event**, which is right, and confirms the soft-delete decision below.

### Follow-up entry

Three fields: `Followed on` (date, defaults today) · `Next follow-up` (date, optional, *"Not set"*)
· `Remark` (multiline). Empty state: *"No follow-ups yet. Add one to start tracking."*

Parity requirement: **`Next follow-up` is optional**. `11-business-rules.md` §11.x implied a next
date is always required; the reference allows a call with no scheduled follow-up, which is correct —
"they said they'll call us" is a real outcome. It stays required only where the counselling outcome
is `interested` or `undecided`.

### Fee collection

| Behaviour | Detail |
|---|---|
| Class | **Fixed** to the applied class, shown read-only. The fee is looked up for that class |
| Amount | **Read-only, from configuration.** Helper: *"Set in Settings → Application Fees"* |
| Not configured | Blocks with *"No application fee configured for this class. Set it in Settings → Application Fees."* |
| Modes | `cash · online · cheque · card` |
| Receipt no | Sequence-assigned |
| Remark | Free text |
| Print | Template whose name contains "receipt", else a **built-in fallback receipt**, at **A5** |

Two things to carry:

**The amount is not typeable.** A clerk cannot collect ₹2,000 where the configured fee is ₹2,500.
Docs 00–12 made the amount an input; that is a regression. It becomes read-only, with an
`override` permission that requires a reason and shows the configured value alongside.

**The fallback receipt.** If no template exists, the reference still prints — a hard-coded HTML
receipt with school name, receipt no, date, student, class, fee-for, mode, amount and amount-in-words.
A school that has not designed a template must still be able to hand a parent a receipt. Ported as a
seeded default template rather than hard-coded HTML, so it is editable.

**Receipts are soft-deleted** (`deleted_at`, `deleted_by`) — *"Soft-deleted to keep the audit trail."*
This refines invariant I-10: money is never *hard*-deleted; a receipt entered in error is soft-deleted
by a permitted user, the event is audited in red, and the row remains for reconciliation.

---

## 13.10 Parity checklist

Merged into the acceptance gate (`12-delivery-plan.md` §12.10).

- [ ] Six-tab record form renders every field in §13.4 from `wizard_fields` config
- [ ] All five dropdown vocabularies seeded exactly as §13.4
- [ ] Existing records open read-only; `Edit` toggles; `Cancel` restores
- [ ] Confirmed admissions and archived sessions are read-only, server-enforced
- [ ] Save-time validation focuses the failing field's tab
- [ ] Record sub-menu: Form · Documents · Follow up · Fees · History
- [ ] `house` and `section` on the Admission tab, finalised on confirm
- [ ] Evaluation setup: free-text duration, live total, `pass ≤ max`
- [ ] Class × stage report present
- [ ] `amountInWords()` ported with boundary tests
- [ ] Follow-up filter: all · today · overdue · upcoming · on &lt;date&gt;
- [ ] Outcome filter shown only at the decision stage
- [ ] Entry-date range filter
- [ ] Ten history event types with their labels and colours
- [ ] `Next follow-up` optional
- [ ] Fee amount read-only from configuration; override needs permission + reason
- [ ] Fallback receipt seeded as an editable default template, printed at A5
- [ ] Receipt soft-delete with a red audit event
- [ ] Everything in `14-form-designer.md` §14.12
