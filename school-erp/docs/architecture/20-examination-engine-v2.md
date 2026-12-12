# 20 — Examination Engine v2: gap analysis against the configuration-engine spec

A second, larger Examination specification arrived on 2026-08-28: a
configuration-driven Examination, Assessment, Grading & Report Card Engine
(72 sections). This document maps it onto the module that already exists —
`0071`, `0072`, `0104`–`0113`, `0126`, `0131`, `0134`, `0140`–`0142` and
`src/features/exams/` — and says what is genuinely missing.

**The headline: roughly 70% of the spec is already built, and built the way the
spec asks for.** The engine is already configuration-driven — grade scales,
calculation methods, a custom-formula evaluator, conversion, pass/fail modes and
report-card scope are all rows, not code. This is not a greenfield module and
must not be rebuilt as one.

---

## 1. Existing architecture

- Next.js App Router, server components, server actions per feature
  (`src/features/<module>/actions.ts`), Zod schemas beside them.
- Supabase Postgres. **Business arithmetic lives in the database**, not the
  client — `exam_results()`, `exam_recalc_subject()`, `exam_eval_formula()`.
  A card, a rank list and a pass/fail summary cannot disagree because they all
  read one function.
- Multi-tenant by `school_id` + `apply_tenant_rls(table, '<page key>')`, with
  the IAM row-scope engine (`iam.scope_map`) narrowing student-scoped tables.
- Page access via `requirePage('exams')` / `canEditNow()`.
- Printing via `document_templates` + `template_merge_fields` + CKEditor.

## 2. Existing schema (examination)

| Concern | Object | Spec section it already answers |
|---|---|---|
| Term | `terms` (0015, shared master) | §7 |
| Assessment | `exams` (+ `term_id`, `assessment_type`, `sort_order`) | §12 |
| Subject in an assessment | `exam_subject_maps` → `class_subjects` | §9, §15 |
| Who takes an elective | `student_subjects`, `student_takes_subject()` | §10 |
| Activity | `exam_activities` (serial_no, max, min_pass, `converts_to`) | §16, §18, §19 |
| Roll-up rule | `exam_subject_maps.calc_method` = sum / weighted_average / best_of / custom, `best_of_n`, `custom_formula`, `custom_out_of` | §21, §22, §23 |
| Grade scales | `grade_scales` + `grade_bands.scale_id`, per activity → subject → school default | §4, §14 |
| Marks | `exam_activity_marks` (atom) → `exam_marks` (subject roll-up, `source` manual/computed) | §18, §38 |
| Workflow | `exam_mark_batches`, `exams.status` draft/open/locked/published | §45, §46 |
| Rank | `exam_rank_configs` (scope, tie-break, exclusions) | §24 |
| Pass/fail | `exam_passfail_configs` (each_subject / aggregate / both, grace, compartment, labels) | §6 |
| Remarks | `exam_remarks`, versioned | §52 (partly) |
| Report card | `document_templates` kind `report_card` + class/term/exam scope + `show_marks/grade/rank/result` | §30–§35 |
| Publish | `exam_publications`, `exam_publish()`, `exam_result_published()` | §36, §37 |
| Parent view | `my_child_result_summary()`, `my_child_result_lines()`, `my_grade_bands()` | §50 |
| Reports | ten `vw_exam_*` views + `/exams/reports` catalog | §51 (partly) |

**Streams** need no new axis: `classes.stream_id` (0015) already makes
Class 11 Science and Class 11 Commerce distinct classes, so selecting a class in
exam setup already selects the stream, and stream comparison is a group-by.

**Masters must not be recreated.** `terms`, `subjects`, `class_subjects`,
`streams`, `sections`, `students` are the one list each. `0126` already deleted
one parallel examination master set; the spec's §1 and §69 agree.

## 3. Reusable components

`assessment-setup.tsx`, `marks-grid.tsx`, `activity-marks-grid.tsx`,
`marks-import-dialog.tsx` + `marks-workbook.ts` (Excel in/out),
`marks-workflow-bar.tsx`, `grade-scale-editor.tsx`, `results-policy.tsx`,
`publish-panel.tsx`, `remarks-editor.tsx`, `exam-reports.tsx`,
`report-card-print.ts`, plus the shared `PageHeader`, `EmptyState`, data-table
and dialog primitives.

---

## 4. The genuine gaps

Ranked by product value per unit of work. Each names the spec section.

