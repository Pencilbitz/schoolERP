# 17 — Examination Module

Build plan for the Examination Module handover document (v1.0), mapped onto the
schema this repo already has. Phase 6 of the roadmap; migrations `0071`/`0072`
delivered its first third in August and this document says what the rest is and
how it attaches to what exists.

---

## 0. What is already built

| Piece | Where | Covers |
|---|---|---|
| The exam, its lock, its statuses | `0071`, `exams` | §2.2 Assessment, partially |
| One mark per student per subject | `0071`, `exam_marks` | §4.1, in its simplest form |
| Grade bands, `grade_for()` | `0071`, `grade_bands` | §3.1, one scale per school |
| Report card as a `document_templates` kind | `0072` | §5, rendering only |
| Marks grid, exam manager, grade editor | `src/features/exams/` | §4.1 |

Everything below is what the handover document asks for and this does not do.

---

## 0.1 A correction, 2026-08-21 — one term list, one subject list

The first version of this module read §2.3 — *"Subjects are created once as an
independent Examination Subject Master (separate from the Academic Subject
list)"* — and built exactly that: a parallel `exam_terms`, `exam_subjects` and
`exam_subject_classes`.

The school does not want two of anything, and was right. Everything needed was
already in `0015` and I did not look hard enough:

| Already existed | What I duplicated |
|---|---|
| `terms` — school, session, name, dates, order | `exam_terms` |
| `subjects` — with `subject_type` incl. `co_scholastic`, and `is_graded` | `exam_subjects` |
| `class_subjects` — class + section + subject, `is_elective`, max/pass marks | `exam_subject_classes` |

**`0126` drops all three.** A term is created in Academic Structure; a subject in
Settings and mapped to its classes there; and `exam_subject_maps` now names a
`class_subjects` row, which pins the class, the section and the subject in one
reference. So a subject means the same thing on a timetable, in an exam and on a
report card — which is the consistency the whole correction is for.

Safe to do because `exam_subject_maps` had **no rows**: a repointing, not a data
migration. `terms` gained the `weightage` and `is_active` that §2.1 wants, added
to the one list rather than kept on a private copy.

**And one thing that genuinely did not exist.** `class_subjects.is_elective`
says a subject is optional for a class; nothing said *which children take it*,
so an elective could not be marked or printed correctly. `student_subjects` is
that, and only that — a mandatory subject needs no row, because the whole class
takes it and enrolling forty children in it would be forty rows to keep in step
with every transfer and promotion. `student_takes_subject()` is the one place
that question is answered, so a marks grid and a report card cannot differ.

### Finishing what the correction started

`student_takes_subject()` on its own would have been decoration. Three places
now use it, and they had to, or the elective was half-built:

- **The marks grid** shows the shorter roll. A class of forty with twelve taking
  Sanskrit gets twelve boxes, not forty — because a mark that exists is a mark
  that prints, and offering a box to the twenty-eight invites one.
- **The import template** is drawn for the same twelve, for the same reason.
- **`vw_exam_entry_status`** counts them as the roll, so "18 of 40 keyed" does
  not read as incomplete when it is finished.

A subject the whole class takes is not filtered at all — asking would be one
query per child for an answer that is always yes.

**`/settings/electives`** is where a school says who takes what. The set is
saved whole, because "these twelve take Sanskrit" is one decision; unticking a
child **ends** their enrolment rather than deleting it, because they did take
it, their marks are real, and a card asking "were they taking this in September"
needs an answer. A child may rejoin later; the partial unique index only guards
one open enrolment at a time.

## 1. The one architectural decision

**`exams` becomes the Assessment. A new `exam_terms` sits above it.**

The document's hierarchy is Term → Assessment → Subject → Activity. The existing
`exams` row already carries name, code, start/end date, weightage and a
draft/open/locked/published lifecycle — which is the document's Assessment,
field for field. So the module grows a level *upward* rather than sideways:

- `exam_terms` is new, and `exams.term_id` points at it.
- Every existing exam is adopted by an auto-created term per session, so no
  row is orphaned and no screen that reads `exams` today changes behaviour.
- A school that does not think in terms sees one term and ignores it.

The alternative — a parallel `assessments` table beside `exams` — would leave
two tables that both mean "an exam", two sets of marks, and a dashboard that has
to ask which one it is looking at. It was rejected for that reason.

### The second decision: two ways to hold a mark, one place to read one

