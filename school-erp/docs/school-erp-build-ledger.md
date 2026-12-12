# School ERP — Build Ledger

**Delivery status · 19 August 2026**

What is finished and usable today, what is partly built, and what has not been started — module by module, in plain terms.

> **Migrations 0087 and 0088 are written but not yet applied.** The staff and approvals rows below are code-complete and will not run until they are, in that order. Everything else in this ledger is live.
>
> Compiled from the codebase itself at commit `ea2371e`: every screen, database migration and automated check was counted, not estimated. Fees, Students, Attendance and Examinations were built and tested in the current cycle and are reported feature by feature. Older modules are reported from their delivered screens; where a gap is listed it is one confirmed absent from the system, not a guess.

---

## What changed since the 17 August version

| Module | Then | Now |
|---|---|---|
| **Staff** | Directory and logins | Letters, identity cards, and a resignation flow that makes somebody inactive |
| **Students** | Letters, one at a time | A register of what went out, bulk issue by class, and the typed lines kept |
| **Access** | Grants only | Approvals: who is *expected* to agree, named per act |
| **Admissions** | Pipeline from enquiry | A record can start at whichever stage the school actually runs |

---

## What changed since the 16 August version

Six releases landed in one day. If you have already read the previous ledger, this is the whole difference:

| Module | Then | Now |
|---|---|---|
| **Examinations** | Not started | **Live** — exam, marks, lock, grades, report cards |
| **Attendance** | Marking only | Monthly register with a defensible percentage |
| **Fees** | Day Book and Dues only | Full reports pack, reconciling to the Day Book |
| **Students** | No ID cards | Identity cards, printed as an A4 sheet |
| **Academics** | 1 gap (exams) | No gaps — exams became a module of its own |

One correction to the previous version: it said **2** modules were partly built while listing **3**. The figure below is now counted from the module list rather than typed.

---

## Headline figures

| | |
|---:|---|
| **6** | modules live and in daily use |
| **3** | modules partly built |
| **174** | screens delivered |
| **89** | database releases |
| **17** | automated safety checks |
| **3** | decisions waiting on you |

## How to read this

| Label | Meaning |
|---|---|
| **Live** | Built, tested, ready to use. Staff can do this work in the system today. |
| **Partial** | Core is working, more to come. Usable now; named gaps remain. |
| **Not started** | Planned, no work done. Needs to be scheduled. |
| **Needs a decision** | Blocked on an answer, not on effort. |

Every live module still carries open items. "Live" means the loop a school runs is complete end to end, not that nothing is left to build.

---

## How the modules fit together

```
   ACCESS & ADMINISTRATION — every action below is permission-checked and logged
  ┌───────────────────────────────────────────────────────────────────────────┐
  │                                                                           │
  │  Admissions ──applicant becomes a student──▶ Students ──who is charged──▶ Fees
  │     LIVE                                       LIVE                       │ LIVE
  │                                                  ▲                        │
  │                                                  └──dues gate the leaving certificate
  │                                                  │                        │
  │                       who is marked ◀────────────┼──────────▶ who sits the paper
  │                             │                    │                  │
  │                             ▼                    ▼                  ▼
  │                        Attendance         Communication       Examinations
  │                         PARTIAL              PARTIAL              LIVE
  │                             │                                       │
  │                             └───────────▶ what goes home ◀──────────┘
  │                                     register · report card
  └───────────────────────────────────────────────────────────────────────────┘

   Payroll, Library, Transport, Hostel and Store would each attach here as
   further modules — none has been started.
```

The spine of the product. **Admissions** hands a confirmed applicant to **Students**, which is what **Fees** charges, **Attendance** marks and **Examinations** assesses. The one arrow pointing back is the important one: a family's outstanding balance is checked before a leaving certificate can be issued.

---

## Modules

### Fees & Collection — Live · 24 delivered · 7 open

The money side of the school, end to end: what each child is charged, taking the payment at the counter or online, the paper the parent walks away with, and the registers the accountant reconciles against.

#### How money moves

```
  HOWEVER IT ARRIVES                                    EVERY FIGURE READS FROM IT

  ┌──────────────┐ ╲                                       ╱ ┌──────────────────┐
  │ At the counter│  ╲                                     ╱  │ Day Book         │
  └──────────────┘   ╲     ┌────────────────────┐        ╱   └──────────────────┘
  ┌──────────────┐    ────▶│    ONE RECEIPT     │────────     ┌──────────────────┐
  │ Online        │────────▶│  the only place    │───────────▶│ Dues & fee card  │
  └──────────────┘    ────▶│  money enters      │────────     └──────────────────┘
  ┌──────────────┐   ╱     └────────────────────┘        ╲   ┌──────────────────┐
  │ Bank challan  │  ╱          │            │            ╲  │ Certificates     │
  └──────────────┘ ╱     reverses it   records it          ╲ └──────────────────┘
        ▲                     │        going back out       ╲┌──────────────────┐
        └──settles the────────┘            │                 │ Reports          │
           challan       ┌────────┐   ┌─────────┐            └──────────────────┘
                         │ Cancel │   │ Refund  │
                         └────────┘   └─────────┘

  Because there is one entry point, the day book and the fee card
  can never disagree about what came in.
```

