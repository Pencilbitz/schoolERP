# D7 — Application Wizard

> Twelve steps. Used by staff (`/admission/applications/[id]/edit`) and by applicants
> (`/portal/[id]/form`) — **the same wizard**, with fields and steps resolved differently by role.
> One implementation, two audiences, because two implementations diverge within a release.

---

## 7.1 The design problem

A twelve-step form is a wall. Roughly 40% of the fields below are optional for most schools, and the
steps a given school needs vary — a day school has no hostel step, a primary school has no academic
history worth collecting.

Three decisions handle this:

1. **Steps are configurable.** `wizard_steps` is data, keyed to the pipeline. A school turns off
   Hostel and it disappears — not greys out, disappears, with the stepper renumbering.
2. **Fields declare visibility conditions.** "Bus route" appears only when "Transport required" is
   yes. Conditional fields are the difference between a form of 140 fields and a form that asks 60.
3. **Nothing is ever lost.** Autosave per step on blur, plus an explicit draft state, plus resume
   from any device. An applicant abandoning at step 8 on a phone resumes at step 8 on a laptop.

**The counter-design that was rejected:** a single long scrolling form. It tests better for short
forms and worse for this one — a parent cannot tell how much is left, cannot resume mid-way, and
validation errors 900 px above the fold are invisible.

---

## 7.2 Layout

```
┌──────────────────────────────────────────────────────────────────────────────────┐
│ ← Application · APP-0142            Draft · saved 14:32   [Save & exit] [Next ▸] │
├──────────────────────┬───────────────────────────────────────────────────────────┤
│  ●  1 Basic details  │  STEP 4 — PREVIOUS SCHOOL                                 │
│  ●  2 Parents        │  ───────────────────────────────────────────────────────  │
│  ●  3 Guardian       │                                                           │
│  ◐  4 Previous school│  Has the child attended school before?                    │
│  ○  5 Academic       │  ( ) No, this is the first school                         │
│  ○  6 Medical        │  (•) Yes                                                  │
│  ○  7 Transport      │                                                           │
│  ○  8 Hostel         │  School name *          [ Little Scholars, Pune        ]  │
│  ○  9 Siblings       │  Board *                [ CBSE                       ▾ ]  │
│  ○ 10 Documents      │  Medium                 [ English                    ▾ ]  │
│  ○ 11 Review         │  Last class attended *  [ Senior KG                  ▾ ]  │
│  ○ 12 Submit         │  From                   [ Jun 2024 ]  To  [ Mar 2026 ]    │
│                      │  City                   [ Pune                        ]   │
│  ──────────────────  │  Reason for leaving     [ Relocation                  ]   │
│  62% complete        │                                                           │
│  ▰▰▰▰▰▰▰▱▱▱▱▱        │  ⓘ A transfer certificate from this school will be        │
│                      │    required at document upload.                           │
│  2 fields need       │                                                           │
│  attention  ▸        │                        [◂ Back]  [Save draft]  [Next ▸]   │
└──────────────────────┴───────────────────────────────────────────────────────────┘
```

**Four things the layout does deliberately:**

- **The stepper is navigation, not decoration.** Any visited step is clickable; unvisited steps are
  not, which prevents skipping a step whose data step 6 depends on.
- **The save state is always visible** (`Draft · saved 14:32`). A parent filling a form on patchy 3G
  must never wonder.
- **Conditional consequences are stated where the choice is made** — declaring a previous school
  tells you *now* that a TC will be needed, rather than at step 10 when it is a surprise.
- **"2 fields need attention"** is a persistent, clickable summary across all steps, not a per-step
  surprise at submit.

---

## 7.3 The twelve steps

`R` = required · `C` = conditional · `O` = optional. Every field is overridable per tenant unless
marked **fixed** (fixed = the data model or a downstream module depends on it).

### Step 1 — Basic details