`exam_marks` today is a subject-level mark with its own frozen max. Activities
(§2.4) make the *component* the atom instead. Rather than move every mark:

- `exam_activity_marks` is the new atom — one row per student per activity.
- `exam_marks` stays, and becomes **the subject-level roll-up**: written by hand
  in simple mode (a subject with no activities, which is what every existing
  exam is), or written by the calculation engine in structured mode.
- Report cards, rank, pass/fail and the dashboards keep reading `exam_marks` and
  never learn which mode produced the number.

`exam_marks` therefore gained `subject_map_id` (nullable) and `source`
(`manual` | `computed`), and `class_subject_id` relaxed to nullable — done in
`0105`. The report card resolves a mark's subject through whichever of the two
it carries, so a school that sets its assessment up with activities gets a card
rather than a blank one.

---

## 2. Data model

New tables, in dependency order. Every one carries `school_id`, is registered in
`iam.scope_map` where it is student-scoped, and is passed to
`apply_tenant_rls(table, 'exams')`.

| Table | Key columns | Document ref |
|---|---|---|
| ~~`exam_terms`~~ | **dropped in 0126** — `terms` (0015) is the one list, plus `weightage` | §2.1 |
| `exams` *(altered)* | `+ term_id`, `+ assessment_type`, `+ sort_order` | §2.2 |
| ~~`exam_subjects`~~ | **dropped in 0126** — `subjects` is the one list | §2.3 |
| ~~`exam_subject_classes`~~ | **dropped in 0126** — `class_subjects` is the mapping | §2.3 |
| `exam_subject_maps` | (exam_id, **class_subject_id**), calc rule, scale, pass mark | §2.3 mapping |
| `student_subjects` | student + class_subject — who takes an OPTIONAL subject | new |
| `exam_activities` | subject_map_id, name, **serial_no**, max/min marks, conversion, scale, calc_included | §2.4 |
| `grade_scales` | name, is_default; `grade_bands.scale_id` added | §3.1 |
| `exam_activity_marks` | activity_id, student_id, marks, `presence`, frozen max | §4.1 |
| `exam_mark_batches` | subject_map + section, workflow status, who/when | §4.3 |
| `exam_rank_configs` | scope, tie-break, exclusions, on/off | §3.4 |
| `exam_passfail_configs` | min %, mode, grace policy, status labels | §3.5 |
| `exam_remarks` | student, exam, remark_type, text, **version** | §5.4 |
| `exam_publications` | template, class, section, published_by/at, status | §6 |

Report card templates reuse `document_templates` (kind `report_card`) plus
`document_template_classes`, which `0072` already established; the builder added
`term_id` / `exam_id` scope columns rather than a new table (`0108`).

### The serial-number rule

§9.1 insists the unique-serial-per-subject rule lives in the database, not the
UI. It does: `unique (subject_map_id, serial_no)` on `exam_activities`, and the
action maps `23505` to the inline message the form shows.

---

## 3. Delivery phases

Numbered `EX-n` to sit alongside the `I-n` and `SA-n` series.

### EX-1 — Masters and the calculation foundation *(Sprints 1–3)* — **built**, migration `0104`
Terms, assessments under terms, the examination subject
master and its mapping, activities with the serial-number constraint,
grading-scale master with the existing bands migrated into a default scale, and
the subject-total calculation rule stored per mapping (sum / weighted average /
best-of-N / custom). Screens: `/exams/masters` with four tabs, and the mapping
and activity editors under an assessment.

### EX-2 — Mark entry and workflow *(Sprints 4–6)* — **built**, migration `0105`
`exam_activity_marks` is the atom; `exam_marks` became the subject-level
roll-up, rewritten by `exam_recalc_subject` on every change to a mark, an
activity, or a mapping's calculation rule. AB and EX are one `presence` column,
and the difference between them is arithmetic: absent counts in the denominator,
exempt comes out of it. `exam_mark_batches` carries submit → approve/send-back →
lock/unlock per subject-and-section, and 0105's trigger — not the app — is what
refuses a write against an approved batch. Screens: the activity-column grid
with a live subject total, the workflow bar, and the download → fill → check →
import loop on `exceljs`, whose route re-reads the file at every step so nothing
the browser claims about which rows were valid is ever trusted.

`sum`, `weighted_average` and `best_of` are implemented. **`custom` computes
nothing on purpose** — there is no safe expression evaluator in this database,
and the entry screen says so rather than guessing.