### EG-1 — Entry mode, and a grade that is entered rather than derived
*§5 (rating/skill scales), §13, §41, §42; also §4's band metadata.*

Today every mark is numeric and every grade is derived from a percentage. A
school running "Excellent / Good / Needs Improvement" for Art, or grade-only
co-scholastic rows, cannot enter one.

New: `entry_mode` (`marks` | `grade` | `marks_and_grade` | `rating`) on
`exam_activities` and `exam_subject_maps`; `grade` text + `grade_source`
(`entered` | `computed`) on `exam_activity_marks` and `exam_marks`;
`grade_bands` gains `is_pass`, `description`, `color`, `result_label`, and a
`scale_kind` on `grade_scales` (`percent` | `ordinal`) so an ordinal scale can be
picked from a list instead of matched against a percentage. Roll-up must skip
ordinal activities rather than add them.

### EG-2 — Sub-activities / paper split
*§17.* `exam_activities` is one level deep. Theory → Paper 1 / Paper 2 needs
`parent_id` (self-reference), a depth guard, and `exam_recalc_subject()` made
recursive: leaves carry marks, parents carry the sum of their children. Entry
grids must key leaves only.

### EG-3 — The visual hierarchy screen
*§7, §11, §53, §54.* Setup is a form per class today. The spec wants an
expandable tree over Term → Assessment → Subject → Activity → Sub-activity with
a per-node ⋮ menu (Import subjects, Duplicate, Edit, Move, Delete) and
drag-to-reorder writing `serial_no` / `sort_order`. This is UI over data that
already exists — no migration except a reorder RPC that renumbers in one
transaction (the `unique (subject_map_id, serial_no)` constraint makes
row-by-row renumbering fail halfway).

### EG-4 — Clone
*§55, §56, §57.* No clone exists anywhere in the module. One
`exam_clone(source_exam, target_session, target_term)` RPC copying subject maps,
activities, scale choices, pass/rank config and template mapping — plus "copy
from previous exam" on the setup screen. This is the single biggest reduction in
a school's setup effort.

### EG-5 — Validation the spec names and the schema does not enforce
*§6 (component-level pass), §43, §64.* Weightage totals are never checked, so a
subject can be configured to 110%. Component/activity-level pass
(`min_pass_marks` exists but does not affect the verdict) is not applied. Errors
should read like §64, not like a constraint name.

### EG-6 — Comparison analytics
*§25–§29, §51.* `vw_exam_subject_performance` and `vw_exam_grade_distribution`
answer one class at a time. Class-vs-class, section-vs-section,
stream-vs-stream and subject-vs-subject need a comparison view keyed on the
group plus a screen with charts.

### EG-7 — Bulk report-card PDF
*§49.* `report-card-print.ts` renders one card. Generate-all for a section,
returned as a ZIP, plus a print-all sheet.

### EG-8 — Extra presence statuses
*§40.* `presence` is `present | absent | exempt`. The spec wants Medical,
Malpractice, Not Applicable as well — a check-constraint widening and a legend,
with the arithmetic decision recorded per status (does it come out of the
denominator, like `exempt`, or score zero, like `absent`).

### EG-9 — Setup wizard
*§63.* A 14-step guided path over the screens that already exist.

### EG-10 — Remark rules
*§52.* `grade_bands.remark` gives one remark per band. Configurable rules keyed
on percentage / grade / subject / overall result need their own small table.

### EG-11 — Non-scholastic bucket
*§9.* `subjects.subject_type` distinguishes scholastic from co-scholastic; a
third value plus grouping in the import picker is a small addition.

### EG-12 — A drag-and-drop report-card canvas
*§30, §33.* **This one conflicts with a decision already made.** `0108`
deliberately rejected a second designer: the report card is a
`document_templates` kind so it inherits CKEditor, class mapping, version
history, the merge-field palette and the print path used by every other
printable in the product. A drag-drop canvas is a new renderer, a new storage
format, a new print path and a second place report-card layout can live. It is
the largest item in this spec by a wide margin and the least additive. Recommend
either keeping the token designer (and closing §31/§32 by widening the merge
palette — cheap) or scheduling it as its own phase with eyes open.

---

## 5. Implementation phases

Ordered so each ships something a school can use.

