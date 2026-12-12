# Running-school seed

Fills one tenant (DEMOSCH01 by default) so it reads like a school that has been
open for two academic years: **2025-2026 run to completion**, and **2026-2027
running up to 31 Oct 2026** (`AS_OF` in `lib.mjs`). Written 2026-11-02.

```bash
node scripts/seed-running-school/run-all.mjs              # every stage, in order
SCHOOL=DEMOSCH02 node scripts/seed-running-school/run-all.mjs
node scripts/seed-running-school/30-exams.mjs             # one stage
```

Every stage checks what is already there and only writes what is missing, so a
run that stopped half-way is finished by running it again, and a second full run
writes nothing. The database is the only hand-off between stages.

| Stage | What it builds |
| --- | --- |
| `00-core` | both years, 49 staff + logins, role grants, classes/sections/subjects/teacher mappings, ~360 children, guardians, holidays, mid-year TCs and Grade 10 pass-outs, **the 2025-26 → 2026-27 promotion through `promote_students()`**, new admissions, timetable |
| `10-attendance` | daily student register, student leave, rollup, a gate terminal |
| `20-fees-transport` | fee setup per year (2026-27 carried forward with `carry_fee_setup_forward()`), receipts, dues, concessions, challans, online orders, refunds, fee certificates; buses, routes, stops, riders, trips, fuel, compliance |
| `30-exams` | grading scales, UT1/Half-Yearly/UT2/Annual, marks, approvals, publications, remarks |
| `40-hr-payroll` | shifts, leave setup + requests, staff attendance, monthly payroll Apr 2025 → Oct 2026, loans |
| `50-admissions-frontoffice` | 2026-27 admission funnel, front office, discipline, health, documents, certificates, siblings, staff-parent links |
| `60-communication` | notices, message history, chat, helpdesk, parent forms, parent-portal and staff-parent logins |
| `70-library-inventory` | library catalogue and circulation, stores, procurement, fixed assets |

## Logins (DEMOSCH01)

| Who | Email | Password |
| --- | --- | --- |
| Principal (Administrator) | `principal@demosch01.school` | `Demo@12345` |
| Teacher, class teacher Grade 5 A | `teacher@demosch01.school` | `Demo@12345` |
| Accountant | `accounts@demosch01.school` | `Demo@12345` |
| Front desk | `frontdesk@demosch01.school` | `Demo@12345` |
| Staff **and** parent (two doors) | `ayesha.siddiqui@`, `ramesh.hegde@`, `manoj.pandey@demosch01.school` | `Demo@12345` |
| Parents | `adm0137m@demosch01.parent.local` and 15 more (see `60-communication.mjs`) | `Parent@12345` |

These passwords are set when a stage **creates** the login. A re-run never
writes a password and never signs anybody out. It signs itself in with a
one-time link (`sessionFor` in `lib.mjs`) and ends only its own session. So a
principal, teacher or parent who is signed in on the app stays signed in while
stages run, and a password they changed stays changed. Never use a bare
`auth.signOut()` in a script. supabase-js defaults it to `global`, which ends
every session the login has, on every device.

## One prerequisite this seed cannot do for itself

`attendance`, `staff_attendance_days`, `student_attendance_punches` and
`message_log` are partitioned by month, and on this database the partitions
start in 2026. Creating them is DDL, and the `part` schema is not exposed to
PostgREST, so the 2025-26 register, staff attendance and older message history
are skipped until somebody with SQL access runs:

```sql
select part.ensure_month_partitions('attendance',                 '2025-04-01', '2026-10-31');
select part.ensure_month_partitions('staff_attendance_days',      '2025-04-01', '2026-10-31');
select part.ensure_month_partitions('student_attendance_punches', '2025-04-01', '2026-10-31');
select part.ensure_month_partitions('message_log',                '2025-04-01', '2026-10-31');
```

Then run `run-all.mjs` again; the stages fill exactly what they skipped.

## Nothing here sends anything

Guardian phones and emails are generated and may belong to real people. No stage
writes `message_outbox`, every alert rule is created switched off, library
notifications are off, and delivery history exists only as already-sent rows.
Pressing "send" or "notify families" in the app **will** really send.

## Product behaviour the data exposed

These are the app's, not the seed's — recorded so nobody "fixes" the data for them.

- Parents see only the current year: `iam.guardian_student_ids()` drops rows with `promoted = true`.
- Entering the parent door rewrites `profiles.role`, and `trg_profile_membership_sync` then removes that person's staff door.
- Attendance reports for a closed year list only non-promoted children (`loadRoll` filters `promoted = false`); exam rank lists only count `active` children, so pass-outs and leavers drop out of 2025-26 results.
- The /exams entry tracker counts grade-only subjects (pre-primary, Art/Music/PE) as unkeyed.
- `vw_exam_mark_sheet` and `vw_exam_term_result` fail with a permission error for every school.
- `fees_dashboard` takes ~5.5 s under RLS at ~2,500 receipts and can hit the 8 s timeout on a cold load, when the counter shows ₹0.
- The dues register (`loadClassDues`) does not net off refunds.
- "Recheck" on the family board pairs every promoted child with their own previous-year row.
- The library overdue sweep takes the first 25 overdue loans across all schools before checking each school's settings.