### EX-3 — Rank, pass/fail and the report card builder *(Sprints 7–9)* — **built**, migrations `0106` and `0108`

**`0106` — the result.** `exam_eval_formula` is a tokeniser, a shunting-yard
pass and an RPN walk over `+ - * / ( )`, numbers and names bound from a jsonb.
There is no `execute` anywhere in it, so a formula is data from beginning to end
— it can be wrong, and it cannot be dangerous. `custom` therefore computes, and
a custom mapping must declare `custom_out_of` because only its author knows what
the expression is out of. `exam_rank_configs` and `exam_passfail_configs` resolve
exam-and-class → exam → class → school, so a school states one rule and overrides
the two classes that differ.

`exam_results(exam, class, section)` is the single answer — totals, percentage,
grade, grace, verdict and place — and the report card, the rank list and the
pass/fail summary all read it. That is the point: five implementations of "what
did this child get" eventually hand a family two documents that disagree. Grace
goes to the shortfalls nearest the line, because that is what the policy is FOR.
The report card's own arithmetic was deleted, and its hard-coded
"Passed"/"Needs improvement" became §3.5's configured labels.

**`0108` — the builder.** No new template table: 0072 already made the report
card a `document_templates` kind, so it already has the CKEditor canvas, the
class mapping, the version history and the print path. §5.1's other two axes are
two columns — `term_id` and `exam_id` — and `loadReportTemplate` picks the most
specific match, so a Unit Test slip and a Final Term card are two designs over
the same classes.

The palette was the real gap: the report card kind had existed since 0072 and
**none** of its tokens were in `template_merge_fields`. The renderer resolved
`{{total_marks}}` perfectly well; the Labels panel simply never offered it. All
fifteen are now seeded for existing schools as well as new ones, including
`{{grade_key}}`, `{{result}}` and the three remark tokens.

Remarks are versioned rather than edited: every save writes a new row and the
highest version is the remark, because "what did it say before it was changed"
is a question a school must be able to answer and an UPDATE cannot answer it.
`{{grade_key}}` is plain text, not a table — `renderTemplate` HTML-escapes every
merge value on purpose, and a token whose value may contain markup is a way to
smuggle markup into a document.

### EX-4a — Publish *(Sprint 10)* — **built**, migration `0110`

§6's one load-bearing sentence is "report cards become visible to Parent/Student
login only after Publish is triggered — never auto-visible on save". That is a
row-level security statement, so it is written as one: `exam_publications` says
which class-sections are released, and 0026's `self_select_expr` mechanism ORs
`exam_result_published(exam_id, student_id)` into the read policy on
`exam_marks` and `exam_remarks`. There is no publication check in the portal
page at all — a second opinion about the same question is the kind that gets
forgotten in the next screen somebody adds.

Publication is per class-section, because a school releases a class, looks at
the phone calls, and occasionally pulls the whole thing back. Withdrawing
changes the status and keeps the row, so the trail reads "published on the 4th,
pulled back on the 5th because a Maths total was wrong, republished on the 7th"
— and a withdrawal without a stated reason is refused, because that is the row a
parent's complaint turns into. `exam_publish` refuses to release an exam whose
marks are still open.

Screens: `/exams/[id]/publish` (roll and results-ready counts beside each
button, so nobody releases a half-entered class by accident) and `/my/results`
for the family. Bulk print is the existing report-card path, which already
renders a whole class-section as one document with page breaks.

**Proven with RLS in the path**, not by reading the policy's text: as the
parent's own role, marks and remarks are invisible before publish, visible
after, invisible again after withdrawal, and no other child's row is ever
returned.

**The notification is built.** It was written up here as blocked by Phase 0's
outbound-delivery gap — that was wrong: `src/lib/messaging` has had working SMS
(Kaleyra) and SMTP since the fee reminders, with credentials read under the
service role and never leaving the Node process. `notifyResults` uses the same
seam, and the message text lives in its own module for the same reason the fee
reminder's does: an Indian SMS must match its DLT registration word for word, so
composing it in two places would fail silently at the carrier.

Telling the families is a **separate act** from releasing. Four hundred messages
take time and cost money, a school releasing at four o'clock may want to tell
people in the morning, and a run that half-failed must be repeatable without
re-releasing anything — `notified_at` records that it happened and a second run
has to be asked for. The message carries **no marks**: an SMS is not a secure
channel and a phone is not always the parent's, so it says a result is ready and
where to see it, and the result stays behind the portal login 0110 exists to
draw.