| Phase | Contents | Migration |
|---|---|---|
| **EX-5** | EG-1 entry mode + entered grades + band metadata — **built and applied** | `0192`, `0193` |
| **EX-6** | EG-2 sub-activities, recursive roll-up — **built and applied**; EG-5's component-level pass still open | `0194` |
| **EX-7** | EG-3 tree + reorder RPC; EG-11 non-scholastic — **built and applied**; drag-and-drop deliberately not built (see below) | `0195` (RPCs only) |
| **EX-8** | EG-4 clone + "copy previous exam" — **built and applied**; EG-9's wizard still open | `0196` |
| **EX-9** | EG-6 comparison analytics + EG-8 statuses — **built and applied**; EG-7 bulk PDF needs a new dependency (see below) | `0197` |
| **EX-10** | EG-10 remark rules; EG-12 only if chosen | `02xx` |

## 6. Permission architecture

No new model needed. `exams` is the page key; `can_do()` covers create/edit/
approve/publish. The spec's role list maps onto existing grants, except
**teacher-sees-only-their-subjects** (§61), which is the IAM row-scope work
already designed in `docs/architecture/iam/` — `iam.rls_rollout` is built and
off. That is where subject-level teacher scope should land, not in a private
examination check.

## 7. Rules this module keeps

1. One master per concept. Never a second `subjects`, `terms` or `class_subjects`.
2. Arithmetic in the database, verified through a signed-in client.
3. Raw mark, frozen max, conversion and converted mark stay four separate values.
4. Published results stay locked; unlock is audited.
5. `apply_tenant_rls()` reverts hand-written policies — write policies after it,
   never before.


---

## 8. EX-5, as built (2026-08-28)