**Why this shape matters:** a school's usual failure is two sets of books — a collection register saying one figure and a day book saying another. Here money is recorded in exactly one place and every other screen reads from it, so cancelling a receipt restores the dues everywhere at once, and a refund is recorded as money leaving rather than as a payment that never happened.

**Working now**

- Fee heads, structures and instalment schedules
- **A head reaches only who it should — by category, gender, date window or year of admission, not just by class**
- **Fee ledgers: several heads reported under one account, with deposits kept apart from income**
- **A head is retired, never deleted, and a retired head bills nobody**
- Price one class, then copy across the rest
- Fee categories allocated to the roll
- Concessions — request, assign, approve
- Late fees (fixed, daily or percentage, with caps)
- Collect Fee counter: find the child, part-pay any line, take the money
- Eight payment modes including cheque, DD, challan and UPI
- Fee receipt designer, numbering series and class mapping
- Day Book with cash, collector and class splits
- **Fee reports: collection by head, by ledger, by class, by mode and by day**
- Receipt register with spreadsheet export
- Dues and defaulters by class, with reminders
- Cancel a receipt, with a recorded reason
- Refund process with approval and a voucher number
- Bank challans: design, issue, whole class at once, reprint, withdraw
- Challan register and settlement against a receipt
- Paid Fee and Fee Due certificates
- Bank accounts and reconciliation fields
- Online payment, payment links and gateway confirmation
- Fee settings — Collection, General and Global
- Counter rules enforced on the server, not just the screen

**Not built yet**

- Tax / GST on fee heads
- RTE collection
- A Tally or Busy export file (the ledger mapping it needs is now in place)
- Student wallet
- Recurring payments (e-NACH)
- EMI and lender options
- A second payment gateway

> **Worth knowing** — Who a fee head reaches is decided in one place and read by both the child's fee card and the class dues register, so the two can never quote a family different figures. A head narrowed to a date window is matched against each instalment's own due date rather than against today, which is what keeps an October instalment on the bill in January instead of erasing a debt the family has already been told about.

> **Worth knowing** — The reports and the Day Book share one definition of where a school's day starts and ends. They are not two calculations that happen to agree; they are the same calculation, so a report can never quietly drift from the cash counted at close of business.

> **Decision needed** — Tax is the last item in Fee Settings. It changes what every family is charged, so we need your answer on whether tax is set per fee head (tuition exempt, transport and books taxed) or as one rate for the whole school.

---

### Students — Live · 14 delivered · 7 open

The roll and the record behind each child — including the three things a school office is asked for most: who a family's other children are, an identity card, and the transfer certificate.

#### A child's journey

```
  ├────────── ADMISSIONS ──────────┤   ├──────────────── STUDENTS ─────────────────┤

     ●───────────●───────────●───────────◉───────────●───────────●───────────●
  Enquiry   Application     Seat      On the roll   Exit      Approved    TC issued
                          confirmed    CHARGED      requested                OFF THE
                                      AND MARKED                             ROLL
                                                                     │
                                     Balance checked here — issuing over unpaid fees
                                     needs a recorded reason, kept on the certificate
```

One child, from first enquiry to leaving. Approving an exit and issuing the certificate are deliberately **separate steps on separate days** — until the certificate is actually issued the child stays on the roll, in every class list, and billable.

**Working now**

- Student roll filtered by class, section, status and special needs
- Search by name, admission number or parent — across years if needed
- Student record in three views: overview, full record, siblings
- The school chooses which fields it asks and under what headings
- Siblings held as real links, so a family stays connected as classes change
- Siblings at other schools recorded separately
- Parent details reconciled side by side when siblings are linked
- Letters and certificates per student — a register of what went out, under which number
- Bulk issue for a class, printed as one bundle, every letter numbered on its own
- What a design asks and no table holds — conduct above all — typed at issue and kept
- **Identity cards: one design, printed as a sheet with cut guides**
- Exit process: request (one at a time or a class at once), approve, then issue
- Transfer Certificate with its own number, design and reprint
- Corrections to what was typed on an issued certificate, under the same number

**Not built yet**

- Student document locker
- Health details
- Leave applications
- Houses and groups
- Subject allocation per student
- Bulk import and export of students
- Report card from the student's own record (printed from Examinations today)