### EX-4b — Reporting *(Sprints 11–12)* — **built**, migration `0112`

§7's ten, as views the existing report engine reads: mark sheet, subject
performance, activity analysis, rank list, pass/fail summary, grade
distribution, mark entry status, publish status, student progress, and the
audit log. The rank list reads `exam_results()`, so it cannot disagree with a
report card; the pass/fail summary and the progress report read the rank list,
so neither can disagree with either.

**Every view is `security_invoker`.** Without it a view runs as its owner and
RLS on the tables underneath is skipped entirely, so a teacher narrowed to three
sections would open the mark sheet and read the school. The migration asserts
the flag on all ten rather than trusting that each `create` carried it.

`exam_results()` stays SECURITY DEFINER inside them, because a rank has to be
computed over the whole group whatever the caller may see — a teacher who sees
three children must still be told one of them came fourth **of forty**. So the
rank list drives from `exam_marks` and joins back to `students`, both invoker
and both scoped. The arithmetic sees everyone; the reader sees their own
children. A parent reads all ten empty, because they hold no grant on `exams` —
their own result comes through `/my/results` and 0110's narrow self-read.

**The configs are split in two, on purpose.** `report-catalog.ts` is pure data —
id, view, filters — and is what the server reads. The columns and metrics are
functions and live behind `'use client'` in `exam-reports.tsx`, resolved from
the id. Only a string crosses the boundary. See the note below.

---

### `0113` — what a card shows *(closes §3.2 and §5.3's toggle line)*
Four booleans on `document_templates`. The same feature seen from two ends: §3.2
asks for numeric versus grade-only cards "per class policy", §5.3 asks for
show/hide switches — and the template already carries the class, term and
assessment axes, so a primary card and a senior card are two designs and the
primary one has `show_marks` off.

It also fixed `{{line_grade}}`, which had been offered in the palette and
resolved to an **empty string** since 0072. That is the load-bearing column of a
grade-only card, so a school switching to one would have printed a blank column
down the page. Each line now resolves against its own subject's scale — a
co-scholastic A–D and a nine-point scholastic scale overlap by design, so the
wrong scale is a different letter, not a rounding difference.

## 3.1 A bug this module had to route around

`/inventory/reports/stock-status` hands a `'use client'` `ReportEngine` a config
containing `cell:` renderers and `calculate:` metrics from a **server**
component. Functions cannot cross that boundary: the page answers 200, the
component is silently missing, and the dev log carries nine copies of
"Functions cannot be passed directly to Client Components" per request.
Reproduced on 2026-08-20.

The examination reports avoid it by splitting the config, and the split is
verified the only way it can be — by requesting each report and asserting the
dev log gained **no** new boundary errors, and that a `<table>` is actually in
the body. A status check alone would have passed either way.

**Fixed on 2026-08-20**, the same way: `ReportView.tsx` is `'use client'`, maps
`reportId` → config, and the page passes an id instead of an object. The server
still imports the config for its `viewName` and `filters`, which are data — what
it must never do is pass it. Verified by request: the table and the metric cards
are back and the dev log gained no boundary errors, where it previously gained
nine.

---

## 4. Open questions for the school

Carried from §9.1, to answer before the phase that needs them:

1. The default grading scale(s) and the pass/fail policy. **Now a setting**
   rather than a question — Settings → Examinations carries both, and the
   engine reads them. The school still has to state its own.
2. Report card layout per class band (Primary / Middle / Senior). **Now a
   template per class mapping**, with the term and assessment as further axes.
3. Whether marks or grades print for each class band. **Now four switches on
   the template** (`0113`) — marks, grade, rank, pass/fail. A switched-off token
   resolves to nothing and the layout is never edited, so a school can move a
   class to grade-only mid-year and back again without touching the design.
   Absent still prints as AB whatever the switches say: it is the reason there
   is no mark, not a mark.

---

## 5. Publishing, part two — §6 finished

Three things §6 asked for that `0110` left open, and one hole it did not know
about.

### 5.1 A release has a time

`0110` released the instant somebody pressed the button. A school that finishes
marking on Thursday and announces on Monday morning had to remember to come back
on Monday morning.

`exam_publications.release_at` is that time, and the important decision is
**where it is evaluated**. A scheduled release that depends on a background
worker is invisible when the worker does not run: the row says published, the
school believes the cards went out at nine, and nobody finds out until a parent
telephones. So visibility is a question about the clock and it is asked of the
clock — inside `exam_result_published()`, which the RLS policy already calls.