| Field | Type | Req | Validation |
|---|---|:--:|---|
| First name **fixed** | text | R | 2–60, letters/spaces/`.`/`'`/`-` |
| Middle name | text | O | ≤ 60 |
| Last name | text | C | Required if tenant policy demands a surname |
| Date of birth **fixed** | date | R | Must satisfy the age rule for the class + session (§11.1); shows computed age as of the cut-off date |
| Gender **fixed** | select | R | Tenant vocabulary |
| Blood group | select | O | 8 groups |
| Nationality | select | O | Default from tenant |
| Mother tongue | select | O | |
| Religion / category | select | C | Required when a reservation quota is claimed |
| Aadhaar / govt ID | text | C | Masked in the UI; DPDP consent required; **never logged or exported** |
| Class applied for **fixed** | select | R | Only classes with `admission_open` and a live seat model |
| Academic session **fixed** | select | R | Defaults to the admission-enabled session |
| Quota claimed | select | R | Only quotas with seats configured; drives §11 eligibility |
| Photograph | file | C | ≤ 2 MB; required at submit if tenant policy says so |
| Source | select | C | Staff-only field; hidden in the portal |

**Live feedback on this step:** the age check runs as soon as DOB and class are both set, showing
*"6 years 4 months as of 1 Jun 2026 — within the 5y10m–7y0m band for Grade I ✓"*. Discovering an age
problem at step 12 wastes twenty minutes of a parent's evening.

### Step 2 — Parent details

Father and mother blocks, symmetric. Per parent: name (R for at least one), relationship,
occupation, designation, organisation, annual income (C — required for RTE/EWS quota), qualification,
mobile (R for at least one, +91 format, OTP-verified in the portal), alternate mobile, email,
Aadhaar (C), photograph (O).

Plus: **primary contact** (R — which parent receives every notification), marital status of parents
(O, drives the guardian step), and address — permanent and current, with a *"same as permanent"*
toggle that is checked by default because it is true 85% of the time.

### Step 3 — Guardian

Shown when the primary contact is neither parent, when parents are separated/deceased, or when the
tenant always requires one. Fields: name, relationship, mobile, email, occupation, address, and
**"authorised for pickup"** — which the SIS and gate security consume later.

### Step 4 — Previous school

Conditional on "attended school before". School name, board, medium, last class attended, from/to
dates, city, reason for leaving, TC number and date (C).

**Cross-validation:** last class attended must be plausible against the class applied for. Applying
to Grade I having last attended Grade IV is flagged — not blocked, because repeats and transfers
happen, but a school should be asked to confirm.

### Step 5 — Academic history

Rows of previous results: year, class, board, percentage/grade, school, subjects (C). Configurable
by class — a nursery application does not ask.

Marks captured here feed the merit composite (`11-business-rules.md` §11.6) when the tenant weights
prior academics.

### Step 6 — Medical information

Blood group (mirrors step 1), height/weight (O), allergies, chronic conditions, medications,
disabilities, special needs, vaccination status and certificate, doctor name and phone, emergency
contact (R — and **must differ from the primary contact**, because an emergency contact that is the
same unreachable phone is not an emergency contact).

**DPDP note:** medical data is sensitive personal data. It is stored encrypted at rest, excluded
from every export except the explicit medical report, never rendered in a list view, and access to
it is read-audited (IAM M15 FR-8).

### Step 7 — Transport requirement

Required? If yes: pickup area, nearest stop (from the transport master when it exists; free text
until then), drop = pickup toggle, one-way/two-way, special instructions.

**Honest state:** until the Transport module exists, this captures a *requirement* and emits it on
admission (ADR-A12). The review step says so: *"Transport requirement recorded. Route allocation
happens after admission."*

### Step 8 — Hostel requirement

Required? If yes: type (boys/girls), room preference, dietary requirement, local guardian (R for
hostellers — name, relation, phone, address). Same honest state as transport.

### Step 9 — Siblings

Existing students in the school (searched, linked — not typed) plus siblings elsewhere. Linking an
existing student **auto-fills parent details and address from that record**, which is the single
biggest data-entry saving in the whole form, and sets the sibling-quota eligibility flag (§11.4).

### Step 10 — Document upload