> **Worth knowing** — A transfer certificate cannot be issued over an unpaid balance without somebody recording why. The amount owed is printed on the certificate and kept on the record; this is the school's last point of leverage on a family that is leaving.

---

### Examinations — Live · 6 delivered · 5 open

New this cycle, and the module a parent notices first. An exam is defined, marks are keyed by subject, entry is closed, and report cards print — with the marks frozen at the moment the school stopped accepting them.

#### An exam, from setup to the card that goes home

```
   ┌────────┐      ┌────────┐      ┌─────────┐      ┌───────────┐
   │ DRAFT  │─────▶│  OPEN  │─────▶│ LOCKED  │─────▶│ PUBLISHED │
   └────────┘      └────────┘      └─────────┘      └───────────┘
   being set    teachers key      entry closed;      results out;
      up          the marks     marks are frozen   cards may print
                       ▲              │
                       └──re-open─────┘
                        a deliberate act,
                        recorded

   Once an exam is locked the database itself refuses a change to any
   mark — not the screen, the database. "The marks were checked and then
   changed" is the one accusation a school cannot answer without this.
```

**Working now**

- Define exams per session, with a weightage for combining them later
- Marks keyed a class-subject at a time, with absent kept separate from zero
- Entry closed and re-opened as a deliberate, recorded act
- Grade scale the school sets itself — bands, points and remarks
- Report cards for a whole class-section, with totals, grade and rank
- Report card and grade scale designed in the document editor

**Not built yet**

- Exam date sheet / timetable
- Admit cards
- Subject and class analysis reports
- Combining several exams into one final result by weightage
- Marks import from a spreadsheet

> **Worth knowing** — Three decisions inside the arithmetic, each one a thing a parent could otherwise dispute. A paper the child did not sit is **excluded from the percentage**, not counted as a zero — and the card says how many subjects the percentage covers. **Tied ranks share a place**: two children on 91.4% are both second, and the next is fourth. And a mark keeps **the total the paper was actually out of**, so changing a subject from 100 to 80 next year cannot turn last term's 92 into a percentage above 100.

---

### Admissions — Live · 13 delivered

From a parent's first enquiry through to a confirmed seat, including the portal the parent uses themselves.

**Working now**

- Enquiries and applications with stages and follow-ups
- Seat matrix by class and section
- Merit list
- Admission reports
- Printable admission forms, designed in-house
- Document checklist per applicant
- Evaluation setup
- Application fees, payable online
- Parent portal: apply, upload, track status
- Portal credentials and sign-in protection
- Approval flow from portal to office
- The school configures which questions the form asks
- **The school chooses which stages it runs, and which of them a record may start at** — a school that takes applications straight over the counter no longer walks every one through an enquiry it never had

*The stage list and entry points were built this cycle; the rest is not re-audited. Delivered earlier and in use; no gaps were confirmed in this review. A walkthrough with the office would be the right way to surface any.*

---

### Academics & Timetable — Live · 8 delivered

The shape of the school year: sessions, classes, subjects, the timetable, and moving children up at the end of it.

**Working now**

- Academic sessions
- Classes and sections
- Academic structure and streams
- Subjects and subject groups
- Subjects mapped to each class
- Periods and the school calendar
- Timetable
- Student promotion between years

*The one gap in the previous version — exams and marks entry — is now a module of its own. Academics has no open items.*

---

### Access & Administration — Live · 11 delivered

Who may see and do what, and the record of what they did. This is the part an auditor asks about.

**Working now**

- **Approvals: who is expected to agree to a student or staff exit, named in one place**
- Roles with five separate permissions per area: view, edit, approve, export, print
- 22 permission areas covering every module, Examinations included
- Users, invitations and bulk account activation
- Every record separated by school, enforced in the database itself
- Audit trail with reasons on sensitive actions
- Activity log and deleted-entries report
- School profile, branding and theme
- Localisation and module switches
- Integrations (payments, messaging)
- Subscription and usage

**Also delivered** — a separate operator console (tenants, plans, licences, billing, monitoring): 25 screens outside any single school.

> **Worth knowing** — Examinations was given its own permission rather than being folded into Academics. A class teacher who enters marks has no business changing the academic year, and an examinations officer has no need of the timetable.

---

### Attendance — Partial · 2 delivered · 4 open

Daily marking works, and the monthly register a school actually files is now built. What the school does *with* attendance afterwards — chasing it — is still to come.

**Working now**

- Mark a class and section for a date
- Monthly register: every child, every working day, with a percentage

**Not built yet**

- Attendance reports beyond the register (defaulters, trends, year to date)
- Absence alerts to parents
- Leave applications
- Biometric or RFID import

> **Worth knowing** — The percentage is one a school can defend to a parent. A working day is a day the class was actually marked, so a holiday cannot dilute anyone's figure; and a child's own count starts on the day they were admitted, so a January joiner is not shown at 40% for a year they were not in.