> Nothing has to fire for a result to appear at the appointed minute, and
> therefore nothing can fail to fire.

Telling the families is the opposite kind of act — it leaves the database and
costs money — so *that* is what the sweeper picks up (§5.4).

### 5.2 The design is part of the release

`template_id` had been on the publication since `0110` and nothing ever wrote
it. Two consequences: "which card did we release" had no answer, and the family
portal showed a plain list rather than the design the school approved.

Publishing now resolves the design (most specific wins — §5.1 of this document)
and **stamps** it. Re-resolving at read time would mean a card a parent saw in
April could quietly become a different document in May because somebody mapped a
new template to the class.

`my_child_report_design` (0140) hands that stamped template to the family, and
`my_child_result_lines` + `my_grade_bands` (0141) hand over the per-subject
detail a card needs and a list does not — each subject's scale, its pass mark,
and whether it counts toward the total.

The grade LETTERS are still worked out in TypeScript, on purpose: they already
were, for the printed card. A second implementation in SQL of "which band is 78
percent in" would agree until somebody edited one of them, and the failure is a
parent holding a printed B and a portal showing B+. `makeGrader` is now one
exported function that both audiences call.

### 5.3 The message has a mode, and may carry the marks

Sending was hard-wired to "an SMS and an email, saying a result is ready".
A school now chooses: **SMS, email, parent portal**, any combination, with two
further switches — put the marks in the message, and email the report card
itself.

The marks are **off by default**, and that default is a position rather than an
oversight: an SMS is not a private channel and a phone is not always the
parent's. A school that wants the numbers in the message can say so, and
`exam_notifications` records which way each run went out so the choice is
answerable afterwards.

The two SMS bodies are registered under **different DLT template keys**. They
are different templates in the carrier's eyes, and sending the marks-carrying
text under the plain template's key is the exact failure `result-message.ts`
exists to prevent: accepted by the app, rejected at the carrier, counted as
sent.

### 5.4 A queue somebody drains

Scheduling the message would have been worse than not offering it if nothing
emptied the queue: the screen says "queued for Monday 9am", the school stops
thinking about it, and Monday passes.

It rides the existing signed `/api/communication/dispatch` sweep rather than
getting a scheduler of its own — a school that has arranged for one endpoint to
be called should not have to arrange a second.

The sweeper contains **no query**. It runs under the service role, which
bypasses RLS completely, so any query written there that forgot `school_id = …`
would read every tenant's children — which is precisely what the campaign
sweeper's first version did, caught before it shipped. `exam_notification_batch`
(0142) hands over one notification's entire payload and takes the tenant from
the row rather than from anything the caller says. There is nothing to filter,
so there is nothing to forget to filter.

A release withdrawn between queueing and sending does not go out. The school
pulled it back for a reason, and the message is the one thing that could not be
pulled back with it.

### 5.5 The hole

`exam_results(exam, class, section)` was `SECURITY DEFINER`, granted to
`authenticated`, and checked nothing. It returns every child in a class — name,
roll number, total, percentage, grade, pass/fail and rank.

A parent portal login is `authenticated`, and both arguments were already in
their hands: the exam id from `my_child_results`, the class id from their own
child's self-readable row.

Verified against the live database with a real guardian login rather than
reasoned about: **twelve rows came back to a parent entitled to one.**
`exam_term_results` and `exam_final_results` had the same shape and composed the
same function.

The fix is a doorway, not a copy. The body was **renamed** to
`exam_results_all` — ungranted, reachable only from inside definer functions —
and `exam_results` became a thin wrapper that asks `can_access('exams')` first.
Copying the body would have created the second opinion `0106` exists to prevent;
gating the one function all three share closes all three at once.

Families reach the same arithmetic through `my_child_result_summary`, which
applies the same three gates as `my_child_results` and returns one child's row.
`/parent/results` and `/my/results` now use it instead of adding the subjects up
themselves — that hand-rolled sum counted co-scholastic subjects into the total,
ignored grace marks and knew nothing of the pass rules, so the percentage on the
portal could differ from the percentage on the printed card for the same child
on the same afternoon.

**G13** (`scripts/ci/exam-publish.mjs`) signs in as a real parent and checks all
of it, because none of it is provable from inside a migration: a `do $$ … $$`
block runs as the owner, where `auth.uid()` is null and every policy is
bypassed, so it cannot tell a gate from no gate.