`0192` — `grade_scales.scale_kind` (`percent` / `ordinal`); `grade_bands` gains
`is_pass`, `description`, `color` and nullable ranges behind a shape guard;
`entry_mode` on `exam_subject_maps` (not null) and `exam_activities` (null
inherits the subject's); `grade` + `grade_source` on both mark tables, validated
against the resolved scale by trigger; `exam_scale_for_map/_activity()` and
`exam_entry_mode_for_activity()`; `exam_recalc_subject()` returns early for a
graded subject so a typed grade is not deleted, and never writes `grade`, so an
override outlives the next recalculation.

`0193` — `my_child_result_lines()` returns the entered grade, closing a
divergence where a grade-only subject would have read "Excellent" on the printed
card and blank in the parent portal on the same afternoon.

**The tie that made the rest cheap.** A graded thing cannot count towards a
total — a CHECK on both tables. Because of it `exam_results()`, the ten report
views and the rank/pass-fail engine needed no change at all and cannot drift
from the rule later.

**A pre-existing bug this uncovered.** `masters-schema.ts`'s `optionalNumber`
spelled an optional number as `union([coerce.number(), literal(''), null])`.
`z.coerce.number()` runs `Number('')`, which is **0**, and a union tries its
branches in order — so every empty box was saved as a nought, and `best_of_n`
and `custom_out_of` both carry `> 0` CHECKs. **Every save of a subject's
calculation rule was refused by the database with 23514**, whatever the person
had changed, and the screen said only "Some values are outside the allowed
range". It was invisible to `tsc`, to lint and to every guard, and was found by
driving the form. Fixed by matching the null first, as `marks-schema.ts` already
did one level down.

### What was verified, and how

| Claim | How |
|---|---|
| Band shape guard, ordinal invisibility to `grade_for()`, graded-cannot-count, grade validation, entered-grade survival, 0105's conversion arithmetic intact | `0192`'s do-block, re-run against a school with real data and proved to reach its final assertion |
| The family gate survived dropping and recreating a definer function | `0193`'s do-block, plus G13 and G11 re-run green |
| Scale-kind switch renders and hides the ranges | driven in Chrome as admin |
| Entry-mode picker renders, clears and disables the aggregate switch, and **saves** | driven in Chrome; row confirmed in the database |
| Entry mode and scale resolve for the grid (`rating` → Excellent/Good/Needs improvement; `marks` inherited) | SQL through `exam_scale_for_activity()` |
| The marks grid's grade **dropdown renders** | **not verified in the browser** — Supabase auth rate-limited the driver after the session's sign-ins |


---

## 9. EX-6, as built (2026-08-28)

`0194` — `parent_id` on `exam_activities`, so Theory → Paper 1 / Paper 2 is
expressible. Four rules, all in the database:

- **Marks live on the leaves.** A parent's mark is the sum of its components; a
  mark keyed against the parent as well would be a second opinion about the same
  number, so a trigger refuses it. The reverse — splitting an activity that
  already carries marks — is refused too, and says to clear them first rather
  than deleting a school's marks to make room for a schema change.
- **A parent's `max_marks` is derived from its components.** Theory left at 80
  after Paper 2 is corrected to 30 is a lie the school cannot see. This is also
  §43's weightage-total validation for components: the two totals cannot
  disagree, because there is only one of them. It stays a real column so the
  analysis view, the workbook header and each mark's frozen max keep working
  untouched.
- **Serial numbers are unique among siblings**, not across the subject — the old
  rule made Theory→Paper 1 and Practical→Lab collide, and "no two children of
  one parent share a place" is what §9.1 always meant.
- **Three deep at most**, with a cycle guard on both directions of a move.

`exam_activity_score()` is the recursive scorer: a leaf answers from its own
mark, a parent by asking its children the same question. Every rule 0105
established therefore holds at *every* level — conversion applied, exempt out of
the denominator, absent left in it, an unkeyed component simply not counted.
`exam_recalc_subject()` now totals top-level activities only, and the custom
formula's `a1`/`m1` variables mean the same thing they always did.

The entry grid offers boxes for leaves only, headed by their path
("Theory · Paper 1"), and the Excel template matches on that path — two
activities may both be called "Paper 1", and matching on the bare name would
have put Practical's marks in Theory.

### Two bugs the browser found that nothing else did

- **The activity dialog never remounted.** `defaultValues` are read once, so
  adding a second component in a row re-offered serial number 1 and the database
  refused it. Latent for top-level activities since EX-1; components made it
  routine, because every sibling group restarts at 1. Fixed by keying the dialog
  on an open counter.
- **The subject summary double-counted.** It summed every activity's maximum,
  so a paper out of 30 split into one component read "out of 60". Now top-level
  only.

### What was verified, and how

| Claim | How |
|---|---|
| Nested total (30+34 of 80, scaled to 70 → **56 of 70**), an unkeyed paper leaving both sides, derived parent max, leaf-only marks, split-with-marks refused, sibling serials, depth cap, cycle guard — **and 0105's conversion arithmetic still intact after the rewrite** | `0194`'s do-block, proved to reach its final assertion |
| The tree renders indented, parent maximum shown as derived, summary counts top level only | driven in Chrome |
| "Add component" creates a component, and the parent's maximum re-derives | driven in Chrome; rows confirmed in the database |
| The remount fix — a second component is offered the next free serial | driven in Chrome (offered 3, not 1) |
| The marks grid renders leaves only, with a dropdown on a graded column | **not verified in the browser** — Supabase auth rate-limited the driver. The leaf set and scale resolution are confirmed in SQL; the render is not |

### Still open from EX-6

**EG-5's component-level pass.** `exam_activities.min_pass_marks` is stored and
shown but still does not affect the verdict; making it do so needs a new mode or
flag on `exam_passfail_configs` and a change to `exam_results()`, which is a
separate piece of work and is not in `0194`.


---

## 10. EX-7, as built (2026-08-28)

`0195` — three reorder functions and a third kind of subject.

**Why reordering needed a function.** Dragging Oral above Written means writing
serial 1 to Oral and 2 to Written. `uq_exam_activities_top_serial` refuses the
first of those, because Written still holds 1 at that moment — so a reorder
applied row by row from the client fails halfway, and the write that *failed* is
the one the person asked for. `exam_reorder_activities(uuid[])` takes the whole
sibling group in its new order and renumbers in two passes inside one
transaction: every row parked at `serial_no + 100000` first, then written down
into place. The offset is positive because `serial_no` is CHECKed positive and a
transaction is atomic, not exempt from constraints.

`exam_reorder_subject_maps()` and `exam_reorder_assessments()` do the same for
`sort_order`, which carries no unique index and so needs no parking pass — but
both are still one statement, so a half-applied drag cannot exist.

All three are **SECURITY INVOKER**. Reordering is an ordinary edit of rows the
caller can already write; a definer function would be a new way to write
`exam_activities` that bypasses its policies, which the feature does not need.

**EG-11** — `subjects.subject_type` gains `non_scholastic` (§9's third heading:
attendance, behaviour, participation, life skills). One value on the one subject
list, not a new table: such subjects are marked, graded and printed exactly like
co-scholastic ones and differ only in the heading they file under.

**The ⋮ menu** (§11) is on every activity row: Add component, Edit, Move up,
Move down — with the ends of a sibling group disabled rather than offered and
refused. Delete stays its own button because it carries a confirmation step.

### Drag-and-drop: deliberately not built

`@dnd-kit` is a declared dependency but is not used anywhere in `src`, so this
would have been its first use — a few hundred lines of new client code on a
nested tree, and **the driver has no way to simulate a drag**, so I could not
have verified it. Menu-based Move satisfies §54's actual requirement ("every
reorder must update sequence numbers automatically"), is keyboard-accessible,
and writes through the same RPC — so a drag handle can be added later as a
second caller of a function that is already proven, rather than as a new write
path.

### What was verified, and how

| Claim | How |
|---|---|
| **A row-by-row swap is refused** — so the function is not ceremony | `0195`'s do-block performs the naive `update ... set serial_no = 1` and asserts it raises |
| The same swap through the function succeeds and lands in the given order, with nothing left parked above the range | same block, order read back as "Oral > Project > Written" |
| Reordering across two sibling groups, or naming a missing id, is refused | same block |
| Subjects reorder within an assessment; assessments within a term | same block |
| `non_scholastic` accepted, and the four older values still are | same block, plus a constraint-text assertion |
| The ⋮ menu renders with Add component / Edit / Move up / Move down | driven in Chrome |
| **Move up reorders end to end** — toast, tree re-render, and the swap in the database | driven in Chrome; `Class participation` 2→1 and `Written` 1→2, papers still nested |
| The "Non-scholastic" badge in the import picker | **not verified in the browser** — `/settings/subjects` never finishes compiling (a pre-existing repo issue, skill gotcha 8), and Supabase auth began throttling this session's repeated sign-ins. The database accepts the value; the label mapping is type-checked only |


---

## 11. EX-8, as built (2026-08-28)

`0196` — `exam_clone(exam, name, session, term)`, the thing §55, §56 and §57 all
ask for and that nothing in the module could do.

**What makes it hard.** `classes` is `unique (academic_session_id, name)` and
`class_subjects` carries the session too — so an assessment's subject maps name
allocations belonging to the year they were built in. Duplicating those rows
into next year's assessment would attach 2026–27's exam to 2025–26's
allocations: marks keyed against last year's class, and
`student_takes_subject()` answering about children who have moved on. A
cross-session clone therefore **re-resolves** every allocation — same class name
in the target session, same subject, same section name (or none) — and the
unique index on (session, name) is what makes that exact rather than a guess.

**What is copied:** subjects with their calculation rules, scales, pass marks,
entry modes and order; activities and their components, with `parent_id`
re-pointed; rank and pass/fail rules scoped to that assessment.

**What is not:** marks, mark batches, publications, remarks, notifications —
those are the record of an exam that happened, and a copy of the setup is not a
copy of the event. The copy is **always a draft**, whatever the source was;
cloning a published assessment must never produce a second published one.

**A subject that cannot be re-resolved is reported, not skipped.** Grade 10 may
genuinely not offer Sanskrit next year — but a clone that quietly drops three
subjects looks identical to one that worked, and the school finds out when a
report card prints short. They come back by name in `skipped`, the dialog stays
open showing them, and a clone that resolved *nothing* raises rather than
returning an empty assessment.

### What was verified, and how

| Claim | How |
|---|---|
| Setup copied (2 subjects, 3 activities), nesting preserved and the parent maximum re-derived, calculation and pass/fail rules carried over | `0196`'s do-block, proved to reach its final assertion |
| **No marks copied**, and a published source produces a **draft** copy | same block |
| A duplicate name in one session is refused | same block |
| **Cross-session copy points at NEXT year's allocation**, not the old one, and lands in the right session | same block, against a purpose-built second session with a same-named class |
| A subject with no allocation next year is reported in `skipped` | same block |
| Cloning into a session with nothing to resolve against raises | same block |
| The Duplicate dialog, its year picker and the skipped-subjects panel | **not verified in the browser** — Supabase auth began rejecting this session's repeated sign-ins. The account is provably unchanged (`last_sign_in_at`/`updated_at` still stamped at the last success), so this is throttling that clears; `seed-demo.mjs` was deliberately NOT run, as it would rebuild the whole demo tenant |

### Still open

- **EG-9's setup wizard** (§63) — a guided path over screens that now all exist.
- **EG-5's component-level pass** — `min_pass_marks` still does not affect the verdict.
- **Drag-and-drop** (§33, §54) — the reorder RPC accepts it whenever it is built.


---

## 12. EX-9, as built (2026-08-28)

`0197` — §40's remaining statuses, and §25–§29's comparisons.

### The statuses, and the decision each one forces

Adding Medical / Malpractice / Not Applicable is one constraint, but each
silently answers an arithmetic question: **does it score a zero and stay in the
denominator (like `absent`), or come out of the denominator (like `exempt`)?**

- **medical — out.** A child in hospital did not decline to sit the paper.
  Marking them out of it and awarding nothing would fail them for being ill.
- **not_applicable — out.** The component does not apply to them at all.
- **malpractice — IN, scoring zero.** This is the one status that is a finding
  against the child rather than a circumstance. Taking the paper out of their
  total would make cheating on it strictly better than sitting it badly.

That rule is `exam_presence_scores_zero()` — one function, so the roll-up, the
report card and any future report cannot each decide separately. The entry
grid's live total mirrors it deliberately in `presenceScoresZero`, because the
only way a teacher would ever see the engine disagree with the screen is if the
two rules were written down separately. Every status round-trips through the
Excel template as its code, and imports back from either the code or the word.

### Comparison — §25 to §29

`vw_exam_class_comparison`, `vw_exam_section_comparison` and
`vw_exam_stream_comparison`, all grouped from one new de-duplicated base,
`vw_exam_student_result` — so they agree with the rank list and the pass/fail
summary by construction rather than being a second opinion about the same
children. A stream needs no new axis: `classes.stream_id` has meant "this class
is the Science stream" since 0015. All three are plugged into the existing
`/exams/reports` catalog rather than a new screen.

**A verdict is resolved against the school's own labels.** `result_status` is a
label, not a code — `exam_passfail_configs` lets a school call a failure "Not
promoted". Counting failures with `result_status ilike 'fail%'` would work for
the default and silently report **zero failures** for any school that renamed
it: the worst kind of wrong, because the number still looks plausible. The
config that produced the label is asked instead, and Compartment stays neither a
pass nor a fail, because it is the third outcome a school configured on purpose.

### A pre-existing bug this work proved

**`vw_exam_rank_list` double-counts children in a class where some have no
section.** Its scope is `distinct (exam, class, section)` from `exam_marks`, and
`students.section_id` is nullable — so such a class produces both a
`(class, section A)` scope row and a `(class, null)` one, and
`exam_results(exam, class, null)` returns the whole class, section A included.
`0197`'s do-block constructs exactly that case and **asserts the double count
happens**, then asserts the new comparison base removes it.

This is not introduced here: it affects the existing **Rank List** and
**Pass/Fail Summary** reports today, inflating student counts and skewing their
averages. It is left unfixed on purpose — the fix changes whether ranking is
class-scoped or section-scoped, which is a product decision (`exam_rank_configs.scope`
already has an opinion) and not something to change quietly inside an
analytics migration.

### EG-7 bulk PDF — not built

There is no zip library in `package.json` (`jszip`, `archiver`, `adm-zip` are
all absent), so generating a class's report cards as one archive means adding a
dependency. That is a call for the repo's owner, not something to slip into an
examination migration.

### What was verified, and how

| Claim | How |
|---|---|
| `medical` and `not_applicable` leave the denominator; `malpractice` scores zero and stays in it | `0197`'s do-block, through the real roll-up, proved to reach its final assertion |
| 0194's conversion arithmetic still gives 24 of 30 after the scorer was rewritten again | same block |
| A nonsense status is still refused | same block |
| **The rank list double-counts, and the comparison base does not** | same block, against a purpose-built class with one unsectioned child |
| The class comparison counts the whole roll exactly once | same block |
| **A failure labelled "Not promoted" is still counted as a failure** | same block |
| All of the above **through a signed-in administrator**, not as the owner | `set_config('request.jwt.claims', …)` — 0040's trick, so the views were proved through the same gate a screen uses |
| The three comparison reports rendering in `/exams/reports` | **not verified in the browser** — Supabase auth is refusing every seeded account (see below) |

### On the auth failures

Sign-in began failing partway through this work. It is **not** a broken account:
`admin@demo.school`'s `last_sign_in_at` and `updated_at` are both still stamped
at the last success and have not moved, and `teacher@demo.school` fails
identically and instantly — so it is the auth endpoint rejecting every account
after this session's ~25 programmatic sign-ins, not credentials.
`scripts/seed-demo.mjs` was deliberately NOT run: it rebuilds the entire demo
tenant, which would destroy data to "fix" something that is not broken.