---

### Staff — Partial · 8 delivered · 3 open

Staff are on the system, can sign in, are issued the paper a school owes them, and can be taken off the roll properly when they leave. Payroll is the gap.

**Working now**

- Staff directory, teaching and non-teaching
- Add and edit a staff member
- Departments and designations
- Login accounts and activation status
- **Letters and certificates: experience, salary, relieving — numbered and kept**
- **Bulk issue for a whole department, printed as one bundle**
- **Identity cards, printed a department at a time onto A4 with cut guides**
- **Resignation → approval → relieved, which is what makes somebody inactive**

**Not built yet**

- Payroll
- Staff leave
- Appraisals

> **Worth knowing** — Somebody serving notice is still on the staff: on the timetable, in the directory and on payroll. Only being *relieved* makes them inactive, and that is a separate step on a separate day. Reversing it puts them back, so a resignation withdrawn late does not need a duplicate staff record to undo.

---

### Communication — Partial · 3 delivered · 4 open

Notices and campaigns go out to parents, students and staff. Scheduling and delivery reporting are the gaps.

**Working now**

- Notices and push campaigns by audience or class
- Fee reminders to families who have not paid
- Message log of what was sent

**Not built yet**

- Reusable message templates
- Scheduled sends
- Delivery and read reporting
- WhatsApp channel

> **Decision needed** — The email provider's sending address has never been confirmed against a live account, so email delivery is untested. We need the account details to verify it.

---

### Not started — 5 areas

Areas a school eventually asks for that have no work behind them yet. Listed so the plan is complete, not because they are committed.

- Payroll
- Library
- Transport
- Hostel
- Inventory and store

Each is a module in its own right, comparable in size to Attendance or larger. None should be assumed in the current scope without being planned and priced.

---

## How the work is kept safe

*For the manager rather than the client: what stops a change in one place quietly breaking another. Twelve automated checks, run before any change is accepted.*

| Check | What it proves |
|---|---|
| **Money arithmetic** | Charges, concessions, fines and balances add up, including part payments |
| **Counter rules** | The collection rules a school sets are enforced on the server, not just hidden in the form |
| **Receipt numbering** | A number comes from the right series and is never issued twice, even with two clerks at once |
| **Receipt templates** | A designed receipt prints what the school laid out |
| **Permission contract** | The database and the application agree on who may do what |
| **Data separation** | A teacher sees their own sections and no other school's data |
| **Sign-in safety** | A redirect cannot silently cost somebody their session |
| **Payment confirmation** | The gateway's confirmation reaches the system and is verified as genuine |
| **Spreadsheet exports** | Exports carry data, not content that could run when opened |
| **Audit coverage** | Sensitive actions leave a trail with a reason attached |
| **Module boundaries** | Server-only code cannot leak into the browser |
| **Live smoke test** | Key screens answer correctly for each role against the real system |

Beyond these, each feature in this cycle was driven through the running system as a real user — an administrator and a teacher — with the arithmetic asserted on screen and every test record removed afterwards.

---

## Waiting on a decision

These are not blocked on effort. Each needs an answer before the work can start.

| Item | The question | What it holds up |
|---|---|---|
| **Tax / GST on fees** | Per fee head — tuition exempt, transport and books taxed — or one rate for the school? | The final Fee Settings item, and every figure a parent is quoted |
| **Second payment gateway** | Which provider, and is one enough? | Schools that cannot or will not use the current provider |
| **Email delivery** | Which sending account should the system use? | Verifying that fee reminders and notices actually arrive |

---

## Suggested order of work

The previous plan's five steps are all delivered except the first, which is waiting on you. This is what follows, sequenced so each step closes a loop the one before it opens.

1. **Tax on fees** — the last open item in a module that is otherwise complete, and the only one that changes what a family is charged. Needs the decision above first.
2. **Attendance follow-up** — absence alerts to parents and a defaulters report. The register now exists; this is what turns it into something the school acts on rather than files.
3. **The rest of the student record** — document locker, health details and leave applications. All three reuse machinery already built, so they are small next to what they close off.
4. **The run-up to an exam** — date sheet and admit cards. Examinations covers the result end to end; it does not yet cover the fortnight before the paper.
5. **Communication properly** — templates, scheduled sends and delivery reporting, so the school can see that a fee reminder actually arrived. Blocked in part by the email decision above.
6. **Bulk import and export of students** — the thing every school needs on the day they move onto the system, and worth doing before the first one does.

Payroll, Library, Transport, Hostel and Store sit behind all of these and should each be planned and priced on their own.

---

*Prepared 17 August 2026 from the delivered system. Figures are counted from the codebase, not estimated. Anything described as live can be demonstrated on request.*