The checklist for the class applied for, split into mandatory and optional, each with accepted
formats, max size, a sample/example link, and per-document status. Multi-file per document where
configured (a report card is often three pages photographed separately).

**Blocked on F4.** Until file storage exists the step captures the checklist and the physical
submission state, and says so rather than presenting an upload control that cannot work.

### Step 11 — Review

Every step rendered read-only with an inline `Edit` per section, jumping back with the field
focused. Validation summary at the top, grouped by step. Fee summary if an application fee applies.
Declarations and consents — each an individually-recorded checkbox with a timestamp:

- information is true and complete
- school rules accepted
- **DPDP consent** for processing personal and sensitive data
- consent to be contacted (email/SMS/WhatsApp — separately, per channel)
- photograph/media consent (separately — parents refuse this one specifically)

### Step 12 — Submit

Final confirmation, application number issued, next steps stated plainly (*"Documents will be
verified within 3 working days. You will receive an SMS."*), payment initiation if an application
fee is due, receipt, and a portal link.

**On submit:** duplicate detection runs (§2.7), the stage transition fires, the acknowledgement goes
out, and the record becomes read-only except through the amendment path (§7.8).

---

## 7.4 Validation strategy

| Layer | When | Purpose |
|---|---|---|
| Field | On blur | Format, length, pattern. Immediate and local |
| Cross-field | On blur of the second field | "Current = permanent", "to date after from date", "emergency ≠ primary contact" |
| Step | On Next | Everything required for that step |
| Rule engine | On Next, for steps 1, 2, 9 | Age band, quota eligibility, income ceiling, sibling verification (§11) |
| Cross-step | On Review | Class vs last class attended, sibling class overlap, transport stop vs address city |
| Server | On save and on submit | The same Zod schema. Client validation is convenience; the server is the authority |
| Duplicate | On submit | §2.7 |

**Three rules about how errors behave:**

`Next` is never disabled — it validates and *reveals*. A disabled button with no explanation is the
most common and most frustrating wizard failure; the user cannot tell what is wrong.

**Draft saves bypass validation entirely.** A half-typed phone number must save. Only `Next` and
`Submit` validate. A form that refuses to save incomplete work is a form that loses work.

**Errors are sentences with a fix**: *"Aarav will be 5 years 2 months on 1 June 2026. Grade I needs
5 years 10 months. Apply for UKG instead, or request an age relaxation."* — with both actions as
buttons. Not "Invalid date of birth".

---

## 7.5 Autosave and drafts

| Behaviour | Detail |
|---|---|
| Trigger | Field blur (debounced 800 ms), step change, every 30 s while dirty, on tab hide |
| Payload | The dirty step only, not the whole form |
| Conflict | Version counter; a second device editing the same draft gets *"This application was updated on another device. [Reload] [Keep mine]"* |
| Offline | Queued in IndexedDB, flushed on reconnect, with a visible `Offline — saved locally` badge |
| Draft lifetime | 90 days, configurable; reminder at day 7 and day 30 (F5) |
| Resume | From any device, at the furthest step reached |
| Staff resume | A counsellor can open and complete an applicant's draft, recorded as `edited_on_behalf` |
| Draft visibility | Drafts appear in `/admission/applications?status=draft` so staff can chase abandonment — the highest-yield follow-up list in the module |

**Draft ≠ submitted.** A draft holds no seat, triggers no SLA, and appears in no funnel stage beyond
`enquiry`. Counting drafts as applications is how admission dashboards start lying.

---

## 7.6 Progress and completion

Progress is **weighted by required fields remaining**, not by step count — a step with one optional
field and a step with fourteen required ones are not equal thirds of the work. The bar shows
`62% complete` with `2 fields need attention` as a separate, clickable indicator so a parent can jump
straight to what is blocking submission.

Per-step state: `○` untouched · `◐` in progress · `●` complete · `⚠` has errors · `—` not applicable
(a step switched off by configuration or by a conditional answer).

---

## 7.7 Staff vs applicant differences

| | Staff | Applicant |
|---|---|---|
| Steps shown | All configured | All configured minus staff-only |
| Staff-only fields | Source, internal notes, quota override, fee waiver | Hidden — not disabled |
| Validation | Rule violations warn and can be overridden **with a reason and an approval route** | Rule violations block |
| Save | Immediate | Autosave + explicit |
| Submit | Can submit incomplete with a documented reason (walk-in reality: the parent is at the desk without the TC) | Must be complete |
| Documents | Can mark "physically submitted" without a file | Must upload |
| Duplicates | Sees candidates and may override | Sees "we may already have your details — contact us" |
| Audit | Every field change recorded with actor | Recorded as applicant |

**The override path is what keeps the system honest.** A front-desk clerk facing a parent with an
incomplete file will find a way around a rigid system — usually by entering fake data. Giving them a
documented override with a reason and an approval means the record reflects reality.

---

## 7.8 Amendment after submit

A submitted application is read-only. Changes go through an amendment:

1. Applicant or staff requests a change, giving a reason.
2. Changes to **non-critical** fields (phone, address, transport) apply immediately, audited.
3. Changes to **critical** fields — name, DOB, gender, class applied, quota — require approval,
   because each of them can invalidate an age check, a quota claim or a seat.
4. Approved amendments re-run the affected rules. If the record now fails a rule it previously
   passed, it is **flagged for a human**, never auto-rejected (EC-9).
5. If documents were already verified and an amendment contradicts one, that document returns to
   `under_review` — not `rejected`, because the document may be right and the form wrong.

---

## 7.9 Wizard configuration

```
wizard_step   (pipeline_id, key, label, order, is_enabled, applies_to_classes[],
               condition, help_text)
wizard_field  (step_key, field_key, label, type, requirement, order, options,
               validation, visibility_condition, help_text, is_pii, is_sensitive,
               staff_only, maps_to)
```

`maps_to` is the load-bearing column: it says whether a field lands in a real column
(`students.first_name`), in `details` JSONB, or in `custom_fields`. Without it, a configurable form
either cannot populate the student record or forces every field into JSON — and JSON is where
reporting goes to die.

`requirement` is `required | optional | conditional | hidden` and is resolvable per class, so Grade
XI can demand academic history that Nursery does not.

---

## 7.10 Edge cases

| # | Case | Behaviour |
|---:|---|---|
| EC-1 | Session closes mid-draft | Draft preserved; submit blocked with *"Admissions for 2026-27 closed on 31 Mar. [Apply for 2027-28]"* carrying the data forward |
| EC-2 | Class fills while the draft is open | Submission allowed; the record goes straight to the waiting list, and the review step says so before submit |
| EC-3 | Two siblings, same parent | Second application prefills everything but the child; the parent enters four fields |
| EC-4 | DOB changed after documents verified | Birth certificate returns to `under_review`; age rule re-runs; flagged if it now fails |
| EC-5 | Portal session expires mid-step | Draft already saved; re-auth returns to the same step and field |
| EC-6 | Upload fails at 90% | Per-file retry, other files unaffected, step not lost |
| EC-7 | Quota selected with no seats left | Allowed with a warning: *"No RTE seats remain. You will be placed on the waiting list at position 7."* Honest beats blocking |
| EC-8 | Parent has no email | Phone becomes the identity; email fields become optional tenant-wide via a policy switch |
| EC-9 | Applicant is a transfer with no TC yet | Document marked `promised` with a date; admission may proceed to offer but not to `completed` |
| EC-10 | Staff submits with the age rule overridden | Approval route fires (§2.9); the record cannot leave `verification` until approved |
| EC-11 | Photograph rejected by the image check | Inline: *"Face not detected. Use a passport-style photo."* with an example |
| EC-12 | Wizard reconfigured mid-draft | The draft keeps its step set (pinned like the pipeline version); a banner offers to move to the current one |
| EC-13 | Applicant enters an Aadhaar already on another record | Duplicate score 60+ → blocked, with a contact route. Never silently merged |
| EC-14 | Browser autofill fills the parent's name into the child's | Nothing technical prevents it; the review step exists to catch it, and name-equals-parent-name warns |
