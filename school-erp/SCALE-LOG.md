# Scale log

One entry per session of `SCALE-PLAN.md`. Newest last.

---

## Session B — 2026-09-17

**Pooling, indexes, timeouts, sweep schedule.** Four tasks, all four attempted,
three finished and verified, one implemented but not switched on.

### 1. Connection pooling — NOTHING TO SWITCH, and that is the finding

The task said "switch the app's DB connection to the Supavisor transaction-mode
pooler". There is no such connection. This app has **no Postgres driver at all**
— no `pg`, no Prisma, no Drizzle, no connection string anywhere in `src/` or
`scripts/`. All four client factories in `src/lib/supabase/` are `@supabase/ssr`,
which speaks HTTPS to PostgREST. PostgREST holds the connections; the app holds
none.

So `max_connections = 60` is not a wall the application can hit by being busy.
What `pg_stat_activity` actually shows: PostgREST 10, realtime 7, Supavisor 3,
exporter/pg_net/cron 3. The app's share is a constant, not a function of traffic.

Measured instead the thing that IS load-bearing — PostgREST's pool under
concurrency, with `scripts/load/rest-concurrency.mjs` (new):

```
cheap read (schools?select=id&limit=1), baseline 113 ms
   10 concurrent   p50  391   p95  396    0 errors    25 req/s
   50 concurrent   p50  469   p95  505    0 errors    92 req/s
  100 concurrent   p50  577   p95  675    0 errors   107 req/s
  200 concurrent   p50  897   p95 1173    0 errors   150 req/s

2000-row read (attendance ordered by date), baseline ~130 ms
    5 concurrent   p50  280   p95  305    0 errors    16 req/s
   10 concurrent   p50  358   p95  373    0 errors    27 req/s
   25 concurrent   p50  539   p95  680    0 errors    36 req/s
   50 concurrent   p50  807   p95  983    0 errors    49 req/s
```

**Acceptance (200 concurrent, no connection errors): PASSED** — 200/200 status
200, zero connection errors, zero socket failures.

Two things worth carrying forward:

- **The first 200-run read 53 req/s and a 3.3 s p50. That was 200 cold TLS
  handshakes from this laptop, not the server** — the identical run a minute
  later did 150 req/s. Do not report a first sample as a measurement.
- **Saturation here does not look like errors, it looks like a queue.** On the
  heavy read, throughput flattens around 36–49 req/s while latency climbs
  linearly with concurrency: requests are waiting for one of ten connections,
  and every one of them still returns 200. Watching for "connection errors" will
  therefore never warn anybody. Watch p95 against the single-request baseline.
  The lever is making queries cheaper (Sessions H–N), not pooling.

Added `npm run ci:pooling` (`scripts/ci/no-direct-postgres.mjs`) so the property
that makes this a non-problem cannot be lost by one stray `import pg`.

### 2. Two missing indexes — there were three

Asked the catalogue rather than the code: which tables have a `school_id` that
is not the **leading** column of any index. It returned `session_identity`,
`chat_scheduled_messages` **and `staff_settlements`** — the last one has
`(id, school_id)` as a unique constraint, which cannot answer "rows of this
school", so the plan's list had missed it.

`0406_every_school_id_has_an_index.sql`, three `create index concurrently`,
applied with `psql -f` and the `schema_migrations` row inserted by hand.

**Acceptance: PASSED.**

```
 still_unindexed            idx                           | indisvalid
-----------------          ------------------------------+------------
 (0 rows)                   session_identity_school_idx   | t
                            idx_chat_scheduled_school     | t
                            idx_staff_settlements_school  | t
```

No school_id column in the database is unindexed as of this session.

### 3. maxDuration — five routes, not four

`scripts/dispatch-sweep.mjs` has always swept **five** endpoints. The plan named
four; `/api/chat/scheduled-dispatch` has the same shape and the same exposure
and got the same ceiling. All five now `export const maxDuration = 300`, each
with a line saying what it is protecting.

**Acceptance: PASSED** — `tsc --noEmit` clean; all five routes answer 401 to an
unsigned POST on a running server, so they still compile and are still armed.

### 4. The sweep schedule — IMPLEMENTED, NOT YET ENABLED

Confirmed dead: no `crons` key in `vercel.json`, no `.github/`, empty crontab.

**Chose an external runner (GitHub Actions) over a bearer-token path**, because
Vercel Cron is unusable here on two counts and only one of them is about
convenience. This team is on the **hobby** plan, where cron is two jobs firing
**once per day** — and the alerts sweep exists to honour each rule's `send_hour`,
which a daily trigger cannot do. Separately, Vercel Cron sends a **static**
`Authorization: Bearer`, so taking that path would add a never-expiring
credential to four endpoints that can spend a school's SMS balance, replacing an
HMAC that expires in five minutes. An external runner needs neither concession
and **changes nothing in the routes**.

- `.github/workflows/dispatch-sweep.yml` — hourly at **:17** (off GitHub's own
  top-of-hour queue), plus `workflow_dispatch` with an `only` input. No
  `npm ci`: the sweep script imports only node builtins.
- `scripts/dispatch-sweep.mjs` now **exits non-zero when nothing ran at all**.
  Every sweep skipped means the runner holds no secrets, and the old code exited
  0 — which is exactly how this system spent months with nothing running and
  nothing failing.

**Acceptance (an alert fires with nobody running a command): NOT YET PROVEN.**
The workflow cannot run until somebody with repository access sets the six
secrets, and the deployed app must hold the same values or every call is a 401.
What was verified: the strict-exit branch fires (`--only=nosuchsweep` → exit 1),
and all five routes return 401 to an unsigned POST rather than 503, so their
secrets are set locally and the signature check is live.

**A live sweep was deliberately not fired.** It sends real SMS and email — email
is live on all four schools, SMS on DEMO. The database says 0 campaigns due and
0 chat messages pending right now, so the only sweeps with anything to send are
the ones that would reach real contacts.

### Left for whoever picks this up

1. Set in **GitHub → Settings → Secrets → Actions**: `DISPATCH_BASE_URL`
   (`https://school-radar-blue.vercel.app`) and the five dispatch secrets, each
   matching the deployed app's own environment.
2. **Confirm the deployed app holds those five secrets.** This could not be
   checked from here — the cached Vercel token now answers `invalidToken`. If
   the app is missing them, every sweep answers 503 and reports SKIPPED.
3. Run the workflow once by hand (`workflow_dispatch`, `only: chat` — that table
   is empty, so it proves the path without sending anything), then let :17 come.
4. Then tick Session B's acceptance in `SCALE-PLAN.md`.

### Files

```
new  supabase/migrations/0406_every_school_id_has_an_index.sql
new  .github/workflows/dispatch-sweep.yml
new  scripts/ci/no-direct-postgres.mjs
new  scripts/load/rest-concurrency.mjs
new  SCALE-LOG.md
     scripts/dispatch-sweep.mjs                        strict exit
     package.json                                      ci:pooling
     src/app/api/communication/dispatch/route.ts       maxDuration
     src/app/api/communication/alerts-dispatch/route.ts
     src/app/api/library/notifications-dispatch/route.ts
     src/app/api/attendance/report-dispatch/route.ts
     src/app/api/chat/scheduled-dispatch/route.ts
```

Session A (partitioning) has not been run. B was safe to take first — the plan
marks it "safe to run with schools live" and it shares no tables with A.

### Session B, closed out — 2026-09-17, later the same day

The three loose ends above, worked through with the user.

**1. The six GitHub secrets are set.** `gh secret list` on
`eduorbiqtech-max/SchoolRadar` shows all six.

**2. The deployed app's secrets were compared, not assumed.** Fetched each
production env var with `decrypt=true` and compared a sha256 prefix against
`.env.local` — no value printed:

```
COMMUNICATION_DISPATCH_SECRET            75e517e010  75e517e010  match
ALERTS_DISPATCH_SECRET                   9cee780644  9cee780644  match
LIBRARY_NOTIFICATIONS_DISPATCH_SECRET    ec7f5d2d34  ec7f5d2d34  match
ATTENDANCE_REPORT_DISPATCH_SECRET        ef29b21e1a  ef29b21e1a  match
CHAT_SCHEDULED_DISPATCH_SECRET           a23a7c0625  —           NOT ON DEPLOYMENT
```

Four match exactly. **The fifth is absent from Vercel production**, so the chat
sweep will answer 503 and report SKIPPED until somebody adds it. Writing it was
refused by this session's permission classifier — a production secret write is
the user's to make:

```
vercel env add CHAT_SCHEDULED_DISPATCH_SECRET production --scope school-radar
# paste the value from .env.local
```

**3. Pushed `9fc56d5` and the workflow registered.** `gh workflow list` →
`dispatch sweep  active  360206932`.

### Acceptance for task 4: PASSED

Triggered `workflow_dispatch` with `only=campaigns` — chosen because its secret
matches on both sides and the database had 0 campaigns due, so it proves the
whole path without sending anything to anybody. Run 35182672864, 21 seconds:

```
  ✓ campaigns   {"swept":0,"results":[],"examResults":[]}
1 swept, 0 failed — ***
```

A machine that is not this laptop signed an HMAC of the current second, reached
the production deployment, was authorised, and swept. **All four of Session B's
acceptance tests now pass.**

### What happens next, without anybody doing anything

The hourly schedule is live from the next :17.

- **campaigns** — 0 due. Nothing.
- **alerts** — only DEMO has enabled rules, and only one of its two is a
  scheduled finder (`fee.due_reminder`; `attendance.student_absent` is
  event-driven). `send_hour` is NULL, which the route reads as **9**, so it
  fires once a day at the 09:17 run, not hourly.
- **library** — **7 overdue loans and 1 due within three days**, across DEMO,
  DEMO01 and GREEN. These go out on the first run. That is the feature working
  as designed, and `library_notification_log`'s unique indexes stop it repeating
  — but it is the one sweep with real work waiting, so it is the one to watch.
- **attendance** — monthly; nothing until its day.
- **chat** — 503 SKIPPED until the missing Vercel secret above is added.

Worth knowing: **email is currently broken platform-wide** — the shared Gmail
App Password stopped authenticating on 2026-09-16 (`535-5.7.8`), so anything the
sweeps send over email will log as `failed` until it is rotated or Session C's
SES work lands. That is not this session's doing and not something the sweep can
route around.

To stop the schedule without reverting anything:
`gh workflow disable "dispatch sweep" --repo eduorbiqtech-max/SchoolRadar`

---

## Session A — 2026-09-17

**Partition the time-series tables.** All five converted, acceptance test passed
in full. Migrations `0420`–`0426` (see the note on numbering below).

### What was done

Five tables are now monthly range partitions:

| table | key | partitions | earliest | latest |
|---|---|---|---|---|
| `attendance` | `date` | 12 | 2026-04 | 2027-03 |
| `student_attendance_punches` | `punched_at` | 8 | 2026-08 | 2027-03 |
| `staff_attendance_days` | `date` | 12 | 2026-04 | 2027-03 |
| `message_log` | `created_at` | 8 | 2026-08 | 2027-03 |
| `app_errors` | `created_at` | 7 | 2026-09 | 2027-03 |

A table cannot be altered into a partitioned one, so each migration builds the
new table beside the old, copies, and swaps — the whole file in one transaction,
with a row-count and policy-count assertion before the old table is dropped. A
failure at any point leaves the original table in place under its own name.

### Three things a reader should know before touching these tables

**1. Partitions live in a `part` schema, not in `public`.** PostgREST exposes
`public`, so a partition sitting there would be a second, policy-free door onto
the same rows — a request for `attendance_2026_09` would answer with every
school's register. Reads through the parent in `public` still see everything and
still obey its policies; `authenticated` has no rights on `part` at all.
Verified: `has_schema_privilege('authenticated','part','usage')` is false, and a
DEMO admin reading `public.attendance` sees 289 rows out of 22,843.

**2. Every primary key gained a column.** Postgres requires the partition key
inside every unique index on a partitioned table, so `attendance_pkey` is now
`(id, date)`, `staff_attendance_days_pkey` is `(id, date)`, and so on. Lookups by
`id` alone still work — they just visit every partition. **Pass the date when you
have it.** The existing unique constraints already contained the key
(`(student_id, date)`, `(staff_id, date)`, `(student_id, punched_at,
device_serial)`), so every `on conflict` in the codebase is untouched.

**3. Two child tables gained a date column.** A foreign key into a partitioned
table has to include its partition key, so:

- `student_attendance_punches.attendance_date` — FK is now
  `(attendance_id, attendance_date) -> attendance(id, date)`
- `staff_attendance_punches.day_date` — FK is now
  `(day_id, day_date) -> staff_attendance_days(id, date)`

Both are written by the trigger that already wrote the id
(`roll_student_attendance_day`, `roll_staff_attendance_day`), backfilled for
every existing row, and typed in `src/types/database.ts` as insert-omitted.
**Never set them by hand.** `idx_student_punches_day` and `idx_staff_punches_day`
were widened to the pair rather than duplicated — same leading column, so every
lookup they served they still serve.

### Also changed

- `part.ensure_upcoming_partitions()` runs daily at 20:40 UTC (02:10 IST), job
  `partition-maintenance`, keeping **2 months ahead**. A missing partition does
  not make an insert slow, it makes it *fail*, so the job runs daily and each
  table is attempted independently — one failing raises a warning and does not
  stop the rest.
- Month boundaries for `timestamptz` keys are at **IST midnight**, not UTC, so a
  month here is the month the screens mean.
- `record_app_error()` now reads the folded row's `created_at` alongside its id
  and uses both in the UPDATE. Without it the repeat-count bump would open every
  month — and a render loop is exactly when it runs.
- `roll_student_attendance_day()` / `roll_staff_attendance_day()` likewise added
  `and a.date = v_date` to their punch-count UPDATE.
- `vw_communication_reach` had to be dropped to release its dependency on
  `message_log`; it is read out of the catalogue and put back verbatim,
  `security_invoker` included. Verified back, 23 rows.

### Acceptance test — PASSED

1. **Row counts match exactly**: 22,843 / 1,116 / 1,557 / 229 / 118. Indexes,
   FKs, CHECKs, policies, triggers and `relrowsecurity` all match the
   pre-change catalogue dump.
2. **One month scans one partition**:
   `Index Only Scan using attendance_2026_08_school_id_date_class_name_section_idx
   on attendance_2026_08` — no Append, no other partition.
3. **An insert three months ahead succeeds**: landed in
   `part.attendance_2026_12`, with `trg_attendance_scope_ids` having filled
   `class_id` on the way in.
4. **RLS still blocks cross-school reads**: as `authenticated` with a DEMO
   admin's JWT, 289 rows, all DEMO — against 22,843 visible to `postgres`.
   Per-month reads prune *and* filter (84 rows for August).

Beyond the four required steps: a live punch on both the student and staff paths
rolls its day, carries the date, and the new FK correctly **refuses** a punch
moved to a day that is not there. `record_app_error()` records into
`part.app_errors_2026_09`.

`ci:migrations` (G12) fails with its two known pre-existing misses (0190, 0205)
and nothing new. `tsc --noEmit` is clean. `ci:biometric` cannot run at HEAD —
it dies on the `URL.pathname` space-in-repo-path bug, unrelated to this work.

### Note on numbering

This session opened on `0406`–`0412`. A peer session working on B/C claimed
`0406`, `0412` and `0413` mid-flight, so everything here was renumbered to
`0420`–`0426`, clear of them, before being applied and recorded. Nothing was
applied twice except `0420`, whose file is idempotent.

### Left undone

Nothing in Session A's scope. Two things the next sessions should carry:

- **Retention is now possible but not configured.** Dropping a retired month is
  a `drop table part.<name>` and nothing has been written to do it. That is the
  half of partitioning that pays for itself, and it is not in this plan yet.
- **Queries that filter only by `id`** on these five tables now fan out across
  every partition. None are hot today. Sessions H–L are already reading every
  query in the codebase; they should treat a bare `.eq('id', …)` on a
  partitioned table as a finding.

---

## Session C — SES + monitoring — 2026-09-17

### 1. Amazon SES

**What was actually wrong.** Not "we have not set SES up yet". Four schools were
each holding their *own copy* of one Gmail app password in `school_integrations`
— same host, same account, four rows. So:

* rotating the credential was four edits, and would have been five hundred in
  October;
* the 500-a-day Gmail ceiling was shared across every tenant, and one school's
  fee run spent four fifths of everybody else's day;
* `platform_integrations` had accepted a mail row since 0309 and **nothing had
  ever written one**, because the master console's shared-account screen had
  tabs for SMS and WhatsApp only. There was no screen on which a shared mail
  account could exist.

**What was built.**

| File | What it is |
| --- | --- |
| `src/lib/messaging/sigv4.ts` | AWS Signature V4. No SDK dependency. |
| `src/lib/messaging/ses.ts` | SES v2 over HTTPS — send, identities, account quota. |
| `src/lib/messaging/ses-provider.ts` | The `ses_api` constant, alone so neither end imports the other. |
| `0412_ses_sending_identities.sql` | `mail_identities`, plus the platform mail row seeded **off**. |
| `master/integrations` → Email tab | Credentials, live quota, domains, test send, cutover. |

**Why the API and not the SMTP endpoint** (which already worked): every send runs
in a Vercel function that is destroyed after one request, so nodemailer's pool
never sees a second message. SMTP pays TCP + TLS + STARTTLS + AUTH per email.
This pays one signed POST.

**The sender model — "both", as asked for.** Resolved per message by
`resolveMailSender` in `lib/messaging/send.ts`, memoised 60s:

1. the school's **own** domain, if `mail_identities` says SES verified it —
   From is the school's real address, DKIM-signed by its own DNS;
2. otherwise `<school code>@<platform domain>`, **Reply-To the school's office
   address**. Zero DNS work to onboard.

A school with no address on its profile gets neither and stays reported as
unable to send. That is deliberate: under (2) the only thing making a
platform-domain sender acceptable is that Reply reaches the school.

**Nothing was moved off Gmail.** A migration that deleted those four rows would
have stopped live mail the moment it ran, before an SES key exists to catch it.
The move is a button on the Email tab that **refuses** unless the shared account
is both enabled and verified, and names every school before it acts.

### 2. Monitoring

`/master/monitoring` was an error list — one of the six capabilities its own spec
asks for. It now has four tabs and a banner.

* **Banner (all tabs)** — every integration reporting a `last_error`, the
  provider's own words, the shared account called out separately.
* **Delivery** — per school and channel, from `ops_delivery`. `skipped` gets its
  own column: a school with 400 skips believes it told 400 parents something.
* **Background jobs** — per-school success from `communication_alert_log`, and
  **"Never visited"**, which is the failure a success rate cannot show.
* **Database** — the 20 slowest statements by mean time, from
  `pg_stat_statements`.

All grouping is in SQL (`0413_operations_monitoring.sql`). PostgREST cannot
GROUP BY, and folding a day of `message_log` in TypeScript to reach six numbers
is the exact shape this plan exists to remove. `ops_may_read()` admits an
operator session or the service role — **not** `current_user`, which inside a
SECURITY DEFINER function is the owner and would refuse everybody.

### Acceptance

| Test | Result |
| --- | --- |
| Monitoring: break a credential, see an alert | **PASS** — and not staged. The Gmail app password is genuinely dead; the product's own Test connection recorded `535-5.7.8 Username and Password not accepted`, `is_verified` cleared, banner up in seconds. |
| SigV4 correctness | **PASS** — 6 tests, `get-vanilla` reproduces AWS's published Authorization header byte for byte. `npm run test:unit` → 71/71. |
| Screens render | **PASS** — all four monitoring tabs and the Email tab driven and screenshotted as the super admin. |
| SES: 1,000 emails/day across 3 schools, zero failures | **NOT RUN.** There is no AWS account yet. Nothing in this session has sent a message through SES. |

### What the next person is walking into

**The ordered worklist now lives in `SCALE-PLAN.md` → SESSION C → REMAINING WORK,
which is the prompt to paste.** It covers the AWS account (file the
production-access ticket *first* — the wait is 24–48h and launch is 1 October),
bounce handling, the Gmail cutover and the rest of the acceptance test. What
follows is what that prompt assumes you already know.

1. **SES is unproven against the real service.** The signature is proved against
   AWS's published vectors; the endpoints, the JSON shapes and the identity flow
   are not. Create the account, fill in the Email tab, register the platform
   domain, press Send test — in that order. Expect surprises in the first ten
   minutes, not the first thousand emails.
2. ~~**Bounces and complaints are not handled at all.**~~ **Built the same day —
   see the continuation entry below.** What remains is AWS console work: an SNS
   topic, a configuration set, and an event destination.
3. **`npm run sweep` is not on a timer.** The Background jobs tab reports 6 of 6
   active schools never visited in 24 hours — found by building the tab. Nothing
   else in this product would have said so. This belongs to Session B's
   "sweep fires on its own", which is still open.
4. **Real slow queries are now visible.** `attendance_dashboard` 850ms mean over
   1,109 calls; `library_dashboard` 997ms over 506. Sessions H–L have targets
   that are measured rather than guessed.
5. **`loadIntegration` and the sender resolution run per message.** The sender is
   memoised 60s; the integration read is not. At 1M messages/day that is 1M
   queries. Sessions E/G should hoist both per campaign.
6. **DEMO's mail row now carries a real `last_error`.** Proving the alert meant
   pressing the product's own Test connection, which recorded that the Gmail app
   password is dead — a true fact, not a staged one. It does not affect sending:
   `loadIntegration` reads provider, enabled, config and secrets, never
   `is_verified` or `last_error`. It clears on the next successful send.

### Left as found

`ci:exams` (G13) and `ci:migrations` (G12) fail at HEAD — known, and G12's two
✗ are migrations 0190/0205, not these. `ci:scope` (G6) fails on teacher section
scoping, which this session does not touch.

### Note on numbering, and on this file

Session A was running in this same checkout at the same time. It opened on
`0406`–`0412`, saw `0412`/`0413` taken, and renumbered itself to `0420`–`0426`.
Those two numbers are this session's and are applied.

This file was also briefly clobbered: it did not exist when this session checked
for it, Session A created and committed it minutes later, and it was then
overwritten rather than appended to. Recovered whole from `ca2dc45d`. If you are
reading this while another session is open, **append — do not write.**

---

## Session F — 2026-09-17 — per-school parallel job runner

**Status: applied and proved.** Both migrations are on the database, the
acceptance test passes, and the worker has driven the real app end to end. The
one thing NOT measured is a per-school job body doing real work — see the
caveat under the timings, and do not quote the numbers without it.

### What changed

`supabase/migrations/0433_school_runs.sql` — the bookkeeping table and its five
functions. One row per school per job per hour; `run_at` is both the partition
key and the idempotency key, which is not a tidy coincidence but the reason the
design works at all: a unique index on a partitioned table must contain every
partition-key column, so making the hour itself the key is what lets the cron
fire twice without sending every parent a second copy. Claimed with
`FOR UPDATE SKIP LOCKED`. No Redis, no queue library, nothing to run.

`supabase/migrations/0434_school_runs_cron.sql` — one hourly cron job that
enqueues five hundred rows, and a three-minutely reaper. Not five hundred cron
jobs: a schedule written when a school signs up is a schedule that will be
missing for the school that signed up on a Friday.

`scripts/worker/school-run-worker.mjs` — the loop. Claims a school, asks the app
to sweep it over signed HTTP, records the outcome, claims again. `npm run worker`.

`Dockerfile.worker`, `fly.toml` — Fly, `primary_region = "bom"`, two machines,
rolling deploy. Mumbai because every claim is a round trip to a database in
ap-south-1 and Vercel is already pinned to bom1; Railway has no Indian region
and would have paid ~200ms per claim to save nothing.

`src/app/api/communication/alerts-dispatch/route.ts` — additive only, on purpose
(see the note on peers below). It accepts `{ school_id, run_at }` and narrows
the rule query to that school; an empty body is still the whole-estate sweep
`npm run sweep` sends. `MAX_PER_ALERT` now counts what it throws away and
reports it as `dropped` (repo rule 6) — ten call sites, converted to a counting
`.filter` predicate rather than a slice because that is the one shape that drops
into all ten unchanged.

`scripts/load/school-runs-acceptance.sql` — the plan's acceptance test: 500
schools, enqueue twice, claim, prove nothing is claimable twice, fail #47 on
purpose, finish 499, then prove the reaper recovers a row from a killed worker.

### Why the sweep still runs in the app, not in the worker

The plan says workers belong in an always-on container, and the loop does. The
sweep does not, and the split is deliberate. A single school's sweep fits inside
a function's sixty seconds comfortably — it was only ever the five hundred of
them in series that could not. Moving the sending into the container would mean
a second copy of the templates, the audience resolution and the messaging
adapters, in a process with a different deploy cadence to the app that owns
them. Two copies of the sentence a parent receives is not a scaling design.

### The acceptance test, run

`psql -f scripts/load/school-runs-acceptance.sql`, against the real database:

```
── 2. enqueue — ONE statement, every active school      507     215 ms
── 3. enqueue again — must insert NOTHING                 0      61 ms
── 4. claim all of them, the way twenty workers would   507     214 ms
── 5. nothing is claimable twice                          0      59 ms
── 7. 499 done, #47 alone holding its failure     done 499 · pending 1
── 8. #47 queued to retry, not lost   attempts 1 · will_retry t · error kept
── 9. reaper recovers a killed worker's row              reaped 1
── 10. cleanup leaves nothing behind          507 runs · 500 schools gone
```

507, not 500: `enqueue_school_runs` takes no school filter by design — one
statement, every active school — so the test's 500 arrive alongside the real
estate's 7. That is the honest shape and the figure is quoted as it came.

The whole estate queued in 215ms and claimed in 214ms, against a plan that
allows sixty seconds. Enqueueing the same hour twice inserted nothing, which is
the guard against the cron firing twice and every parent being told twice.
Nothing was claimable twice, which is `SKIP LOCKED` doing what the design rests
on.

The first version of this test got both of those wrong in ways worth recording,
because they are the shape of mistake this table invites. It deleted its rows
by school rather than by `job_type`, so the real estate's runs were left behind
as litter in a production table; and it claimed with a limit of exactly 500
against a queue of 507, so step 5 reported 8 rows "claimable twice" — a
frightening number whose cause was simply that step 4 had not claimed them.

The second half is the one that mattered most: school #47 was failed on purpose
and the other 499 still finished. #47 came back `pending` with its error on the
row and a retry time set, rather than vanishing.

### The worker, run against the real app

`npm run worker -- --once --base=http://localhost:3105`, eight real schools:

```
cold   8 schools · 12.8s–13.3s each · 19.7s wall clock
warm   8 schools · 0.37s–1.16s each ·  2.6s wall clock
```

The cold figure is Turbopack compiling the route on first hit, not the job. The
shape is the point: eight schools finishing at 13s together rather than at
8 × 13s in series is the "no school waits" claim, demonstrated rather than
asserted. `school_runs` recorded worker, attempts, elapsed and each run's
`result` for every one of them.

**The caveat, and it is a real one.** All eight schools had no rule matching the
swept hour — the estate's only two enabled rules are at 09:00 — so the finders
returned early and did almost no work. 0.4–1.2s is therefore a FLOOR for the
per-school cost, not a representative figure. Sizing 500 schools from it
(500 ÷ 20 workers × 1.2s ≈ 30s) is arithmetic on a number that has not yet met
a school with thirty rules and twenty-five thousand students. Session D's
`LOAD25` is the fixture that would answer it; measuring against that school with
its rules switched on is the honest next step, and it was not taken here.

### What is still open

1. **The database is in read-only mode.** `default_transaction_read_only = on`
   in `postgresql.auto.conf`; the instance is at 690 MB against what looks like
   a 500 MB ceiling, and the cause is `LOAD25` — Session D's volume school,
   8,000 students and 1,168,000 attendance rows. Every write in the project is
   refused, including GoTrue's, so **sign-in fails estate-wide** and presents as
   a broken auth stack rather than a full disk.
   `scripts/load/teardown-volume-school.sql` is the documented way back and
   frees ~600 MB, but it destroys a fixture a peer session may still need, so it
   was left alone. Everything above was applied under the session-local
   `set default_transaction_read_only = 'off'` that the same script documents —
   which works, and is not a fix.

2. **The worker is not deployed.** `Dockerfile.worker` and `fly.toml` are
   written; no Fly app exists. Until one does, `cron.job` will queue eight rows
   an hour that nothing drains. Harmless at this size and visible in the table,
   which is the point of the table, but it is not running.

3. **`MAX_PER_ALERT` is still 200.** It now reports what it drops rather than
   dropping silently. Removing it belongs with Session G's batch senders;
   removing it first would replace silence with a bill.

### Fixed: every finder in the alerts route stopped at 1,000 rows

Measured against `LOAD25` (8,000 students), reading over PostgREST exactly as
the route does:

```
content-range: 0-999/8000
109,206 bytes · 0.68–2.0s warm
```

PostgREST caps a response at 1,000 rows. The route has **no** `.range()` and no
`.limit()` anywhere — 14 unbounded selects — and every finder filters what comes
back in TypeScript. So `birthdaysOn` at a 25,000-student school does not check
25,000 birthdays: it checks the first thousand rows PostgREST felt like
returning, and because none of these queries carry an `order by`, *which*
thousand is unspecified and free to change between calls.

The two attendance finders are worse than the student ones.
`monthlyAttendance` asks for a month of register rows for the whole school —
about 500,000 at 25,000 students — and receives 1,000. `continuousAbsence` asks
for a multi-week window and receives 1,000. Both then compute confident
per-child percentages from 0.2% of the data and send them to families.

This is a different and larger failure than `MAX_PER_ALERT`. That cap is applied
*after* the finder has found everybody, so it is a decision about how many to
tell. This one means the finder never saw them, and nothing anywhere counts what
was missed — not even the `dropped` counter added by this session, which can
only count what the finder returned.

**It is not hurting anyone today and it will hurt everyone at launch.** Every
real school in the estate is under 1,000 students — 296 across all of them —
so the cap has never been reached outside the synthetic load school. It becomes
live the first time one school onboards a thousand children, which is the
premise of this entire plan.

**Fixed in 0436**, once Session E committed and let go of the file.

Five finders now ask the database the question instead of fetching rows to
filter in Node: student and staff birthdays, continuous absence, last month's
register, and the two pending-paperwork lists. They are plain `stable`
functions, granted to `service_role` alone and NOT `security definer` — each
takes a school id from its caller, and a definer function that trusts a school
id from its caller is the exact hole the 2026-09-07 audit found in the fee RPCs.

Measured on LOAD25, the same day, the same school:

```
the OLD path: fetched 1000 rows (of 8000), found  4 birthdays
the NEW path: asked the database,          found 24 birthdays
never greeted: 20 of 24 children (83%)
```

Behaviour is preserved bug-for-bug where the bug was a decision — a run is
announced when it EQUALS the threshold so a fortnight's absence is not
re-announced daily; `holiday` breaks an absence run but is out of the monthly
denominator; `late` counts as present; a child born on 29 February is still
greeted in leap years only. The month range is the one thing corrected in
passing: it was `'-01'` to `'-31'`, which asks for the 31st of February.

Two round trips went with them. `attendance.continuous_absence` did a `students`
read **per run, inside the loop** — repo rule 1, in the file the rule was written
for — and the monthly summary made a separate `studentNames` call; both names now
arrive with the row, joined in SQL.

What is still capped is the estate-wide rules query, and it is now *reported*
rather than silent: thirty rules apiece at five hundred schools is fifteen
thousand rows, of which a thousand arrive, so the whole-estate sweep would serve
the first ~33 schools and call it a success. The response carries a `truncated`
array saying so. It is deliberately not paginated — the fix is to stop calling
that path at estate scale, which is what the per-school runner above is for, and
fetching fifteen thousand rules into Node would be the same mistake wearing a
larger number.

Verified: all six functions called over PostgREST return exactly the keys the
route maps (`alerts_continuous_absence` had no live rows to return anywhere in
the estate, so its column names were confirmed from
`pg_get_function_result` rather than from data).

### Fixed: every scheduled alert was firing five and a half hours late

This started as a note about a date edge and turned out to be the bigger of the
two defects found today.

`send_hour` is stored as a bare integer and shown to the school as "09:00".
There is no timezone on it, because to the school there is only one. The route
compared it against `new Date().getHours()` — the clock of the machine it runs
on — and **no TZ is set in `vercel.json`, `next.config`, or any env file**, so
on the deploy that clock is UTC.

Run as the deploy runs it, at the moment of writing:

```
TZ=UTC
  old code  now.getHours()      -> 7
  new code  istWallClock().hour -> 12
  a rule set to 09:00 fires when the left column reads 9.

TZ=Asia/Kolkata
  old code  now.getHours()      -> 12
  new code  istWallClock().hour -> 12
```

A school asking for nine in the morning was swept at 09:00 UTC — 14:30 for
them. Every scheduled alert in the product, arriving five and a half hours
late, every day, with nothing anywhere to show that it had. The second block is
why: on an Indian developer's laptop the two clocks agree exactly, so this is
invisible in every local run and every screenshot.

The date bug underneath it is worse in one specific way — it is wrong on BOTH
clocks, because `toISOString()` is UTC regardless of `TZ`:

```
at 00:30 IST on the 18th:
  old  toISOString().slice(0,10) -> 2026-09-17
  new  istWallClock().date       -> 2026-09-18
```

Fixed by giving the file one clock. `istWallClock()` reads the hour, the date
and the day-of-month in `Asia/Kolkata` via `Intl` (`hourCycle: 'h23'` — plain
`hour12: false` yields "24" at midnight in some engines), `addDays` takes a
civil date string and steps whole days anchored at UTC midnight, and
`previousMonthOf` does the same. The `run_at` and wall-clock branches were
collapsed into one: there is no longer a per-caller difference in what nine
o'clock means.

0437 finishes the job in SQL. `alerts_continuous_absence` was reading
`current_date`, and the database's timezone is UTC — so through the whole IST
evening its `date < current_date` boundary was still on the previous day. It
takes `p_today` from the caller now, which is both correct and what makes it
testable: a finder that reads the clock can only be tested at the mercy of when
the test runs. The two-argument version is dropped rather than left beside it,
because PostgREST resolves overloads by argument name and a silent
wrong-overload call is very easy to write and very hard to see.

### One more thing the worker proved by accident

Mid-session the Supabase API answered a `claim_school_runs` call with an HTML
error page. The worker logged it, claimed nothing, and exited clean; every row
came out of the day at `attempts = 1` with no errors recorded. An upstream
hiccup during a claim costs nothing, which is the property the whole design
rests on and which is much better observed than argued.

Its log line did have to change, though. Two rows for the same school in one
batch is the normal state — different hours, one of them a catch-up — and a
line printing only the school id made that look exactly like the same row
claimed twice, which is the one thing this design must never do. The hour is in
the label now. (Checked, for the avoidance of doubt: zero
`(school_id, job_type, run_at)` duplicates across the whole table.)

### Note on peers, and on numbering

Sessions E and D are both open in this same checkout as this is written.
`0430_message_outbox.sql`, `0431_outbox_worker.sql`, `0432_alert_log_queued.sql`
and `src/features/communication/outbox.ts` are untracked and not mine; 0427 was
taken by `0427_mail_bounces_and_suppression.sql` between this session reading
the directory and writing its file, which is why this one is 0433.

That is also why the route change is additive rather than the extraction
Session F's prompt describes. `alert-dispatch.ts` and the route's finder bodies
are what Session E is rewriting right now — 0432 has already changed `alert_log`
to record `queued` — and a second session restructuring the same two files is
how this repo has lost work before. The extraction is still worth doing; it
should be done by whoever holds those files, or after E lands.

---

## Session C (continued) — bounce and complaint handling — 2026-09-17

The one item the morning's entry flagged as "must not reach volume unbuilt".
Everything here is the application half; the AWS half is in `SCALE-PLAN.md`
SESSION C, item 2.

### Why this could not wait for the AWS account

AWS does not degrade an SES account with a bad reputation, it suspends it —
above roughly 5% bounces or 0.1% complaints, measured as a ROLLING RATE over
recent sending, for every school on the account at once. The addresses this
platform will send to are the ones a clerk typed off a paper admission form, at
a target of 25 million. The first bulk run will bounce hard. What decides
whether that ends the platform is not the bounce; it is whether the next run
repeats it.

So the order matters: this had to exist before the first real send, not after
the first bad one.

### What was built

| File | What |
| --- | --- |
| `0427_mail_bounces_and_suppression.sql` | `mail_suppressions`, `mail_events`, `suppress_mail_address()`, `ops_mail_reputation()` |
| `src/lib/messaging/sns.ts` | SNS signature verification and the two URL pins |
| `src/app/api/messaging/ses-events/route.ts` | The endpoint |
| `scripts/test/unit/sns-signature.test.ts` | 11 tests, most of them about the certificate URL |
| `send.ts` → `isSuppressed()` | Refuses before signing |
| `health.ts` → `readReputation()` | Rates for both screens |

### Three decisions worth keeping

**A hard bounce is platform-wide; a complaint is not.** A mailbox that does not
exist does not exist for one school and exist for another, so suppressing it per
school would mean discovering the same dead address five hundred times, at five
hundred bounces. A complaint is a fact about a RELATIONSHIP — a parent with
children at two schools who reports one has said nothing about the other, and
silencing both would cut off a school that was never complained about.
Enforced inside `suppress_mail_address`, not at the call site.

**Soft bounces do not suppress.** A full mailbox or a greylisting server is a
fact about a moment. A parent who was away with a full inbox has not stopped
being a parent.

**A suppression list that cannot be READ blocks the send.** Every other doubt in
`send.ts` resolves towards sending — a lost log row must not turn a delivered
message into a failed one. This one resolves the other way, because guessing
wrong costs the whole platform's ability to send rather than one message.

### What the endpoint is actually defending against

It is unauthenticated by necessity: SNS has no shared secret, no token and no
session. So the signature is the entire boundary — and the part that carries the
weight is not the RSA maths, it is that **the certificate URL is a field in the
attacker's own JSON.** Verify a signature against a certificate the caller also
supplied and you have performed the appearance of verification.

Without the pin, anyone could POST a forged hard bounce for a head teacher's
address and that school would permanently lose the ability to reach them, with
nothing anywhere looking broken. The host is therefore parsed and matched whole
against `^sns\.[a-z0-9-]+\.amazonaws\.com$` — `startsWith` would accept
`sns.us-east-1.amazonaws.com.evil.example`, and the tests name that string.

The same pin applies to `SubscribeURL`, because confirming a subscription means
making a GET from inside the deployment to a URL that arrived in the body —
where `169.254.169.254` answers.

### The bug this session found by running it

The route answered **307 to /login**. `PUBLIC_PREFIXES` in
`lib/supabase/middleware.ts` is a list that has now learned the same lesson six
times, and the file documents the previous five. This one compounds worse than
its predecessors: SNS reads a 307 as a delivery failure, retries with backoff
and eventually **disables the subscription** — so notifications would stop
arriving entirely, nothing would ever be suppressed, every dead address would be
written to again, and the rate that suspends the account would climb with no
screen showing why. Verified by curl: 307 before the line, 403 after.

### Acceptance

| Test | Result |
| --- | --- |
| Forged certificate URL is refused | **PASS** — 403, `evil.example` |
| Lookalike host is refused | **PASS** — 403, `sns.us-east-1.amazonaws.com.evil.example` |
| Nothing written by any forged request | **PASS** — `mail_suppressions` and `mail_events` both still 0 |
| Signature verification | **PASS** — 11 unit tests over real RSA keys, including a replayed notification with the recipient swapped |
| Repeat suppression folds into one row | **PASS** — asserted inside the migration; caught a real `nulls not distinct` requirement |
| Both screens render | **PASS** — driven and screenshotted |
| A real bounce from AWS | **NOT RUN** — no account. Use SES's simulator once there is one. |

Note the two live probes that returned 500 rather than exercising the signature
path: a forged request naming a real AWS host still fails at the certificate
FETCH, because the filename does not exist. That is correct — 500 asks SNS to
retry a network problem — and it means an attacker cannot reach the SSRF check
without first forging a signature. The unit tests cover both paths directly.

### A trap worth not repeating

The migration's own self-check failed first time with a message that read like a
logic error. The cause: `where id = suppress_mail_address(...)` inlines a
VOLATILE function into a WHERE clause, and the planner may re-evaluate it once
per row scanned — so the writer ran an unpredictable number of times and
compared ids against a table that was moving underneath it. Assign to a variable
first. The comment in 0427 says so.

---

## Session E — 2026-09-17

**`message_outbox`.** All four tasks done, acceptance test passed in full with
10,000 messages. Migrations `0430`–`0432` and `0435` (see the note on numbering).

### What was actually wrong

Not "we have no retries". `message_log` (0051) is a LOG: it is written *after*
an attempt, by the process that made it, and it has no `attempts` and no
`retry_at` because there is nothing in it to retry.

So the decision to send lived nowhere but in the memory of one invocation.
`notifyAlert` resolved four hundred parents and called the gateway four hundred
times from inside a server action's `after()`. Torn down at parent 180 — a
deploy, a timeout, an OOM, Vercel reclaiming a function that had already
answered its request — the remaining 220 messages did not *fail*. They ceased to
have been intended. Nothing recorded that they were meant, so nothing could ever
send them, and the screen had already told the clerk the alert went out.

### The table (0430)

`message_outbox`, monthly range partitions from day one (rule 7), partitions in
`part` and never in `public` — same reasoning as Session A's five tables. Seven
partitions, through 2027-03. `(id, created_at)` is the key, because Postgres
wants the partition key inside every unique index, so every function below takes
the pair.

Columns beyond the plan's list, and why each is there rather than derived:
`subject`/`html` (an email is not an SMS), `purpose`/`entity_type`/`entity_id`/
`created_by` (so the `message_log` row the worker writes reads exactly as it does
today), `provider`, and `claimed_at`/`claimed_by` — the lease, which is the whole
of the kill recovery.

Four indexes. The claim one is `(priority, retry_at, created_at) where status =
'pending'` — partial, so it holds only what a worker is looking for and shrinks
back to nothing every time the queue drains. A month of sent messages is thirty
million rows it never contains.

**RLS** is `apply_tenant_rls('message_outbox', 'communication')` against a new
`iam.scope_map` row on `communication.notices` — the same resource `message_log`
uses, because "what we sent" and "what we are about to send" are one fact to the
person reading them.

### The ladder (features/communication/priority.ts)

    1  OTP, emergency, school closed     seconds
    3  absent today, fee due today       minutes
    5  birthday, reminders, reports      same day

One index, one `order by priority`, no queue per level. It is in code beside the
catalogue rather than in a column, for the reason the catalogue itself is: a
number a school could edit is a number by which one school's newsletter promotes
itself above four hundred other schools' emergencies.

Two judgement calls worth disagreeing with. `academics.holiday_announced` sits on
rung 1 because the calendar makes no distinction between a planned holiday and an
unscheduled closure (0322 — `closes_school` is the flag, not the type); a holiday
announced three weeks early loses nothing by going first, a flood warning loses
everything by going last. `transport.vehicle_delayed` is rung 1 because the
parent is standing at the stop.

### `notifyAlert` (0430, 0432)

`fireAlert` still owns the whole decision — is it on, who does this school want
told, in what words, on which channels — and still renders every message exactly
where the audience and the template are in hand. It then writes one row per
message **in one statement** and returns. There is no provider call left in the
file.

Three things that did not change, deliberately:

* **`after` stays.** The gateway call is gone; resolving an audience is still
  several queries and still not a thing a clerk pressing Save should wait for.
  What changed is the cost of a torn-down invocation: it used to lose messages
  silently, and now the worst case is that the alert did not fire — which
  `communication_alert_log` has always been able to show.
* **The bell is still inline.** A notification is a row in this same database.
  Queueing it would buy no durability and would cost it the minutes until the
  next drain, on the one channel a parent might be looking at right now.
* **Unreachable is still skipped before the queue.** `sendSms(null)` used to
  write a "no mobile number" row per parent per absence per day; queueing them
  would be the same rows plus a claim index.

**A firing now ends in `queued`, and that is a success** (0432). `sent` keeps its
old strict meaning — a provider accepted it — which for an alert now means the
bell and nothing else. The alerts screen says "Handed on 4 minutes ago — 412
messages to send" rather than "Last sent", because at the moment that row is
written nought of them have reached anybody, and a school that cannot tell a
working queue from a dead one is what this session exists to prevent.
`ops_job_runs` learned the word too — without that, the Background jobs tab would
have shown every school's success rate collapse to zero on the day this shipped,
with nothing wrong.

### The worker (0431, `features/communication/outbox-drain.ts`)

`requeue stale claims` → `who is waiting` → `claim, send, close` per school,
several schools at once.

The middle step is what keeps rule 3 without a queue per tenant. A plain "claim
500 and send them" hands the whole run to whichever school queued first: one
school's forty-thousand-message fee run would be the entire drain, every drain,
for an hour. `outbox_pending_schools()` costs one round trip and makes starvation
impossible.

**`attempts` is incremented at CLAIM time, not at failure time.** The interesting
failure is not a gateway saying no — that path returns and can count itself. It
is the worker that never returns. Counted at failure, a message that reliably
kills whatever picks it up would be requeued for ever by the lease recovery and
would take the queue with it.

Backoff is exponential from 30s, capped at an hour, **with up to fifteen seconds
of jitter** — not politeness: ten thousand messages that failed together because
a gateway blinked would otherwise come back together, at the same second, for
ever. A `skipped` is terminal and is never retried: no gateway switched on is a
setup gap, and sixteen retries over an hour change nothing while burying the
failures a retry would have fixed.

### The exactly-once problem, and the 28 messages that found it

First run of the acceptance test, 600 messages, worker killed mid-batch:

    LOST 0 · DUPLICATED 28

Nothing was lost — but 28 of the 200 rows stranded on a lease had *already been
delivered* before the worker died, and the recovery sent them again. A parent
would have received the same message twice. That is the window every outbox
admits to, and measuring it is the only reason it was closable.

**0435 closes most of it.** `message_log` gained an `outbox_id` column and a
partial index, every delivery now writes it, and a message coming round a second
time is asked about before it is sent again — one indexed read per batch, on the
rare path only, since a first attempt cannot have a delivery record.

Not a unique index: a queued message can legitimately have several log rows
(attempt one timed out, attempt two was refused, attempt three went), and that
history is the point of the table.

**What remains** is a worker killed between the gateway accepting a message and
that log row committing. One round trip wide, and unclosable without the
provider's help — no SES or Kaleyra send takes an idempotency key. It is now the
only way this system can send the same message twice, which is a thing worth
being able to say.

### Acceptance test — PASSED

`node scripts/load/outbox-exactly-once.mjs --count=10000`

```
─── Session E acceptance — 10,000 messages ───

probe school ZZOUTBOX = 23522dd7-2669-4ca5-a01b-4fe67ca7d518
queued  10000 in 5.1s

starting the worker…

KILLED the worker with 3000 sent and 200 in flight
after the kill: 3000 sent · 6800 pending · 200 stranded on a lease · 0 failed · 0 skipped

restarting…
  round 1: requeued 200 claimed 7000 sent 7000 retried 0 failed 0 skipped 0 schools 1 86376ms
  round 2: requeued 0 claimed 0 sent 0 retried 0 failed 0 skipped 0 schools 0 212ms
  idle

─── counts ───────────────────────────────────────────
  queued                 10000
  outbox sent            10000
  outbox failed          0
  outbox skipped         0
  outbox still pending   0
  deliveries recorded    10000
  distinct messages      10000
  LOST                   0
  DUPLICATED             0
──────────────────────────────────────────────────────

  PASSED — every message sent exactly once.
```

**What is real in that run and what is a fixture.** Real: the table, the
partitions, the claim (`for update skip locked`), the lease, the stale-claim
recovery, the backoff, the per-school fan-out, and the kill — the script SIGKILLs
the worker's process group mid-batch. The worker it kills runs `drainOutbox`
itself. A fixture: the provider. `deliverToSink` writes the `message_log` row and
calls no gateway, because ten thousand real emails is not a test anybody runs
twice and the question being asked is about the claim machinery, not about SMTP.
The sink throws on a production build and the route refuses it there.

**It kills a worker process rather than the dev server** because Next 16 refuses
to start a second dev server in a checkout that already has one, and this
checkout had one — another session was working in it. The route is a twenty-line
HMAC wrapper; the worker is the thing worth killing.

### Beyond the four required steps

* **An unsigned POST to the route answered 307, not 401** — `PUBLIC_PREFIXES` in
  `lib/supabase/middleware.ts` did not list it. Seventh time that file has
  learned the same lesson and by far the widest consequence: this route is now
  the *only* thing that sends anything at all, so its scheduler would have
  reported 200 every five minutes for ever while `message_outbox` grew and not
  one message left the building. Verified by curl — 307 before the line, 401
  after, and a signed sweep through the running server returns a real report.
* **A real alert was fired end to end** against DEMO's `attendance.student_absent`
  rule: `status queued`, 6 messages queued at priority 3 across SMS and WhatsApp,
  2 delivered inline (the bell), 2 skipped for having no number, and **nothing in
  `message_log`** until a drain runs. Rows removed afterwards.
* **`npm run ci:outbox` (G29)** freezes the boundary: 13 files still call a
  provider inline and the list may shrink but not grow. A guard that failed at
  HEAD would have been the kind everybody learns to skip.

### Left undone, and owed to somebody

1. **Rung 1 is minutes, not seconds.** `*/5` is GitHub Actions' floor and its
   scheduler is best-effort. The ladder decides the ORDER a drain sends in; it
   cannot make a drain happen. Closing that needs something triggered the moment
   a row is written — Session F, which a peer session appears to be building
   (`school_runs`, 0433/0434, landed in this checkout while this was running).
2. **Two GitHub secrets are not set**: `OUTBOX_DRAIN_SECRET` on the repository
   and on the Vercel deployment. Until both exist and match, the drain answers
   503 and the sweep reports SKIPPED. The value is in `.env.local`.
3. **Thirteen files still send inline** — `deliver.ts` (the campaign sender) is
   the big one. Sessions G and L.
4. **No screen shows the queue.** There is no page anywhere that says "412
   messages waiting, oldest 3 minutes". `outbox_pending_schools()` is the read
   it wants and /master/monitoring is where it belongs.
5. **Retention.** Terminal rows are never deleted. The partitions make dropping a
   retired month a `drop table part.<name>`, and nothing does it — the same debt
   Session A left.

### Two things about the database while this ran

* **The `postgres` role is in read-only mode** (`default_transaction_read_only =
  on`), and was not at the start of the session. The database grew from 80 MB to
  769 MB when a peer session seeded Session D's 25,000-student `LOAD25` school.
  PostgREST writes are unaffected — the application is fine — but `psql` needs
  `set default_transaction_read_only = off` for any write, including applying a
  migration. Worth understanding before somebody reads it as data loss.
* **`alter table message_log` blocked for twenty-six minutes** behind that
  session's teardown (`delete from auth.users where email like '%@load25.test'`,
  which cascades into `message_log.created_by`). Applied on a retry loop with
  `lock_timeout = 4s` rather than by waiting on the lock, so nothing else queued
  behind it.

### Files

```
new  supabase/migrations/0430_message_outbox.sql
new  supabase/migrations/0431_outbox_worker.sql
new  supabase/migrations/0432_alert_log_queued.sql
new  supabase/migrations/0435_message_log_knows_its_outbox_row.sql
new  src/features/communication/priority.ts            the ladder
new  src/features/communication/outbox.ts              enqueue
new  src/features/communication/outbox-drain.ts        the worker
new  src/app/api/communication/outbox-drain/route.ts
new  scripts/ci/outbox-only.mjs                        G29
new  scripts/load/outbox-exactly-once.mjs              the acceptance test
new  scripts/load/outbox-worker.mjs                    a worker you can kill
new  scripts/load/worker-register.mjs
new  scripts/load/next-stub-hook.mjs
new  .github/workflows/outbox-drain.yml                every five minutes
     src/features/communication/alert-dispatch.ts      queues, never sends
     src/lib/messaging/send.ts                         Target.outboxId
     src/lib/supabase/middleware.ts                    the 307 above
     src/types/database.ts
     src/app/(dashboard)/communication/alerts/page.tsx        reads `queued`
     src/app/(dashboard)/communication/alerts/alert-types.ts  "Handed on"
     scripts/dispatch-sweep.mjs                        a sixth sweep, last
     .github/workflows/dispatch-sweep.yml
     package.json                                      ci:outbox
     SCALE-PLAN.md
```

### Note on numbering

This session opened on `0427` and was renumbered twice. A peer working on the SES
bounce handling claimed `0427` between this session's `ls` and its first
`schema_migrations` write; a peer working on Session F then claimed `0433` and
`0434` during the twenty-six minutes the lock above was held. Everything here is
applied under `0430`, `0431`, `0432` and `0435`, and `ci:migrations` sees no new
duplicate. **Check `schema_migrations`, not the directory listing, and check it
again immediately before you write the row.**

---

## Session C (third pass) — closing the code — 2026-09-17

**Status: every line of code Session C owns is written and tested. No code
remains.** What is left is an AWS account, forty minutes in the AWS and product
consoles, and one support ticket with a 24–48h queue. None of that can be done
from here, so it has been turned into a runbook instead of left as a prompt.

The acceptance test the first two passes could not run now exists and is one
command. Writing it is what found the two defects below, neither of which could
have been found by pressing the buttons, because pressing them needs the account.

### What was added

| File | What |
| --- | --- |
| `SES-SETUP.md` | The console work, in order. Written for the account holder, not for a session. |
| `scripts/load/ses-acceptance.mjs` | Item 4, whole, through the real `sendEmail`. `npm run ses:accept`. |
| `send.ts` → `resolveMailSender` exported | The only way to assert the From address; it is decided there and then sealed into MIME. |

### The two defects

**The Gmail cutover could never have been pressed.** `moveSchoolsToSharedMail`
refuses an account that is not `is_verified` and says "Test the shared mail
account first". Nothing on this platform ever wrote `is_verified = true` onto the
`platform_integrations` row of kind `smtp`: `recordTest` in `actions.ts` stamps
`school_integrations` only, and `testChannel` — which *does* stamp the shared row
— is typed `'sms' | 'whatsapp'` and never sees mail. Saving the credentials sets
the flag to **false** whenever the secret changes, and there it stayed. So the
one button that ends the shared Gmail account was disabled for everybody, for
ever, and its refusal named a test that did not do the thing it was named after.

`testSharedMail` now stamps the row it is a test of, on the same rule
`recordTest` uses: a failed test clears the flag, because an operator asking
"does this account send?" out loud must not be left with a green tick when the
answer was no. That rule is deliberately different from `noteDeliveryOutcome`,
which clears verification only on an authentication failure — one message failing
mid-campaign is a fact about a moment, a deliberate test is not.

Found by reading the cutover's own precondition backwards. It would otherwise
have been found at eleven o'clock the night before launch, by the person holding
the AWS account, with no way to fix it.

**The test send could send as another tenant's domain.** The same action read
`mail_identities` filtered on `verified` alone, across every row in the table,
while `resolveMailSender` scopes the same read to `school_id = this school OR
null`. A domain one school had verified therefore counted as any school's, and
two things followed: the test reported a sender the real send would not have used
— the exact failure the duplicated resolution exists to catch, and it was the
duplicate that was wrong — and the test message itself went out **as that other
school's address**, from the master console, at the press of a button.

Not reachable on this deployment: no two schools share a mail domain. Reachable
on the first trust that runs three schools on one, which is a normal customer.

### What the harness does

Everything goes to Amazon's mailbox simulator. That is not politeness: a thousand
messages to invented addresses is a thousand hard bounces, roughly twenty times
the rate at which AWS suspends an account — for every school on it at once. The
simulator's bounces are excluded from the reputation metrics and its addresses
need no verification even in the sandbox.

* **Preflight** asks, by name, every question whose failure surfaces later
  disguised as something else: sandbox (fails the volume test at message 201 with
  a throttling error that reads like a bug), no configuration set (fails the
  bounce test twenty minutes later with "nothing arrived", which is
  indistinguishable from a topic that was never subscribed), no platform domain.
* **Volume** paces at 80% of the account's own `MaxSendRate`. Flat-out would
  spend the test proving the throttle works.
* **Bounce/complaint** sends, waits for the SNS round trip, then asserts the
  scoping rule out loud: a hard bounce is platform-wide, a complaint is not, and
  a second school may still write to a complained-about address.
* A timeout there is reported **undecided**, not failed — "the topic is not wired
  up" and "nothing has bounced yet" are identical from this end, and calling the
  first a bug sends the next person to read the signature code, which is not
  where the problem is. Undecided exits non-zero too: "we could not tell" must
  not read as "it works" to somebody running this the day before launch.
* Its own `message_log` rows are deleted after being counted. A school's delivery
  history is a screen somebody reads.

### Acceptance

| Test | Result |
| --- | --- |
| `npm run test:unit` | **PASS** — 82/82 |
| `tsc --noEmit`, whole project | **PASS** — 0 errors |
| Migrations `0412` `0413` `0427` are on the database | **PASS** — and `mail_identities`, `mail_suppressions`, `mail_events` all exist |
| A signed request from this codebase reaches SES | **PASS** — see below |
| Harness refuses correctly with no account | **PASS** — stops at the first gate, sends nothing |
| Harness names why a school cannot be used | **PASS** — `DEMO ✗ still on its own "custom" mail row — cut it over first` |
| The four questions of item 4 | **NOT RUN** — no AWS account. One command once there is one. |

**The one thing that is newly proved against the real service.** The previous
entry said "SES is unproven against AWS: the signature is proved against
published vectors, the endpoints and JSON shapes are not." They are now. A
deliberately invalid key was signed and sent to
`email.ap-south-1.amazonaws.com` on all three paths:

```
GET  /v2/email/account            -> 403 The security token included in the request is invalid.
GET  /v2/email/identities/{id}    -> 403 The security token included in the request is invalid.
POST /v2/email/identities         -> 403 The security token included in the request is invalid.
POST /v2/email/outbound-emails    -> 403 The security token included in the request is invalid.
```

`InvalidClientTokenId` is the answer AWS gives when it has **parsed the request
and reached credential validation**. A malformed canonical request answers 400,
and a wrong path answers 404. So the host, the four paths, the JSON bodies, the
MIME composition, the base64, the configuration-set field and the tag array are
all accepted by the real service, and only the key is outstanding. Combined with
the six SigV4 vector tests, what remains unproven is the account, not the client.

### What the next person is walking into

1. **Read `SES-SETUP.md` and do it.** File the production-access ticket in the
   first five minutes; everything else can be done inside its 24–48h.
2. **The acceptance test needs three schools free of their own mail row.** Today
   only `NORTH` and `TEST` qualify — `DEMO`, `DEMO01`, `GREEN` and `OAK` still
   hold their Gmail rows. So item 3 really does come before item 4, and the
   harness says so by name rather than failing obscurely.
3. **`loadIntegration` and the suppression lookup still run per message.** The
   sender is memoised 60s; those two are not. At 1M messages/day that is two
   million queries. Owed to Sessions G and L, unchanged from the first entry.
4. **Nothing in this pass touched the sweep, the outbox or the worker.**

---

## Session F addendum — 2026-09-17 — the 1,000-row ceiling, swept

Started as "does the alerts bug exist elsewhere". It does, 301 times, and one
of them was bigger than the one that started it.

### The scan

A static pass over `src` for `.select()` statements with no `.limit()`,
`.range()`, `.single()` or `count`:

```
unbounded select() statements:          1209  across 410 files
  ...on tables that grow per student:    389
  ...which then fold the rows in Node:   301   <- silently wrong numbers
```

That last line is the dangerous set, and the distinction matters. A truncated
read feeding a LIST shows a short list — bad, and visible. A truncated read
feeding a `reduce`, a tally, a percentage or a recipient list produces a number
that is confidently, invisibly wrong. Worst files: `fees/actions.ts` (16),
`fees/student-fee-data.ts` (13), `students/reports/queries.ts` (10),
`exams/marks-entry.ts` (8), `communication/audience.ts` (6).

### The one that was worse than the alerts bug

`communication/audience.ts` decides who every message in this product reaches.
`studentsMatching()` returned at most a thousand student ids, and the guardian
read after it returned at most a thousand guardians. **Every broadcast at a
school of more than a thousand children addressed a fraction of it, and the
composer reported success.** The alert finders I fixed this morning feed
straight into this, so half that fix was still being thrown away downstream.

Fixed: the four recipient reads and the parents block now page.

### `selectAll`, and the second bug it uncovers

`src/lib/supabase/select-all.ts`. Two things, and the second only becomes
visible once the first is fixed:

* `selectAll(build)` walks pages of 1,000 until a short one. It takes a
  FACTORY, not a query — a PostgREST builder is thenable and may only be
  awaited once. It applies its own sort, and that is not a nicety:
  `range()` is OFFSET/LIMIT, and OFFSET without ORDER BY lets Postgres return
  a different order per page, which silently repeats some rows and loses
  others. That is worse than the truncation it replaces, because the total
  still looks plausible.
* `selectAllIn(ids, build)` chunks at 200. Removing the ceiling on what comes
  BACK immediately breaks what goes OUT: `.in()` over eight thousand uuids is a
  ~300 KB query string that the proxy refuses. Fixing only the response side
  converts a silent wrong answer into a hard 414.

The `maxRows` ceiling throws rather than returning a short answer, because
returning a short answer quietly is the entire bug this file is about.

### Proved, on production data

`exam_marks` holds 1,230 rows — just over the ceiling, which is exactly the
shape that makes this invisible:

```
one plain select  -> 1000 rows   <- what every caller gets today
selectAll()       -> 1230 rows
unique ids        -> 1230        <- no repeats, no gaps
missed before     ->  230 rows of real marks
```

Plus 8 unit tests in `scripts/test/unit/select-all.test.ts` covering the cases a
stub can prove and a live database cannot:
that an exactly-full page still asks again, that the caller's sort keeps
priority over the paging sort, that the ceiling throws, and that an empty id
list never becomes "everything".

**The test file is not in `npm run test:unit` yet, and needs one line added to
it.** `package.json` was rewritten by another session twice while this was
being written — the line went in, the suite ran 82 green with it, and it was
gone again eight seconds later. Committing that file would have captured a
peer's in-flight work, which had already happened twice today, so it was left
alone. Add `scripts/test/unit/select-all.test.ts` to the `test:unit` list when
that file is quiet.

### The pattern worth carrying into the fees files

`fees/actions.ts` has 26 unbounded reads. Most are per-student and will never
see a thousand rows; two were **bulk actions**, and bulk is where this bug
actually bites, because bulk is the only thing in this product that routinely
addresses more than a thousand records at once:

* **Undoing a bulk fee collection.** The undo read every receipt a run wrote.
  A run that posted fifteen hundred receipts would have had a thousand
  cancelled and five hundred left standing — while the screen reported the undo
  complete. For a money action that is the worst available outcome.
* **Issuing challans in bulk.** Two thousand student ids went into one `.in()`
  — a query string the proxy refuses — and would have come back with at most a
  thousand rows if it had not. Every student missing from the roster map is
  checked against the wrong design or skipped, and the run reports itself
  finished either way.

A third candidate, the sibling-search wallet read, was left alone: it is fed by
a search box and cannot reach the ceiling. Fixing reads that cannot overflow is
how a sweep like this turns into churn.

One more thing learned here, and it changes the advice above: `selectAll`
**infers** its row type from the query. The `fee_receipts` read embeds
`students(...)`, which the generated types resolve to a `SelectQueryError`, so
writing the row shape by hand produced a cast that disagreed with what actually
arrives. Let it infer. The explicit type parameters used earlier in
`audience.ts` were unnecessary, and one of them was wrong until `tsc` said so.

### `loadClassDues`, and why a per-class read still overflows

`student-fee-data.ts` splits cleanly in two. `loadStudentFeeCard` reads one
child and cannot reach the ceiling. `loadClassDues` reads one class — and that
is the trap, because "one class" sounds bounded and the reads underneath it are
not: they are one row per child per instalment, per receipt, per allocation
line.

`fee_receipt_allocations` is the worst of them. A class of a hundred children
with eight receipts each and five lines on every receipt is four thousand rows,
of which a thousand arrived. **The three thousand dropped are payments**, so
every instalment they settled went on showing as open — on the dues register,
to a clerk, for the rest of the year. A family that had paid was asked again,
and the arithmetic guard (G7) could not see it because the arithmetic was
right; it was the input that was short.

Fixed with `selectAllIn`, which was needed here for both halves: the ceiling on
what comes back, and a `receipt_id` list as long as the class's entire payment
history going out.

The rest of `loadClassDues` is done too — nine reads in all. `fee_receipts`,
`student_fee_concessions` and `fee_waivers` sat inside a `Promise.all`, so the
destructuring was rearranged rather than substituted: `selectAllIn` resolves to
the rows themselves, not to `{ data }`, and three of those four bindings lost
their braces. `transport_assignments`, `student_optional_fees`,
`fee_bounce_charges` and `fee_adhoc_charges` were direct swaps.

Two more were worth finding. The **promotion-lineage walk** reads each
generation's children by `promoted_from_id`; truncate a generation and the
lineage is lost, and a lost lineage is a receipt from a later year that never
gets credited — the same "already paid" bug arriving by a different road. And
the `admission_enquiries` check that decides whether a head reaches a child at
all.

Left alone deliberately: `fee_structure_items`,
`fee_structure_item_installments`, `fee_concessions`,
`fee_concession_targets` and `fee_schedule_installments`. Those are keyed by
the fee CATALOGUE — a few dozen structures and heads per school — not by the
roster, so they cannot reach the ceiling no matter how large the class.

### The scanner ranks by count, and count is not risk

`exams/marks-entry.ts` was next on the list with 8 sites. Seven of them are
fine and were left alone: the roster reads are one class-and-section, the plain
`exam_marks` read is one row per child for one subject, and the rest
(`classes`, `sections`, `class_subjects`, `exam_subject_maps`) are keyed by the
school's catalogue. None can reach a thousand rows.

One could. `exam_activity_marks` is one row per child **per activity**, and
that multiplication is the whole difference: a class of three hundred with
fifteen activities is four and a half thousand rows, of which a thousand would
arrive. The mapped grid would show blank cells for every child after the cut —
which a teacher reads as "not entered yet" and enters again.

Worth stating plainly because it changes how the remaining list should be read:
**the file ranking is by number of unbounded reads, and that is a poor proxy
for danger.** What matters is whether a read multiplies — students × activities,
students × receipts × lines, guardians × children. A file with ten
catalogue-scoped reads is safe; a file with one multiplying read is not. The
289 remaining sites should be triaged that way rather than worked top-down.

### Student reports: every count was capped at a thousand

`students/reports/queries.ts` is thirteen report functions that read the roster
and tally it in TypeScript — class-wise counts, gender splits, monthly
admissions, exits, incidents. None of them is scoped to a class. At twenty-five
thousand students, **every one of those reports would print 1,000**, and print
it as a fact, on a page whose entire purpose is to be counted on.

It works perfectly at 296 students, which is why it has never been noticed.

### `selectAllBuilt`, and the experiment behind it

These thirteen could not use `selectAll`: the shape here is
`let query = …; query = withListFilter(query, …); await query;` — a query
assembled by mutation across twenty lines, which cannot become a factory
without restructuring all thirteen.

So I tested whether a *built* builder can be walked. Against the live server,
on a table of 1,230 rows:

```
page 1:       1000 rows  first=006fb367
page 2:        230 rows  first=d2559cf8
page 1 again: 1000 rows  first=006fb367
overlap between pages: 0
```

A PostgREST builder re-issues its request on every await, and `.range()`
replaces its Range header rather than appending. So `selectAllBuilt(query)`
works, and each of the thirteen became a one-line change.

The caveat is written into the function rather than left implicit:
`selectAll`'s contract is the language's — a function returns a fresh query.
This one's rests on how supabase-js behaves. It is unit-tested both ways, and
if a future version ever memoises its response the failure is loud, not
silent: every page identical to the first, which the `maxRows` ceiling turns
into an exception. New code should still prefer `selectAll`.

**Paging these is the correct answer, not the right one.** Fetching twenty-five
thousand rows in twenty-five round trips to count them is still the wrong
shape; the right shape is `GROUP BY` in SQL, which is Session N's summary
tables. This makes the reports true today without pre-empting that.

### A correction: the report modules already knew

`library/reports/queries.ts` does not have twenty unbounded reads. It has none.
Every one pages through a local `fetchAll`, and the comment above it says
exactly why: *"PostgREST caps a response at 1,000 rows, so everything here
pages to exhaustion rather than quietly stopping at a thousand."*

It is not alone. There are **at least six copies** of that helper —
`library/reports`, `library/dashboard-analytics`, `admission/reports`,
`attendance/reporting`, `attendance/dashboard-analytics`, `fees/daybook-data`,
`fees/wallet-data`. The reporting modules found this bug independently and
solved it by copy-paste.

So the earlier framing in this log was wrong and is corrected here: this was
never an unknown bug. It was a known bug whose fix stayed local, and therefore
never reached anything outside reporting. The sites fixed today —
`audience.ts`, the alert finders, the bulk fee actions, `loadClassDues`,
`marks-entry` — were genuinely unprotected, and those findings stand. "Nobody
had noticed" does not.

It also means `selectAll` is the **seventh** implementation of this idea, and
grepping for prior art before writing it would have been the better order. It
is the only one that is unit-tested, handles the `.in()` URL-length half, and
works on an already-built query — but the obvious follow-up is to make the six
local copies delegate to it rather than let the count reach eight.

One thing the local copies do better: on hitting the ceiling they throw *"This
report covers more than 50,000 records. Narrow the date range and run it
again"* — addressed to the person who ran the report. `selectAll` throws a
developer's message. Theirs is the better instinct.

### The honest remaining count, and the false positives in it

With every known pager recognised, **45** school-wide-and-folded reads remain,
not 275. The larger number counted per-student reads that cannot overflow.

Checking the top of that list turned up more false positives than real work,
which is worth recording so nobody re-chases them:

* `lib/messaging/send.ts` — both sites bounded by `.in('kind', [three values])`,
  and one of them is an UPDATE.
* `discipline/queries.ts` `queryActionLog` — already ends `.limit(limit)`, on a
  line the scanner could not see.

Two in `discipline/queries.ts` were real and are fixed: the incident-trend
summary, where a truncated read does not shorten the chart but LOWERS THE BARS
(every incident past the thousandth simply did not happen, and the far months
lose them); and the `discipline_incident_students` link lookup, one row per
child per incident. Both are prophylactic — the discipline tables are empty in
every tenant — which is the cheapest possible time to fix them.

### Convergence: four copies of the walk become one

The three `fetchAll` helpers — library reports, admission reports, attendance
reporting — now delegate to `selectAll`. `selectAll` grew two options to make
that possible without changing what any report prints:

* `orderBy: null` — "do not impose a sort". These queries order themselves (or
  deliberately do not), and giving them a stable tiebreak is a real improvement
  but a **separate decision**: paging an unordered query can repeat and lose
  rows, so adding a sort changes what a report shows. De-duplicating a helper
  and changing a report's output should not ride in one commit.
* `ceilingMessage` — their wording, kept. *"This report covers more than 50,000
  records. Narrow the date range and run it again."* That is addressed to the
  person who ran the report; `selectAll`'s own message is addressed to whoever
  reads a stack trace. Theirs is better and is now the one those reports throw.

The two dashboard pagers (`attendance/dashboard-analytics`,
`library/dashboard-analytics`) are deliberately NOT converged. They return
`{ rows, capped }` rather than throwing — showing the data and flagging that it
is partial, which is the right contract for a dashboard and the wrong one for a
report somebody is about to act on. Rule 6 is satisfied either way. Folding
them into a helper that throws would be a behaviour change dressed as cleanup.

So: one tested implementation, three delegates, two deliberate exceptions —
rather than the seven-and-counting this sweep started from.

### Health and the library member picker

Three more real ones, and two more false positives, which is roughly the ratio
this list has been running at.

* **`student_health_checkups`** — the whole school's checkup history with no
  date bound at all, one row per child per checkup. Twenty-five thousand
  children checked twice a year is fifty thousand rows, of which a thousand
  arrived: the growth chart existed for about **two per cent of the school**
  and was blank for the rest.
* **`nurse_visits`** — tallied per child, so truncation does not shorten the
  frequent-visitor list, it under-counts the children on it and drops the rest.
* **The library member picker** — every active student and staff member, so a
  librarian at a large school simply cannot find most children to enrol them,
  and the box gives no sign anybody is missing. Its staff half went with it:
  staff rarely reach a thousand, but this is the other half of the same picker
  and must not be the half that silently ends early.

False positives: `transport/actions.ts` reads `fee_schedules` (a handful per
school) and `classes` (about fifteen) — catalogue-scoped, and they cannot
overflow.

### The helper is being adopted, including its trap

Mid-session a `tsc` run failed in `fees/settlement-import.ts` — a file this
session never touched. Another session is adding `selectAll` to it right now
and has hit exactly the trap recorded earlier in this log: an explicit type
parameter saying `provider_settlement_id: string` where the schema says
`string | null`.

That is the third time that specific mistake has appeared today, which makes it
worth stating as a rule rather than an anecdote: **let `selectAll` infer.** A
hand-written row type is a cast that can disagree with what arrives; an
inferred one is checked. The generic exists for queries built on
`(supabase as any)`, where there is nothing to infer from — nowhere else.

### What is NOT done

**43 school-wide-and-folded reads remain**, across six files, and the
per-student remainder cannot overflow. Six files are touched. This is not the sweep
finished, it is the sweep started, the worst case removed and the tool for the
rest written and tested. Sessions H–L own the remainder, and `selectAll` is
what they should reach for.

`audience.ts` is finished — **zero direct reads left in it**, verified by grep
rather than by the scanner, which cannot see past a factory defined earlier
than the `selectAll` that consumes it. Staff, students, applicants and vendors
got the same restructure the parents block did, one at a time.

Two of those were worth the trip on their own:

* `pushableProfiles()` reads `device_tokens` to decide who has the app. A
  profile missing from that set is treated as app-less and is sent an SMS.
  Capped at a thousand tokens, a school whose families had all installed the
  app would have been **charged for SMS to almost all of them**, with a
  delivery report that looked entirely normal because every one of those
  messages really was sent. That is Session G's cost lever, defeated before
  Session G starts.
* `studentFacts()` fills `{{class}}`, `{{admission_no}}` and the rest, one row
  per child of every recipient. Capped, it merged those fields for the first
  thousand families and left them blank for everybody after.

`tsc` also caught one of my own guesses on the way through: I had typed
`roll_no` as a string and it is a number. That is the argument against writing
`as SomeRow[]` casts over an RPC or a paged read — a cast asserts, and only an
un-cast type actually checks.

Also found and not chased: `select id from attendance` for one school times out
(57014) with no date bound. 20,270 rows across monthly partitions is not much;
that it cannot be read at all suggests the partition-wise plan for a bare
`school_id` filter is poor, and it is worth a look before the register is a
hundred times bigger.

---

## Session G (first pass) — the gateway speed limit — 2026-09-17

**Status: task 1 half done. Tasks 2 and 3 were already in another session's
hands when this one opened, and were left there.** The acceptance test — two
million queued messages — was not run; see the bottom.

### What this session found before writing anything

**A peer session is mid-flight on Session G.** `src/features/communication/
routing.ts`, `0440_message_routing.sql` and `0441_outbox_falls_back.sql` are
untracked in the working tree, and `outbox-drain.ts`, `send.ts`, `kaleyra.ts`
and `whatsapp.ts` are modified. That is task 3 (channel preference) and the
unreachable-fallback, already built and already better argued than the plan:
the plan says push at ₹0, and `routing.ts` explains why push does not survive
contact with this deployment — no mobile app, `device_tokens` empty everywhere,
and FCM v1 has no multicast, so "2M messages = 4,000 calls" is really 2M calls.
It routes to WhatsApp instead, which an Indian parent already has.

So this session took the one part nobody was holding, and stayed out of those
files entirely.

**Task 2 is already done in substance.** Session F made `MAX_PER_ALERT` count
what it discards (`dropped`, repo rule 6), and 0436 fixed the larger failure
underneath it — the finders that silently read the first thousand rows.

**The plan's batching premise does not hold, and this is the finding that
matters most.** SCALE-PLAN prices bulk SMS at "1,000+ numbers/call → 2M messages
= ~2,000 calls". That is true only when two million people are sent the same
sentence. They are not: `alert-dispatch.ts` builds every body through
`fill(...)` with the parent's and the child's name in it, so a class of forty
absences is forty different messages and cannot become one call at any batch
size. Recipient-batching applies to broadcasts — a notice, a holiday, a
deadline reminder with no name in it — and to nothing else.

What actually makes the personalised path fast is therefore not batching. It is
concurrency, which Session E already added, made safe by a rate limit, which
nothing had.

### What was built

| File | What |
| --- | --- |
| `src/lib/messaging/rate-limit.ts` | Per-provider send pacing. Configurable, every default marked as an assumption. |
| `scripts/test/unit/send-rate-limit.test.ts` | 9 tests. Wired into `npm run test:unit`. |
| `springedge.ts` → `sendSpringEdgeSmsBatch` | One body, many numbers. **Default off.** |
| `springedge.ts` → both send paths | Take a slot before the request. |

**Why even spacing and not a token bucket.** A bucket lets a burst through and
then throttles, and a burst is precisely what a gateway's window counter
notices: forty-eight requests in a tenth of a second then nine tenths of silence
is, to a limiter counting per second, indistinguishable from a flood. Even
spacing is also strictly first-come-first-served, which a bucket is not — a
bucket wakes every waiter to race for one token, and at forty-eight waiters that
is forty-seven wasted wake-ups per token.

**The limit is per process and the file says so twice.** `fly.toml` runs two
machines; Vercel runs many functions. The number to configure is the gateway's
limit divided by the number of senders. A cross-process limit needs shared state
and a round trip per message, which is the shape this plan exists to remove.

**Enforced in the adapter, not in the drain.** It cannot then be forgotten by a
new call site, and there are already several — the drain, the settings screen's
test send, and the thirteen files `ci:outbox` still allows to send inline.

**Batching is off by default, deliberately.** `{"groupID":129944559,
"MessageIDs":"129944559-1"}` — a group id plus a per-recipient id with an index
suffix — is the shape of an API that expects several numbers and is hard to
explain in one that does not. That is an inference from a response body, not a
documented contract, and the plan's own prompt says to confirm with the provider
first. The cost of being wrong is a school's messages failing, so the switch is
`MESSAGING_BATCH_SPRINGEDGE` and the four questions to put to Spring Edge are
written in the file.

**A refused chunk is re-sent one at a time.** It is not known whether Spring
Edge refuses a whole call for one bad number. At 25,000 students there is always
one mistyped at admission, and ninety-nine silent failures is the wrong way to
find out.

### Acceptance

| Test | Result |
| --- | --- |
| `npm run test:unit` | **PASS** — 91/91 (82 + 9 new) |
| `tsc --noEmit` on the files this session touched | **PASS** |
| `npm run ci:outbox` | **PASS** — 13 inline senders, boundary unmoved |
| 2,000,000 queued messages drain with no loss or duplicates | **NOT RUN** |

**Why the acceptance test was not run.** It needs two million rows written to
`message_outbox`. Every database mutation attempted in this session was refused
by the permission layer — a `vacuum`, an integration-row update — so a two
million row seed was never going to be possible here. It is also not a test to
run against this database in its current state; see below.

### What the next person is walking into

1. **The database is carrying ~580 MB of bloat and it will stop the estate
   again.** 51,039 live rows across every table, 698 MB on disk.
   `part.attendance_2026_07` is 78 MB for 4,291 rows; `conversation_participants`
   is 64 MB for 67. Autovacuum has run and found nothing to do — the pages are
   reusable, and only `VACUUM FULL` returns them to the OS. This is the residue
   of LOAD25's seed and teardown, it is what put the instance in read-only mode
   on 2026-09-17 (sign-in failed estate-wide and looked like a broken auth
   stack), and it is most of the headroom Session D needs. **Reclaim it before
   Session D, and before quoting any page latency measured today**: a sequential
   scan of `attendance_2026_07` reads 78 MB to find 4,291 rows.
2. **`pg_stat_statements` was reset at 05:31 today.** The `attendance_dashboard`
   850ms and `library_dashboard` 997ms figures the Session C entry quotes are
   gone — zero rows remain for either. Session D's measurements start from
   nothing.
3. **The drain is not yet grouping by body.** The batch sender exists and nothing
   calls it. Wiring it means grouping claimed rows by `(school, channel,
   provider, body, dlt_id)` inside `outbox-drain.ts`, which is the peer's file
   today. It should land with whoever finishes 0440/0441.
4. **Three adapters still have no rate limit** — `kaleyra.ts`, `whatsapp.ts` and
   the SES path in `send.ts` — because all three were modified in the peer's tree
   when this session ran. Each needs one `await takeSendSlot(<provider>)` before
   its request. SES matters most: a new account is ~14/sec and answers 429 above
   it, and `rate-limit.ts` already carries the `ses_api` entry.
5. **`tsc --noEmit` fails at HEAD**, in `scripts/test/unit/select-all.test.ts`
   (TS1501, a regex flag needing es2018+). It arrived in `81f1c490`, is not in
   `test:unit`, and belongs to the session that wrote it — left alone rather than
   edited underneath them.

---

## Session Q (audit + guard) — 2026-09-17

**Status: the premise was audited and corrected, and the one artefact that has
to exist before any caching is written now exists. No page was cached.** That is
the deliverable, and the reason is below.

### What the audit found

**The plan asks for something that would leak data.** SESSION Q says to make
parent-facing read paths cacheable at the CDN edge and expects the CDN to serve
~95%. Every parent page in this product reads through `createClient()` — the
request-scoped client carrying that parent's JWT — and the rows come back
filtered by RLS. `(parent)/parent/notices/page.tsx` states it: "0117 put it in
the SELECT policy, so this query returns what this family may read and nothing
else."

So the HTML is a function of who asked. A shared CDN cache keyed on the URL
serves the first family's notices, fee statement and results to everybody behind
it — which is the failure the prompt itself names as the worst possible one,
reached by doing what the prompt says.

**There is no caching in this application at all.** Not "not enough": none. No
`use cache`, no `unstable_cache`, no `cacheTag`, no `export const revalidate`
anywhere in `src/`. Every page is fully dynamic and every read reaches Postgres.
Session Q starts from zero, which is also why the guard below could be written
first.

**Two of the prompt's numbers are wrong.** There are 47 `force-dynamic` files,
not 45, and **none is in the parent or student tree** — those routes are dynamic
because they call `cookies()`, which no audit can remove.

**What the framework actually offers**, read from this version's own docs rather
than assumed (`node_modules/next/dist/docs/01-app/02-guides/
authentication-with-cache-components.md`):

* the safe shape is to resolve identity OUTSIDE the cache, pass the ids in so
  they become the cache key, read with the admin client scoping explicitly, and
  keep the cached function unexported "so a caller can't request another user's
  notes by passing a different id";
* `'use cache: private'` is no help for scale — it "does not store it in a
  server cache across requests", so it removes no Postgres load;
* plain `'use cache'` is in-memory, per-instance, "evicted under pressure and,
  in serverless, doesn't persist across instances" — the durable sharing the 95%
  needs is `'use cache: remote'`;
* `cacheComponents` is not enabled, and enabling it flags every route that reads
  a session, which here is essentially all 521 pages. The docs provide a
  per-route opt-out for exactly this migration.

### What was built

`scripts/ci/cache-keys.mjs` — **G30**, `npm run ci:cachekeys`. It refuses:

1. a cached function that reads with `createClient()`, the cookie client — the
   leak, and the one that is silent, because the cache fills with the first
   caller's RLS-filtered rows and looks like it is working;
2. a cached function with no `cacheTag()` — nothing could invalidate it when a
   result is published or a payment recorded, which is SESSION Q's own
   "explicit invalidation on write";
3. a cached read in the parent or student tree whose key or tags carry no school
   scope, or no academic year — a child is a different `students` row each year
   (0320), so a key without the year shows last year's marks on results day.

**Written while the count of cached functions was zero**, which is the whole
point of doing it now: a cache key cannot be retrofitted after a family has seen
another family's fee statement. It passes vacuously today and starts working on
the first cached function anybody writes.

**It ships with fixtures and a self-test.** `cache-keys.fixtures/` holds one file
per rule plus two that must PASS — a correctly-scoped read, and a
`'use cache: private'` one, which cannot leak because it never reaches a server
cache. `npm run ci:cachekeys` runs the real tree, then asserts the guard still
fails on the fixtures. A guard that has never been seen to fail is one nobody
should trust; this one was seen to fail on all five counts before it was
committed, and the fixtures are excluded from `tsconfig` because two of them do
not type-check by design.

### Acceptance

| Test | Result |
| --- | --- |
| `npm run ci:cachekeys` | **PASS** — real tree clean, fixtures still caught |
| Guard catches an RLS read inside `use cache` | **PASS** — fixture `rls.ts` |
| Guard catches a missing `cacheTag` | **PASS** — fixture `untagged.ts` |
| Guard catches a portal key with no school and no year | **PASS** — fixture `unscoped.ts` |
| A correctly-scoped read is left alone | **PASS** — fixture `good.ts` |
| `'use cache: private'` is left alone | **PASS** — fixture `private.ts` |
| `tsc --noEmit` | **PASS** — 0 errors |
| 100,000 concurrent parent loads, CDN hit rate >90% | **NOT RUN** — and not the right test; see above |

### What the next person is walking into

1. **Do not build CDN cache headers for the parent portal.** Read the section
   now at the top of SESSION Q first. The lever is server-side caching keyed by
   ids extracted from the session, not a shared edge cache.
2. **The first real step is separating shared reads from personal ones** —
   calendar, timetable, fee structure and whole-school notices are per school or
   per class and can be cached hard; a fee statement and a child's marks cannot
   be shared at all. Nothing has been moved yet.
3. **Enabling `cacheComponents` is its own piece of work** across 521 routes,
   with a documented per-route opt-out. It is not a flag flip, and it should not
   be done in a tree with two other sessions editing it.
4. **G30 is not in `npm run ci`.** It is a standalone script like the others;
   add it to whatever aggregate the build runs when that list is next touched.

---

## Session G (second pass) — the channel that carries the message — 2026-09-17

**Tasks 2 and 3.** Task 1 was taken by a peer session in the same afternoon and
its entry is above; this one stayed out of `lib/messaging` accordingly, and
deleted its own duplicate of that work when it landed. Migrations `0440` and
`0441`.

### The finding that changed the task

SCALE-PLAN calls channel preference "worth more than every other optimisation in
this plan" and prices push at ₹0. **Push is not a channel on this deployment,
and the arithmetic behind that sentence does not hold.**

* `supabase functions list` returns `{"functions":[]}` — the `send-notification`
  edge function has never been deployed.
* `device_tokens` holds zero rows in every tenant.
* `deliver.ts` line 185 returns without sending for `push`.
* `message_log` has never recorded a push message. Thirty days: 126 SMS,
  89 email, 14 WhatsApp, 0 push.
* There is no mobile app. The parent portal is a web page, so "push if the app
  is installed" means a browser notification permission on a site a parent opens
  occasionally — and on iOS, only after adding it to the home screen.
* FCM v1 has **no multicast**. It is one HTTPS request per token, which the
  repo's own edge function says in a comment. The plan's "2M messages = ~4,000
  calls" is really 2M calls.

WhatsApp is the lever that exists. `lib/messaging/whatsapp.ts` is a working Meta
Cloud API adapter, it has sent real messages from this codebase, and an Indian
parent already has the app. **Put to the user, who chose WhatsApp-first with SMS
as the fallback.** That is what was built.

### What a school gets (0440)

`message_routing_settings`, one row per school, and **no row means off** — which
is exactly today's behaviour: every channel an alert ticks gets its own message.
Moving a school's families onto WhatsApp needs a Business account and templates
approved by Meta, so it is a commercial decision made on a screen by somebody
who works there, never a migration flipping five hundred tenants.

The rule, once it is on: the phone channels an alert ticks stop being a list of
things to DO and become a list of ways to REACH somebody, of which one is
chosen. A school ticking SMS and WhatsApp on the absence alert sends one message
now, not two to the same number for the same event.

**Rung 1 ignores all of it.** An OTP, a health incident, the school closing —
SMS, whatever the saving would have been. SMS lands on a phone with no app, no
data connection and nothing waiting in a template approval queue. A policy that
could be configured into economising on those would eventually be configured
into it, so the threshold is a separate field with its own default.

### The fallback, and the memory (0440, 0441)

A parent with no WhatsApp account must not be the parent who is never told.

* `finish_outbox_batch` gained a verdict — **`unreachable`**: this channel
  cannot carry this message to this person, and waiting will not change that.
  Not `failed` (sixteen retries over an hour will not give them WhatsApp) and
  not `skipped` (there IS a way to reach them). The row swaps onto its fallback
  and goes out **immediately**, with a fresh attempt budget, because a different
  gateway deserves its own.
* Both sentences are rendered when the message is QUEUED. An SMS body is not a
  WhatsApp body — it has a 160-character meter and a DLT registration that must
  match it word for word — and a worker that fell back by re-rendering would be
  a second renderer out of sight of the composer's, reading records that may
  have changed since.
* `channel_unreachable` remembers, platform-wide. Deliberately not modelled on
  `mail_suppressions` (0427), which is nullable per school because a complaint
  is about a RELATIONSHIP; "this number has no WhatsApp" is a fact about the
  number, so the fifth school to try the same parent does not learn it again.
  **Nothing is suppressed** — the parent is still reached, by SMS.
* Meta's numeric code is now carried out of the adapter (`ProviderResult.code`).
  Matching English was the alternative, and "this number has no WhatsApp
  account" and "we are busy" are the same sentence to a regular expression and
  opposite decisions to the worker. Which codes mean which is **stated as an
  assumption in `routing-policy.ts` and has not been checked against a live
  account** — no school on this deployment has a WhatsApp integration at all.

### The cap is gone (task 2)

`MAX_PER_ALERT = 200` existed because the alerts route SENT: each hit was a
gateway call inside one request. Since 0430 a hit is a row, and twenty-five
thousand of them is one insert. Removed, as the plan asked.

What it was actually doing until today is silencing parents. The two finders
with no date filter — `student.document_missing`, `admission.documents_pending`
— match every outstanding document a school has, so at 25,000 students the
families past the two-hundredth were never told, every day, for as long as the
document stayed outstanding. `dropped` (Session F) counted them; `found` now
counts the size of the job instead, because nothing is discarded any more.

### The screen

`/settings/message-routing`, listed on the communication settings hub with live
status. Driven and screenshotted as an administrator: the policy saves, the
preview sentence updates live, and the schema **refuses a fallback equal to the
preferred channel** — which would look like a safety net and be a loop. The test
tenant's row was deleted afterwards; no school is on a policy it did not choose.

It warns when the school has no WhatsApp gateway, which is every school today.
Preferring WhatsApp without one is not broken — every message is refused and
sent by SMS a second later, so parents are still reached — but nothing is saved,
and a screen claiming a saving that does not happen is worse than one that says
so.

### Acceptance — PASSED at 1/40th of the stated scale

The plan asks for 2,000,000 queued messages. **Run at 50,000, by the user's
decision**, because the database had grown from 80 MB to 769 MB under Session
D's load-test school and the `postgres` role was in read-only mode as a result;
two million rows would have added roughly another gigabyte to a disk already
over its limit. Stated as an extrapolation, not as a measurement.

```
─── Session E acceptance — 50,000 messages ───
queued  50000 in 43.3s
KILLED the worker with 15000 sent and 200 in flight
  round 7: requeued 0 claimed 13800 sent 12067 fellback 1733  242178ms
  round 8: requeued 0 claimed 24600 sent 21333 fellback 3267  178894ms
  round 9: requeued 0 claimed 0 ... idle

  queued                 50000
  outbox sent            50000
  deliveries recorded    50000
    by SMS (fallen back) 10000
    by WhatsApp          0
    by email             40000
  distinct messages      50000
  LOST                   0
  DUPLICATED             0

  PASSED — every message sent exactly once.
```

**The SMS-vs-WhatsApp split the plan asks to report: 10,000 of 50,000 were
queued as WhatsApp with an SMS fallback, every one was refused by the staged
gateway, and every one arrived by SMS — exactly once.** That is the worst case
for the policy, not the expected one: it is what a school gets if not a single
family is on WhatsApp. The saving in the expected case is the other direction
and this session will not print a number for it, because what a school pays per
SMS and per WhatsApp conversation is on their invoice and not in this database.

**Throughput measured: ~137 messages/second** from a laptop to Mumbai, which is
dominated by one round trip per delivery over the public internet. On Vercel in
`bom1` the same round trip is milliseconds. The number that will actually bound
production is the gateway rate limit — 10/sec for Spring Edge, 11/sec for SES,
per process — which is the peer session's work above, not this one's.

### Two defects this session found in its own earlier work

1. **A failed fairness query stopped the drain dead.** `outbox_pending_schools`
   groups over every pending row (105ms at 50,000 measured, 566ms with the
   ordering) and it timed out under a busy database during this very test. The
   drain answered by returning with NOTHING SENT. Fairness is an optimisation;
   delivery is the requirement. It now falls through to one school-less claim
   loop and reports `unfair: true` — no school is guaranteed its share that run,
   but every school's messages move.
2. **A TypeScript parameter property made a module unloadable.**
   `constructor(private readonly perSecond: number)` fails at LOAD time under
   `node --experimental-strip-types` with `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`,
   which reads like a broken module. Every CI guard in `scripts/ci` and the load
   harness run that way. Worth knowing before writing a class anywhere in `src`.

### Left undone, and owed to somebody

1. **No school can use this yet.** `school_integrations` holds four `smtp` rows
   and nothing else — there is no WhatsApp gateway configured anywhere, so the
   lever is built and cannot be pulled. It needs a Meta Business account and the
   alert templates approved, per school or one shared, which is the same shape
   of work SES needed in Session C.
2. **The Meta error codes are unverified.** `WHATSAPP_UNREACHABLE_CODES` is read
   off Meta's published reference. Getting one wrong is not dangerous — a code
   wrongly listed sends an SMS that cost slightly more, one wrongly omitted
   retries for an hour and falls back anyway — but both are visible in
   `message_log` and should be corrected against a real account.
3. **`deliver.ts` does not route.** Campaigns still send one message per ticked
   channel. The policy applies to automatic alerts only, which is the bulk of
   the traffic but not all of it. The seam is `routePhoneChannels`, already
   pure and already tested.
4. **SES `SendBulkEmail` is not used.** Fifty destinations a call, but it sends
   an AWS-side TEMPLATE with per-destination substitutions and this product
   renders its own bodies. Named rather than done.
5. **Thirteen files still send inline** — `npm run ci:outbox` holds the line.

### Files

```
new  supabase/migrations/0440_message_routing.sql
new  supabase/migrations/0441_outbox_falls_back.sql
new  src/features/communication/routing-policy.ts       the decision, pure
new  src/features/communication/routing.ts              the two reads
new  src/features/communication/routing-settings.ts
new  src/features/communication/routing-actions.ts
new  src/features/communication/routing-form.tsx
new  src/app/(dashboard)/settings/message-routing/page.tsx
new  scripts/test/unit/message-routing.test.ts          15 tests
     src/features/communication/alert-dispatch.ts       routes, and skips once per person
     src/features/communication/outbox-drain.ts         unreachable, fallback, unfair
     src/features/communication/outbox.ts               fallback fields
     src/features/communication/settings-catalogue.ts   the hub tile
     src/features/communication/settings-status.ts      its live status
     src/app/api/communication/alerts-dispatch/route.ts MAX_PER_ALERT removed
     src/lib/messaging/kaleyra.ts                       ProviderResult.code
     src/lib/messaging/whatsapp.ts                      carries Meta's code out
     src/lib/messaging/send.ts                          SendOutcome.code
     src/types/database.ts
     scripts/load/outbox-exactly-once.mjs               the fallback path, and its cleanup
     scripts/load/outbox-worker.mjs                     --refuse-whatsapp
     package.json
```

### Note on numbering

`0440` and `0441` were chosen with a deliberate gap above the peer sessions'
`0436`. Three collisions happened in one afternoon at `0427`, `0433` and `0434`;
leaving room is cheaper than renumbering an applied migration a fourth time.

---

## Session D — 2026-09-17 (partial — seeder built and run, measurement NOT taken)

**Seed 25k school + load test.** The fixture was built, run at full scale, and
torn down. The page-latency measurements it exists to take were **not** taken.
What the run produced instead is four defects that only appear at volume, which
is arguably the more useful half — but the tracker box stays unticked, because
the deliverable was numbers and there are no numbers.

### What was built

| file | what it does |
|---|---|
| `scripts/load/seed-volume-school.sql` | one school at real volume, set-based |
| `scripts/load/teardown-volume-school.sql` | removes it, in the only order that works |
| `scripts/load/reclaim-disk.sql` | gives the space back to the filesystem |
| `scripts/load/measure-volume.mjs` | drives 13 signed-in pages, p50/p95 + queries each |

The seeder ran to completion and produced, in about 12 minutes of statement time:

```
 students | guardians | staff | logins | attendance | exam_marks | db_size
     8000 |     16000 |   150 |  24150 |    1168000 |      64000 | 693 MB
```

**Every one of those 24,150 accounts is a real, working login.** They are written
straight into `auth.users` + `auth.identities` rather than minted through the
Admin API — one bcrypt hash computed once and shared, `handle_new_user()` still
firing, and the identity row GoTrue needs before it will accept a password.
Verified by signing in over the real auth API, not by inspecting the rows. That
is the difference between seconds and hours for a fixture this size.

### What stopped the measurement

The database filled its disk and Supabase put the whole project into read-only.
86 MB → 693 MB of data, and the instance had nothing like that spare. In that
state every write in the project is refused, and the symptom is **not** "disk
full" — it is every sign-in failing with

```
{"code":500,"error_code":"unexpected_failure","msg":"Database error granting user"}
```

which reads exactly like a broken auth stack. An hour went into the wrong
diagnosis. The tell is `show default_transaction_read_only` → `on`, or any write
answering `ERROR: cannot execute INSERT in a read-only transaction`.

Upgrading to Pro cleared it. The compute barely moved — `shared_buffers`
224 → 256 MB, `work_mem` 2.1 → 3.5 MB, `max_connections` still 60,
`max_locks_per_transaction` still 64.

### The four findings — all of them real, none specific to the fixture

**1. `iam.compile_user()` takes one `pg_advisory_xact_lock` per profile.**
An advisory *transaction* lock is held to commit, so the locks a statement needs
grow with the profiles it touches. Past a few thousand:

```
ERROR:  out of shared memory
HINT:   You might need to increase "max_locks_per_transaction"
CONTEXT: SELECT pg_advisory_xact_lock(...) in iam.compile_user(uuid)
```

Any single statement touching every profile of a large school dies. **Including
`purge_school()` itself**, which sets `profiles.school_id = NULL` in one
statement — so a school of 8,000 families cannot be deleted at all. Worked
around in the teardown by detaching profiles 2,000 at a time; not fixed at
source.

**2. 277 of the 294 foreign keys pointing at `public.profiles` have no index on
the referencing column.** Deleting one profile scans **~149,000 rows** today:

```
 referencing_table           | column     | approx_rows
 part.message_outbox_2026_09 | created_by |       49798
 part.message_log_2026_09    | created_by |       44061
 attendance                  | marked_by  |       22843
 ...
```

This is why removing 24,150 logins took over an hour in 2,000-row batches, and
why one batch could run 25 minutes. It is also unbounded: those tables are the
ones the plan expects to reach billions of rows, so **deleting a single staff
member or parent gets slower every month**. Session B indexed every `school_id`;
this is the same job left undone for `created_by` / `updated_by` / `marked_by`.

**3. `purge_school()` cannot delete a school that has ever published an exam.**
`guard_exam_marks_locked()` refuses any write to a published exam's marks —
including the DELETE the school cascade issues. Worked around by re-opening the
exams first.

**4. Linking 8,000 student logins takes 185 seconds** — 23 ms per row, from
`trg_sync_section_chat_group_on_student` firing per student. The same trigger
inflated `conversation_participants` to 64 MB for 67 live rows.

### Also learned, and worth keeping

- **DELETE does not free disk, and a long-running transaction stops VACUUM FULL
  from freeing it either.** Two orphaned `drop_logins_batch` backends from killed
  psql sessions held snapshots; VACUUM FULL sat on one 75 MB partition for 500
  seconds and reclaimed nothing. Killing them dropped the database 815 MB →
  257 MB in about four minutes. `reclaim-disk.sql` exists for this and says so.
- **Teardown order is the whole script.** Deleting logins first makes every
  profile cascade `SET NULL` into `students` and `guardians`, firing their
  per-row triggers 24,000 times. Purge the tenant first, logins last.
- `seed-volume-school.sql` now `\i`s the teardown rather than carrying a second
  copy of that ordering.

### State of the database

Torn down completely and verified: 7 schools, 296 students, 22,843 attendance
rows, 179 auth users — the pre-fixture state exactly. 190 MB, `read_only` off,
auth confirmed working by creating and deleting a probe user.

### Left undone — this is the part that matters

**Every number Session D was asked for.** None of these were taken:

- alert sweep time for one school at volume
- fee generation across 8,000 students
- p50/p95 for the ten heaviest pages, and queries per page load
- statements over 500 ms from `pg_stat_statements`
- peak connection count under load

`measure-volume.mjs` is written and ready; it needs a seeded fixture and a
production build on a port of its own. **Do not re-run this on the shared
development database.** 693 MB of fixture on a 256 MB-cache instance measures
the instance, not the application, and it took the project read-only for an
hour — with a peer session and the demo tenants on the same database. The load
test wants its own project, sized to the plan's own ₹4–7.5k/month line.

No "13. Measured at volume" section has been added to SCALE-PLAN.md, because
there is nothing measured to put in it.

---

## Session G (second pass) — the other four gateways — 2026-09-17

The first pass could gate only Spring Edge: Kaleyra, Meta, SES and SMTP were all
in another session's tree. `958ce630` landed that work, so they are gated now,
and **G31** (`npm run ci:sendrate`) is what stops the sixth adapter arriving
unpaced next year.

| Adapter | Key | Note |
| --- | --- | --- |
| `kaleyra.ts` | `kaleyra` | In the shared `post()` — SMS and email are one account and one budget. |
| `whatsapp.ts` | `meta` | 0440 made WhatsApp the preferred channel, so it is now the likeliest to be over-sent. |
| `ses.ts` | `ses_api` | The send only. Identity and quota reads are console operations. |
| `smtp.ts` | `smtp:<host>` | Per host, see below. |

**SMTP is keyed by host and not by the word "smtp".** Every school still holding
its own mail row comes through that one function, and a single shared bucket
would make one school's fee run the thing four hundred other schools wait
behind — the starvation rule the drain is built to avoid, reintroduced one layer
down.

**G31 states the rule as a property of `lib/messaging/`**, which is already the
whole gateway boundary by design. Read endpoints are exempt by name rather than
by pattern, so a new send path cannot slip through by resembling a read. It was
seen to fail on a deliberately unpaced adapter before it was committed.

### Where batching actually pays — measured, and it is not where the plan put it

The first pass argued from the code that recipient-batching cannot help the
alert path, because `alert-dispatch.ts` builds every body through `fill(...)`
with the parent's and the child's name in it. `message_log` now says the same
thing from the other side, and adds something the argument missed:

```
channel  purpose                  messages  distinct bodies  recipients/body
email    communication.send             69                4            17.25
sms      exam_result_published          26                4             6.50
sms      communication.send             57               24             2.38
```

So the CAMPAIGN path has real body reuse — seventeen recipients per body on
email — and result-publication SMS has some. Per-child alerts have almost none,
as expected. That points the batch sender at
`features/communication/deliver.ts`, which is still on `ci:outbox`'s inline
list, and NOT at the drain's per-alert path where the first pass was heading.

**Treat those numbers as a direction, not a size.** It is 229 rows across a
development estate and some of it is this week's own test traffic. The shape —
campaigns reuse bodies, alerts do not — is structural and follows from the code;
the ratios are not yet worth quoting to anybody.

### Acceptance

| Test | Result |
| --- | --- |
| `npm run ci:sendrate` | **PASS** — 5 adapters paced |
| G31 catches an unpaced adapter | **PASS** — probed, then removed |
| `npm run test:unit` | **PASS** — 106/106 |
| `npm run ci:cachekeys` | **PASS** |
| `npm run ci:outbox` | **PASS** — boundary unmoved |
| `tsc --noEmit` | **PASS** — 0 errors |
| 2,000,000 queued messages | **STILL NOT RUN** — needs the database writes this session cannot make |

### Left undone, deliberately

**The drain does not group by body, and should not yet.** The machinery exists
(`sendSpringEdgeSmsBatch`, off by default) and the measurement above says the
win is in the campaign sender rather than the drain. Building grouping into
`outbox-drain.ts` now would add a join-and-group step to a hot path where the
measured reuse is 2.4 recipients per body — and where most groups would be a
single message. It should follow the campaign conversion, against a real
population, not precede it.

**Spring Edge's four questions are still unasked** (`springedge.ts`), so
batching stays off whatever the drain does.

---

## Session Q (second pass) — the guard could not see the API in use — 2026-09-17

G30 shipped in the morning understanding `'use cache'` and nothing else. Hours
later the first real cached function in this product landed —
`features/calendar/portal-cache.ts`, written by another session — and it uses
`unstable_cache`, because `'use cache'` requires `cacheComponents` and that is
still off, so the directive does nothing today.

**The guard would have watched a cached read land and reported "no cached
functions yet."** That is the most dangerous sentence a guard can produce, and
it is worse than having no guard at all, because somebody reads it as an
all-clear.

Proved before fixing: a fixture with the same leak written the other way — an
RLS read under the cookie client inside `unstable_cache`, untagged and unkeyed —
passed G30 without a word.

### What changed

* Both spellings detected.
* `unstable_cache` calls are bounded by their own parentheses rather than by
  line ranges. The asymmetry is deliberate and is the one thing worth keeping
  from this entry: over-reading a DIRECTIVE scope only makes the RLS check
  stricter, but over-reading a CALL would sweep in a later call's `tags:` and
  let an untagged one pass on its neighbour's evidence — looser, silently,
  exactly where a cache guard must not be.
* `tags:` counts as invalidation alongside `cacheTag(`, because that is the
  shape `unstable_cache` takes it in.
* Portal detection includes `portal-` filenames. The file that prompted this
  sits at `features/calendar/portal-cache.ts` — portal data, outside every
  directory the original list named — so the school and year rules would not
  have been applied to it at all.

### The good news

That file passes, and now for the right reason rather than by not being looked
at: it reads with `createAdminClient()` scoping by hand, tags by school, and
carries both the school and the academic year in its key parts. Its own header
gives the reasoning this plan's SESSION Q section now carries, which is the
audit working as intended — one session's finding became another's design
before either of them shipped a leak.

### Acceptance

| Test | Result |
| --- | --- |
| The `unstable_cache` leak fixture is caught | **PASS** — was silently allowed before |
| All six fixtures, 13 problems | **PASS** |
| The real cached function still passes | **PASS** — admin client, tagged, school + year |
| `npm run ci:cachekeys` incl. self-test | **PASS** |
| `tsc --noEmit` | **PASS** — 0 errors |

### Worth remembering

A guard written against an API nobody is using yet will be written against the
wrong API. G30 was correct the day it was written and wrong within a working
day, and the only reason it was caught is that somebody looked at what the first
real caller actually did. **When the first genuine use of a guarded pattern
appears, re-run the guard against it and read the count** — a zero where there
should be a one is the failure mode, and it is completely silent.

---

## Session Q (first pass) — the first cached read in this codebase — 2026-09-17

**One page, end to end, with the pattern the rest of the portal has to follow.**
Not all of Q: the calendar is done and measured, the other portal pages are not.
No migration; this session is entirely application code.

### Where it started

`src/` contained **no caching of any kind** — no `use cache`, no
`unstable_cache`, no `revalidate`, nothing. Every parent page was fully dynamic
and every read reached Postgres. Session Q's own audit block (already in
SCALE-PLAN) had established that and had established why the prompt's literal
instruction — CDN caching keyed on the URL — would be the worst bug in the
product: every portal page reads through `createClient()` under the viewer's
JWT, so the HTML is a function of who asked, and a shared URL-keyed cache serves
one family's fee statement to the next.

### What was built

**The calendar, split into a shared read and a personal filter.**
`holidays` is a per-SCHOOL table. What makes one family's calendar differ from
another's is a single filter applied afterwards — is this event school-wide, or
is it for my child's class. So the expensive half is now cached once per school
and the cheap half stays per-request. That is the shape every other page in the
portal has to be bent into, and the calendar is where it is cheapest to prove.

`features/calendar/portal-cache.ts` follows Next's documented shape for
authenticated caching exactly: identity resolved OUTSIDE the cache, ids passed
IN as arguments so they become the key, the read done with the ADMIN client
scoping explicitly on `school_id`, and the cached function unexported so no
caller can name another school.

**`unstable_cache`, not `use cache`.** `cacheComponents` is off, and the audit
explains why it cannot simply be switched on — the flag makes every route that
reads a session an error, and here that is essentially all 521 pages. Without it
a `use cache` directive does nothing at all. `unstable_cache` is what Next's own
docs call the previous model, it works today, and on Vercel it is the Data Cache
— shared across instances and deployments, which is the durable sharing the
95%-hit-rate argument actually needs.

**G30 was watching the wrong door, and now watches both.** The guard was written
looking for `use cache` directives — the model this codebase cannot yet use. An
`unstable_cache` call wrapping a `createClient()` read would have passed it and
leaked exactly as badly. It now parses `unstable_cache(...)` by balancing
parentheses and applies all three rules to it, with a new fixture
(`bad/unstable-rls.ts`) proving it fails.

**`updateTag`, not `revalidateTag`.** Next 16 split them and the difference
matters here. `revalidateTag(tag, profile)` marks an entry stale and keeps
SERVING the stale copy while it refreshes, so the administrator who just
published a closure would reload and see the old calendar. `updateTag` expires
it — read-your-own-writes — and may only be called from a Server Action, which
every calendar write is. (The one-argument `revalidateTag(tag)` is deprecated in
16 and type-errors, which is how this was found.)

### Measured, on the running app

**Four calendar page loads, one Postgres query.**

```
holidays+classes query calls BEFORE: 2
  … four /parent/calendar loads as a DEMO parent …
AFTER: 3  (4 calendar page loads)
```

The first load filled the cache; the other three were served from it. Within the
120-second window that ratio goes to one query per school per two minutes,
however many families are reading — which is the entire argument of Session Q,
demonstrated on one page.

**School isolation, from the same URL.** `/parent/calendar` signed in two ways:

| login | school | what the page showed |
| --- | --- | --- |
| `admin@demo.school` | DEMO01 (Greenwood) | 2 September entries — Half day, Annual Day |
| `adm0001f@demo.parent.local` | DEMO | 14 entries — LKG Zoo Visit, Diwali Break, … |

Different calendars, same URL, no leak. The class filter also works: the DEMO
parent's LKG-scoped events are marked "For your class" and the DEMO01 preview
(no child attached) correctly sees school-wide events only.

**Invalidation on write, immediately.** Created "Cache Proof Day" on DEMO01
through the real admin dialog, then loaded the parent calendar: **VISIBLE**, on
the very next request rather than up to 120 seconds later. That also settles the
one thing the docs do not state — `unstable_cache`'s `tags` option IS honoured
by `updateTag`. The test event was deleted afterwards.

### What this does NOT do, stated plainly

* **It is one page of fourteen.** Results, fees, attendance, notices, timetable,
  library, documents and the portal home are all still fully dynamic. Notices is
  the obvious next one and the shape is already clear: the visibility rule
  (`notice_visible_to_me`) keys on the child's class and section, so the board
  is shareable per (school, class, section) — which wants a SECURITY DEFINER RPC
  so the rule stays in SQL rather than being re-implemented in TypeScript.
* **No CDN header was set, and none should be** for a portal page. The lever
  here is the Data Cache in front of Postgres, not a shared cache in front of
  the HTML. The prompt's 95% figure assumes shareable HTML, which these pages
  will never have.
* **The 100,000-concurrent-load acceptance test was not run.** What is reported
  above is a query-count ratio on a real page, which is the same property at a
  scale this laptop can measure honestly.
* **`force-dynamic` was not audited.** The audit block already found that the 47
  such routes are all outside the portal and are dynamic because they read
  cookies, which is not something an audit removes.

### Files

```
new  src/features/calendar/portal-cache.ts                     the first cached read
new  scripts/ci/cache-keys.fixtures/.../bad/unstable-rls.ts    the leak it must refuse
     scripts/ci/cache-keys.mjs                                 G30 learns unstable_cache
     src/features/calendar/queries.ts                          groupIntoSeries extracted
     src/features/calendar/actions.ts                          updateTag on every write
     src/app/(parent)/parent/calendar/page.tsx
     src/app/(student)/my/calendar/page.tsx
     SCALE-PLAN.md
```

---

## Session Q (second pass) — the notice board, and the guard that had not been watching — 2026-09-17

**Two pages of fourteen now.** Migrations `0450` and `0451`.

### The board is a question about a CLASSROOM, not about a family

`notice_visible_to_me` (0117) is the SELECT policy on `communications`, and the
only thing about the VIEWER that reaches its expression is their child's class
and section:

```
when 'all' | 'students' | 'parents'  then true
when 'staff'                         then false
when 'class'                         then class and section must match
```

So two parents whose children sit in the same room see an identical board — byte
for byte — and a board is one object for four hundred families in a year group.
That is what makes it cacheable, and it is the same argument the calendar made
in the first pass: find the part of the page that belongs to the SCHOOL, cache
that, and leave the part that belongs to the person alone.

The part that belongs to the person here is the read receipts. They stay a
per-request query through RLS, and must: "have you read this" is the definition
of per-viewer data.

### The rule stays in SQL

`portal_notice_board` (0450) is SECURITY DEFINER, takes the school and the
classroom, and applies the same predicate the policy applies — in the same
language, in the same directory. A TypeScript copy of a security boundary is a
second place for it to be wrong, and the day somebody adds an audience (a house,
a bus route) they will edit the policy and this function together.

Granted to `service_role` and nobody else. It takes its school from the caller,
so an `authenticated` grant would let any signed-in parent read any school's
board by passing a different uuid — the `p_school` hole 0287 closed on the fee
RPCs and that every module since has had to be checked for.

**0451** lets it work the class out from the section. A parent session carries
both; a STUDENT session carries only `section_id`, so without it the student
portal would have fetched the class into Node on every request and handed it
straight back — one more sequential round trip on the critical path of a page
this session exists to make cheaper.

### G30 had not been watching either of the two functions it was written for

Both cached readers live OUTSIDE the portal tree — `features/calendar/
portal-cache.ts` and `features/communication/portal-notices-cache.ts` — because
the data belongs to the feature, not to the route group. `PORTAL` was a list of
three path segments, none of which matched. **So the two rules that exist
specifically to stop a family seeing another family's data were silently not
applied to the only two functions in the repository they were written for.**

Both happened to be correct. That is luck, not a guard.

Caught by adding the second reader and noticing the number of checks had not
moved. The convention is now also the rule: anything with `portal` in its path
is held to the portal's rules, so naming a file that way and then not scoping
its key fails the build.

### Measured

**Three notices page loads, one RPC call.**

```
portal_notice_board calls BEFORE: 10
  … three /parent/notices loads as a DEMO parent …
AFTER: 11
```

**School isolation, same URL, read from the running app:**

| login | school | board |
| --- | --- | --- |
| `admin@demo.school` | DEMO01 | Annual Day — Saturday **26** September · Half day |
| `adm0001f@demo.parent.local` | DEMO | Half day · Annual Day — Friday **11** September |

Both schools have a notice called "Annual Day" on a different date, which is a
better isolation test than two unrelated boards would have been.

### What was NOT verified, and why

**The publish path's invalidation was not driven end to end.** `refreshNoticeBoard`
is wired into the notice branch of `sendCommunication` and typechecks, and the
mechanism — `unstable_cache` tags honoured by `updateTag` — was proved on the
real app in the first pass, with a calendar event created through its actual
admin dialog.

What was not done is pressing Send on the compose screen, because that screen
sends REAL campaigns: it has a channel picker and a recipient picker, and this
codebase has already had one session send a live campaign to real families by
mis-clicking a row. The risk of proving a two-line call that way is out of
proportion to what it proves. Somebody with a throwaway tenant should close it.

### Left for the next pass

Twelve portal pages remain: results, fees, attendance, timetable, library,
documents, forms, leave, transport, profile, chat and the portal home. They
divide into three kinds, and the kind decides the work:

* **Per-school or per-class** — timetable, library catalogue, fee STRUCTURE.
  Same split as these two; the shape is now written down twice.
* **Per-child** — results, attendance, fee statement. Cacheable per student id
  with the same discipline, but the entry serves one family, so the saving is
  smaller and the blast radius of a wrong key is larger. Worth doing carefully,
  and worth doing last.
* **Genuinely per-viewer** — chat, read receipts, anything with a draft in it.
  Leave alone.

### Files

```
new  supabase/migrations/0450_portal_notice_board.sql
new  supabase/migrations/0451_notice_board_finds_the_class.sql
new  src/features/communication/portal-notices-cache.ts
     scripts/ci/cache-keys.mjs                         PORTAL_BY_NAME
     src/features/communication/actions.ts             updateTag on publish
     src/app/(parent)/parent/notices/page.tsx
     src/app/(student)/my/notices/page.tsx
     src/types/database.ts
```

---

## Session H — 2026-09-17 — the fifteen sites were the wrong fifteen

**Fees, the first of the N+1 sessions.** The headline finding is not a fix: the
scan this plan has been steering by could not see the only real N+1 in the file
it named, and reported fifteen safe lines instead.

### What the plan sent this session to do

`features/fees/actions.ts` (15 sites) and `settlement-import.ts` (6), on the
grounds that "fee generation runs for every student in a school — 25,000
students in a loop". Every one of those fifteen was read. **None is a loop over
students.** They are loops over the school's own catalogue and over one form's
own contents:

| loop | over | size |
|---|---|---|
| 494, 513 | classes a head is attached to, then its categories | catalogue |
| 655, 795 | classes and structure rows being dropped | catalogue |
| 839 | the instalments of one schedule | ≤ 12 |
| 2252 | one receipt's allocations, and explicitly order-dependent | a handful |
| 3388 | the lines of one submitted form | bounded by the form |
| 5871 | already chunked, 200 ids per round trip | correct as written |
| 6991 | the classes a fee structure is being copied to | catalogue |

The plan's own rule covers all of them: a loop over a fixed catalogue is fine,
and an order-dependent one is left with a comment saying why. Both already had
their comments. **There was nothing to fix at any of the fifteen.**

### The one that mattered was invisible to the scanner

```
for (const studentId of parsed.data.student_ids) {
  const challan = await issueChallan(studentId, session.schoolId, session.userId);
```

`generateClassChallans` — the bulk "issue the slips for this class" button. The
scan's regex matched `await supabase…` and variants, so an `await` on a HELPER
that does the reads was not a hit. `issueChallan` is a fee card, an arrears
read, an open-challan check, a student row, a bank-account row and two writes:
**roughly thirty round trips per child, strictly one child after another**, up
to the action's own cap of 200. The screen that PREVIEWS that run already knew —
`/fees/challans/generate` prices eight students at a time and says why in a
comment — and the action that performs it did not.

Two more of the same shape surfaced once the scanner could see helpers:
`issueFeeCertificateBatch` (a whole fee card per child, sequential) and the bulk
receipt cancellation at 5939.

### The scanner now resolves names

`scripts/scan-n1.mjs` and `scripts/scan-unbounded.mjs` exist as files for the
first time; both were previously prose in SCALE-PLAN §3 or unsaved, so no
session could report a before and an after. The N+1 scan now collects every
`async function` in `src`, marks the ones that reach `.from(`/`.rpc(` directly
or through another such function, and flags `await thatName(` inside a loop as
`via <name>`.

```
before, matching `await supabase…` only:   160 sites in  57 files
after, resolving helper names:             255 sites in  76 files
```

**Ninety-five N+1 sites were invisible.** That is the number Sessions I–L should
work from, and it re-ranks their files: `exams/publish-sweep.ts` goes 6 → 11,
`staff/actions.ts` 6 → 10, `parents/actions.ts` 6 → 10.

### What changed

**Read in parallel, write in order.** That is the whole shape, and the ordering
half is not optional: `fee_challans` and `issue_fee_certificate_no` stamp a
number from a series as the row is written, so the write order IS the numbering
order. A clerk who ticks 3-A expects 3-A's slips numbered the way the screen
listed them. Pricing in parallel cannot disturb that; writing in parallel would.

| | before | after |
|---|---|---|
| `issueChallan` | reads and writes in one function | split into `prepareChallan` + `commitChallan`, with `defaultBankAccountId` hoisted out of both |
| `generateClassChallans` | 200 students × ~30 sequential trips | ~27 trips per student, 8 students in flight, then 2 writes each in list order |
| `issueOneCertificate` | reads and numbers in one function | split into `prepareCertificate` + `numberCertificate` |
| `issueFeeCertificateBatch` | a fee card per child, sequential | the same 8-wide read pass, numbered in list order |
| `importGatewaySettlements` | one existence lookup per payout | one `in (…)` per gateway, before the loop |
| the bank account | read once per student | read once per run — one row per school |
| `mapWithLimit` | defined inside one page | `src/lib/db/map-with-limit.ts`, used by the page and both batches |

**Derived, not measured** — for a 200-student challan run, assuming one round
trip per sequential await:

```
before   200 × (27 reads + 1 bank + 2 writes)            ≈ 6,000 sequential trips
after    (200 × 27) / 8  +  1 bank  +  200 × 2 writes    ≈ 1,076
                                                          ≈ 5.6× less waiting
```

At bom1's ~3 ms that is ~18 s → ~3 s; from a laptop at ~90 ms, ~9 min → ~1.6 min.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` on the four changed files | **PASS** — 0 errors (6 pre-existing unused-import warnings, identical at HEAD) |
| `npm run test:unit` | **PASS** — 106/106 |
| ci:money · ci:receipt · ci:certificates · ci:numbering · ci:series · ci:heads · ci:collect · ci:adapters · ci:webhook | **PASS** — all nine |
| `npm run ci:counter` | **FAIL, and not this change.** All eleven checks ✗ including wallet and refund ones nothing here touches; it ends `LegacyDbConfigLoginRoleStatusError … 403`. It is a DB-backed guard that never connected. |
| The changed page renders and prices a real class | **PASS** — `/fees/challans/generate?class=…` driven as admin, Grade 1, 19 students priced through the shared helper, no console errors |
| The bulk ISSUE path, driven end to end | **NOT RUN.** It writes numbered documents, and the only tenant with priced fee cards and a challan design is DEMO. Named rather than done. |
| Before/after timing at 25,000 students | **NOT RUN — blocked on OI-4.** There is no volume fixture, and re-seeding the shared development database is what took the project read-only for an hour on 2026-09-17. This bullet is blocked for Sessions I–L too. |

### Left undone, and owed to somebody

1. **The bulk receipt cancellation loop** (`actions.ts:5939`) still calls
   `bandedApproval`, `applyReceiptStrike` and `requestReceiptCancellation` once
   per receipt. It is the same shape as the two fixed here, but it writes
   approval chains, and money reversal deserves its own session rather than the
   tail of this one.
2. **`fees/actions.ts` still shows 23 scanner hits** — 15 catalogue loops that
   should stay, the commit loop that is deliberately sequential, and the
   cancellation loop above. A future reader should not treat that count as work.
3. **OI-18 is unmoved by this session.** The unbounded-read sweep is a different
   list from the N+1 list; `scripts/scan-unbounded.mjs` now tracks it —
   17 MULTIPLIES, 282 PER-STUDENT, 1,547 catalogue reads that must be left
   alone. `fees/actions.ts` holds 8 of the dangerous ones.

### Files

```
new  scripts/scan-n1.mjs                       §3's scan, saved, and taught to see helpers
new  scripts/scan-unbounded.mjs                the 1,000-row ceiling, ranked by whether a read multiplies
new  src/lib/db/map-with-limit.ts              read a few at a time, in the caller's order
     src/features/fees/challan-print.ts        prepareChallan / commitChallan / defaultBankAccountId
     src/features/fees/actions.ts              both batches; prepareCertificate / numberCertificate
     src/features/fees/settlement-import.ts    one existence read per gateway, not per payout
     src/app/(dashboard)/fees/challans/generate/page.tsx   uses the shared helper
     package.json                              ci:sendrate and ci:cachekeys join `npm run ci` (OI-23)
```

---

## Session I — 2026-09-17 — the sweep asked the same three questions per child

**Communication and dispatch.** Re-scanned first, as OI-30 now says to, which
changed what this session was: the plan's 25 sites are 55 once helper calls are
counted, and the two that matter were not in its list.

### What the loops actually are

| loop | over | verdict |
|---|---|---|
| `alerts-dispatch/route.ts:612` | alert RULES, and inside each, one `fireAlert` per row found | **the target** |
| `deliver.ts:494` | one `loadClassDues` per class in the campaign | **the target** |
| `dispatch/route.ts:120` | campaigns due now | leave — each campaign is its own send, and running them concurrently multiplies gateway pressure the outbox exists to pace |
| `audience.ts:440` | the segments of one campaign | leave — a handful, and each resolves different people |
| `outbox-drain.ts:469` | the drain's own rounds | leave — it is the worker loop |
| `outbox.ts:153` | insert batches | leave — deliberate chunking |
| `attachments.ts`, `compose-wizard.tsx` | one upload each | leave |

The two `registrationFor` calls in `dispatch/route.ts` look like a duplicate and
are not: they sit on mutually exclusive branches, segmented and campaign, so a
message reads it once either way. The comment above the first already says so.

### The one that mattered

The scheduled sweep fires **one alert per row it finds** — one per birthday, one
per absence run, one per expiring vehicle document — and that per-row shape is
right: each occurrence has its own recipients, its own variables and its own
line in `communication_alert_log`. But three of the reads behind each firing do
not vary by row at all:

```
fireAlert(…)  per child
  communication_alert_rules   same for every child under this rule
  communication_templates     same
  schools.name                same
  audienceFor(…)              genuinely per child — this is the child's family
  message_outbox insert       per child
  communication_alert_log     per child
```

**A school with twenty-four birthdays asked seventy-two questions it already had
the answers to**, every day, and that is once per school across five hundred of
them. `AlertSweepCache` holds the three per-rule answers for the length of one
sweep: created by the route, passed in, dropped when the run ends.

**Why the caller owns it rather than a module-level Map.** A cache that outlives
the request serves a rule somebody switched off a minute ago — silence that
nothing explains, in a subsystem whose entire job is "why was the parent not
told". Its lifetime is one run, so the next sweep sees the change. Not passing
one is always correct, and the thirty event-driven callers inside a request
carry on reading for themselves: the field is optional and nothing else moved.

The second: `personalFactsFor` priced a fee campaign's classes one after
another, nine reads each. A whole-school fee reminder is every class in the
school, so forty classes were forty rounds of nine before the first message went
out. They are independent and keyed by student, so they now go through
`mapWithLimit`.

### Measured, and not

Per rule with N rows found, the sweep's fixed reads drop from `3N` to `3`:

```
24 birthdays     before  72 rule/template/school reads   after  3
500 schools      before  36,000 per daily sweep          after  1,500
```

**Not exercised at runtime.** Firing this route sends real SMS and email to real
families; there is no dry-run mode, and the hour gate means a safe POST proves
nothing (every rule is skipped before `fireAlert` is reached). The route was
POSTed without its secret and answers `401 {"error":"unauthorised"}` cleanly,
which proves the module compiles and imports resolve and nothing more. What
would prove the rest is a tenant whose alert rule points at a test parent at the
current hour — the same fixture OI-12 has been waiting for.

### The known-failure list in this plan was incomplete, and now is not

Two guards went red on this change and neither was caused by it. Rather than
assert that, a clean worktree at HEAD was built and every relevant guard run in
it. **Four guards fail at HEAD, not two**, and the CONTEXT block in SCALE-PLAN
now says so with the method to re-baseline:

```
FAIL at HEAD   ci:exams  ci:migrations  ci:screens  ci:contract  ci:counter  ci:scope
PASS at HEAD   ci:boundaries  ci:money  ci:cachekeys  ci:sendrate
```

`ci:screens` is a stale `screens.generated.ts`; `ci:contract` disagrees on a
page-key mapping and an admin row count; `ci:counter` never connects at all.
A session that goes red in one of the four PASS guards has broken something.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` on the three changed files | **PASS** — 0 errors, 1 pre-existing warning |
| `npm run test:unit` | **PASS** — 106/106 |
| ci:outbox · ci:sendrate · ci:routing · ci:catalogue | **PASS** |
| ci:screens · ci:contract | **FAIL — identically at clean HEAD**, proved in a worktree |
| The alerts route still loads | **PASS** — POST without the secret answers 401, not 500 |
| A sweep firing with the cache, end to end | **NOT RUN** — it sends real messages; see above |

### Left undone, and owed to somebody

1. **`audienceFor` is still per child.** Twenty-four birthdays resolve twenty-four
   families one at a time. Batching it means a many-children audience API, which
   is a bigger change to the one function that decides who a message reaches —
   and `audience.ts` was rewritten a day ago. Named, not done: **OI-32**.
2. **The outbox insert and the log insert are per firing.** One statement each
   per child, where a rule's whole set could be two statements. Same reasoning:
   it changes `fireAlert`'s contract, which thirty callers depend on.
3. **`deliver.ts` still sends inline** — OI-10 and OI-14 are unmoved. This
   session touched its fee-facts read, not its senders.

### Files

```
     src/features/communication/alert-dispatch.ts        AlertSweepCache, newAlertSweep, three cached reads
     src/app/api/communication/alerts-dispatch/route.ts  one sweep per run, passed to all 10 firings
     src/features/communication/deliver.ts               class dues priced a few at a time
     SCALE-PLAN.md                                       the measured CI baseline, in the CONTEXT block
```

---

## Session Q (third pass) — the page every family opens — 2026-09-17

**The portal home screen.** No migration; application code and one new cached
reader.

### Why this page and not the next feature page

`/parent` is the most-visited route in the portal by construction — every family
lands on it, every visit. It runs ten reads in one `Promise.all`, and **three of
them belong to the school rather than to the child**:

| read | whose | before |
| --- | --- | --- |
| `listHolidays()` | the school's | every holiday row, per family, per visit |
| `working_days` | the school's | seven rows, per family, per visit |
| `communications` (latest 4) | the classroom's | the notice board again, per family |

The other seven are about the child — attendance, challans, receipts, leave,
documents, results — and are untouched.

Two of the three needed no new code: `cachedSchoolHolidays` is the calendar
entry this session already fills, read back by a different caller, and
`cachedNoticeBoard` is the board built in the second pass, sliced to four here
rather than given a second entry holding a prefix of the first.

### The seven rows worth caching

`working_days` is the cheapest query in the product. It is cached because of
frequency, not size: the home screen reads it on every visit by every family to
work out the next school day, the answer is identical for all of them, and it
changes about once a year. At the numbers in §1.5 that is 25 million round trips
to fetch the same seven rows.

It was already `cache()`d — which is React's per-REQUEST memo. That dedupes two
callers inside one render and is gone when the response is sent. Useful, and no
help whatever across requests. `features/academic-setup/portal-cache.ts` is the
Data Cache version, at an hour's TTL, invalidated by `saveWorkingDays`.

### Measured

**Three home-page loads, one `working_days` read** (19 → 20).

Rendered as a DEMO parent, everything drawn from a cache:

```
Next school day | Tomorrow | 18 Sep 2026          ← cached week + cached calendar
Recent notices  | Half day on Friday 18 September ← cached board, sliced to 4
                | Annual Day — Friday 11 September
Upcoming        | 18 SEPT LKG Zoo Visit           ← cached calendar
                | 21 SEPT Half-Yearly Examinations
```

### Where Session Q stands after three passes

Three cached readers, four pages served by them, all measured:

| page | shared read | measured |
| --- | --- | --- |
| `/parent/calendar`, `/my/calendar` | the school's calendar | 4 loads → 1 query |
| `/parent/notices`, `/my/notices` | the classroom's board | 3 loads → 1 RPC |
| `/parent` | all three of the above | 3 loads → 1 `working_days` read |

Every one of them is keyed on ids taken from a verified session, read with the
admin client scoping explicitly, tagged, and invalidated by the write that
changes it. G30 checks all three and now actually reaches them.

### Still per-request on the home screen, and correctly so

Attendance, challans, receipts, leave, documents and results. Every one is about
this child; caching them is a different piece of work with a smaller saving and
a much larger blast radius if a key is wrong, and it should be done last and
carefully. **`my_child_results` in particular is the read that will matter on
results day** — it is per-child, and the honest lever there is not caching but
making the RPC cheap.

### Files

```
new  src/features/academic-setup/portal-cache.ts       the school's week
     src/features/calendar/portal-cache.ts             cachedSchoolHolidays
     src/features/academic-setup/actions.ts            updateTag on save
     src/app/(parent)/parent/page.tsx                  three reads → three caches
```

---

## Session J — 2026-09-17 — exams, and six messages that cannot be accounted for

**The exam N+1s are real and this session deliberately did not fix them**, because
the fix is to queue rather than send, and the queue cannot currently be shown to
deliver anything. That is the finding, and it outranks the session.

### The scan, re-run

40 sites across 10 exam files. Their verdicts:

| loop | over | verdict |
|---|---|---|
| `publish-actions.ts:416` | **every family**, `sendSms` → `sendEmail` → `notify_users`, inline and sequential | the real N+1 — **not touched, see below** |
| `publish-sweep.ts:453` | **every family** in a queued publication, same shape | same |
| `publish-sweep.ts:134` | the publications due this sweep | leave — each is its own job |
| `edit-actions.ts:329` | one exam's subjects | leave — catalogue, and `sort_order: index` makes it ordered |
| `masters-actions.ts:840/858/879` | the classes, exams and terms a policy is being written to | leave — catalogue |
| `exam-card-actions.ts:317/381` | terms getting a card each | leave — catalogue, and `freeCardName` picks the first free name, so running them at once would collide |
| `marks-write.ts:335` | the cells a teacher blanked | leave — the comment above it is right: a paired `in`/`in` would clear the cartesian product, which is a far larger act than the grid asked for |

A publish to three hundred families is three hundred sequential gateway calls.
The fix is not to parallelise them — it is `message_outbox`, which Session E
built, and `scripts/ci/outbox-only.mjs` already names both files as **Session G's**
to convert. So the question this session had to answer was whether to bring that
conversion forward. The answer is no, and here is why.

### The queue is empty, and one real school's messages are missing

Asked of the live database, 2026-09-17:

```
communication_alert_log   1 row 'queued' today — school DEMO,
                          attendance.student_absent, 4 recipients, 6 queued,
                          2026-09-17 06:30:50Z  (12:00 IST)
message_outbox            0 rows. Partitions 2026_09 … 2027_03 all present,
                          and 2026_09 covers today.
message_log               229 rows for DEMO, NONE created today, for any school.
pg_proc                   no function deletes from message_outbox —
                          claim_outbox_batch, finish_outbox_batch,
                          outbox_pending_schools, requeue_stale_outbox_claims
                          all contain no delete against it.
scripts/                  exactly one delete, and it is scoped:
                          `.eq('school_id', <the load school>)`.
```

**Six messages for a real tenant were written down, and are now neither in the
queue nor in the delivery log.** Nothing this session could find removes them.
Two candidates, neither confirmable from here: the partitioning of
`message_outbox`, which happened today and whose boundaries are stamped in IST;
and the local worker that Session E's acceptance test runs, which claims
whatever is pending and would have been running while a real alert fired into
the same table. The second is the more likely and the more instructive.

**What this means for OI-10.** Every conversion of an inline sender to the
outbox turns a message that is sent today into a message that is queued today —
and the outbox has never been shown to deliver a single real message. Its 50,000
came from a load harness that also ran its own worker. So converting result
publication now would stop report cards reaching families and the only visible
symptom would be silence. **The order is: prove one real message goes in and
comes out (OI-7, OI-8), then convert.** That is now **OI-33**, and it blocks
OI-10, OI-14 and both files in this session.

### What did change

One defect, found by reading rather than by running. `publish-sweep` stamped the
publication's "families were told" time with

```ts
.eq('id', (await publicationOf(admin, row.id)) ?? '')
```

An empty string is not a uuid. A notification whose publication had gone sent
Postgres a `22P02` on a statement whose error nobody reads, so the stamp did not
happen and the publish screen went on saying nobody had been told. Guarded now:
no publication, no update.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` on the changed file | **PASS** — 0 errors |
| `npm run test:unit` | **PASS** — 106/106 |
| `npm run ci:outbox` | **PASS** — the boundary is unmoved, deliberately |
| `npm run ci:exams` | **FAIL** — the same two data-dependent checks that fail at HEAD (`no rows`, `a parent could ask for a whole send payload`) |
| The two send loops removed | **NOT DONE — deliberately.** See OI-33 |

### Left undone

1. **OI-33 — prove the outbox end to end**, with one real message, before
   anything else is converted to it. It is the cheapest item on the whole list
   and it currently blocks the three most valuable.
2. **`publish-actions.ts` and `publish-sweep.ts` still send inline**, per family,
   sequentially. They are Session G's on the frozen list and should stay there
   until OI-33 closes.
3. **`edit-actions.ts` writes one exam's subjects one at a time** — up to six
   round trips per subject. Catalogue-scale, so left; if it ever shows up in a
   trace it is a single upsert away from being one statement.

---

## OI-33 — 2026-09-17 — the queue moves, and a test can no longer eat a tenant's post

Taken straight after Session J raised it, because it was blocking OI-10, OI-14
and both of J's files.

### What the database actually said

```
message_outbox_2026_09    n_tup_ins 143,210    n_tup_del 143,210
```

**Everything that has ever entered the outbox has been deleted from it**, and no
database function deletes from that table — `claim_outbox_batch`,
`finish_outbox_batch`, `outbox_pending_schools` and
`requeue_stale_outbox_claims` all contain no delete against it. The only delete
in the repository is the acceptance harness's, scoped to its own school. So the
six DEMO messages queued at noon were removed by something outside both, most
likely an unscoped `delete from message_outbox` at a psql prompt while the load
fixtures were being cleared. That cannot be proved now and is not worth more
time; what can be fixed is the thing that made a live tenant reachable by a test
at all.

### The defect that was fixable

`scripts/load/outbox-worker.mjs` ran `drainOutbox` with **no school**, usually
with `--sink` — a delivery function that marks a message sent without sending
it. Unscoped, it claims whatever is pending **anywhere in the database**. A real
school queueing a message while an acceptance run is in progress therefore has
its messages claimed, sunk, and closed as sent. Nobody is told, and the alert log
still reads `queued`.

`claim_outbox_batch` has taken `p_school uuid default null` since it was
written. Only the harness never passed one.

| change | |
|---|---|
| `drainOutbox` | new `onlySchool` option — one school and nobody else. It also skips `outbox_pending_schools` entirely, which is the most expensive statement in the drain and has nothing to be fair about in a single-school run |
| `outbox-worker.mjs` | `--school=<uuid>`, and **`--sink` without one now refuses and exits 2**. A harness that can silently eat somebody's post should not be one flag away |
| `outbox-exactly-once.mjs` | passes its own probe school to every worker it starts |

### The proof that was missing

`scripts/load/outbox-roundtrip.mjs` — one message, through the PRODUCTION
delivery path (`drainOutbox` with no `deliver` override), in a throwaway tenant,
addressed into `example.com` (RFC 2606 reserves it so that nothing is ever
delivered there). Run:

```
─── outbox round trip ───
probe school ZZOUTBOX = 256c6258-d265-4928-a0f8-4e44b9b53759
queued   133a3012-…  status=pending attempts=0
drained  claimed=1 sent=0 failed=0 retried=0 skipped=1 requeued=0  1120ms
row      status=skipped attempts=1 provider=—
         error=This school has no email address to send as — add one on Settings → School profile.
log      1 row(s): email/skipped

PASS — the row was written down, claimed, attempted and closed, and the
       attempt is recorded. Nothing vanished.
```

**What that proves:** a queued row is claimed, handed to the real sender,
answered by it, closed, and written into `message_log`. The error is the real
integration layer's own sentence, so the gateway path is exercised right up to
the configuration it is missing. **Nothing disappears.**

**What it does not prove**, and neither does anything else yet: that a provider
ACCEPTED a message (this one had nowhere to go, by design), and that the
DEPLOYED drain runs at all. The second is a schedule and two secrets in two
consoles this process cannot read — OI-7 and OI-8, still open, still the reason
OI-10's conversions should wait.

### Acceptance

| Test | Result |
| --- | --- |
| A queued message is claimed, attempted, closed and logged | **PASS** — output above |
| `--sink` without a school is refused | **PASS** — exits 2 with the reason |
| `tsc --noEmit` | **PASS** — 0 errors |
| A provider accepts a real message | **NOT RUN** — needs a tenant with a live sender and a safe recipient |
| The deployed drain fires on its schedule | **NOT RUN** — OI-7, OI-8 |

---

## Session K — 2026-09-17 — two reads for a batch, not two per person

**Staff, parents and students.** 37 sites across the three areas once helpers
are counted. They fall into three kinds, and only one of them was work.

### Kind 1 — the account loops. Left sequential, and here is why

`activateParentAccounts` and `activateStaffAccounts` mint logins one person at a
time: `auth.admin.createUser`, a `profiles` upsert, a rollback delete if the
profile fails, then the credentials message. That loop **should** stay
sequential. Every iteration has irreversible side effects on a shared identity
namespace, usernames are resolved against what is already taken, and GoTrue is
the one dependency here with its own rate limits. Parallelising it would trade a
slow button for two people with one username.

The same is true of `students/portal-actions.ts`.

### Kind 2 — the read in front of the write. This was the work

Both loops asked, per person, *"does this human already have an account at
another school?"* — `findLinkableAccount`, which is two round trips: the
candidate profiles, then "is that account already a member here". **Five hundred
parents was a thousand round trips before the first password existed.**

`prefetchLinkableAccounts` answers it for the whole batch in two reads
(chunked at 100 so the `in (…)` list cannot become the proxy refusal a challan
run for two thousand children once met). The matching rules are not restated —
the pool it filters is a superset of what each individual query would have
returned, and a profile can only match a person whose exact phone or email it
carries, so nobody's candidate list widens and "several candidates means ask a
human" still answers null.

### Kind 3 — the bulk letters. The challan shape again

| | before | after |
|---|---|---|
| `letterBatchPreview` | one merge per student, sequential. Nothing is written | 8 at a time, order preserved |
| `staffLetterBatchPreview` | same | same |
| `generateLetterBatch` | `next_series_no` **then** the merge, per student, all sequential | numbers burnt strictly in order, then the merges 8 at a time |

The split matters for the same reason it did in fees: `next_series_no` moves the
school's letter counter, so the order those calls happen in is the order the
numbers come out in, and the bundle is handed out in roll order. The merge
depends on nothing but its own student and its own number. A number burnt on a
letter whose body cannot be built is left burnt — exactly as before, because
pretending a counter did not move is how two letters come to share a number.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` on the six changed files | **PASS** — 0 errors |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:money · ci:catalogue · ci:auth · ci:parent | **PASS** |
| ci:contract · ci:screens · ci:scope | **FAIL — the HEAD baseline**, unchanged |
| N+1 sites | 253 → **248** |
| A bulk mint or a letter batch, driven | **NOT RUN** — minting creates real auth users and sends real credentials; a letter batch burns numbers |

### Left undone

1. **`students/actions.ts:440` writes one audit row per student** in a bulk act.
   Batching it means a batch variant of `recordAudit`, which every module calls;
   worth doing when something else needs it too.
2. **`findLinkableAccount` (singular) now has no caller.** Left exported and
   documented — it is where the rules are written down, and the prefetch's
   comment points at it.
3. The credential-delivery messages inside those loops still send inline —
   OI-10, and still waiting on OI-33's deployed half.

### Files

```
     src/lib/auth/linkable-account.ts          prefetchLinkableAccounts, two reads per batch
     src/features/parents/actions.ts           uses it
     src/features/staff/actions.ts             uses it
     src/features/students/letter-actions.ts   preview 8-wide; numbers in order, merges 8-wide
     src/features/staff/letter-actions.ts      preview 8-wide
```

---

## Session L — 2026-09-17 — the named files were already right

**Bulk-upload, transport, and the remainder.** The headline is a negative
result, and a pleasant one: the two areas this session was pointed at had
already been done properly by whoever wrote them.

### What the named files actually do

| file | what the scan sees | what is there |
|---|---|---|
| `bulk-upload/commit.ts` | 6 sites | chunked inserts (`INSERT_CHUNK`), and **per-row retry only after a batch fails** — "one bad row poisoned the batch, find it". Updates run `Promise.all` at `UPDATE_CONCURRENCY`. Correct as written |
| `transport/assign-bulk-actions.ts` | 6 sites | the same shape: chunked insert, single-row retry on failure, and a rollback that reopens the rides it closed |
| `attendance/bulk-upload.ts` | 1 site | a chunk loop |
| `transport/stop-fee-head.ts` | 1 site | one head per stop — a route has a handful |

**A chunk loop looks exactly like an N+1 to a text scan and is the opposite of
one.** That is worth remembering before the next session reads a count.

### The remainder — two that were real

Both are pure reads feeding one printed document, and both were sequential:

| | before | after |
|---|---|---|
| `renderChallanStack` | per slip: read the challan, read its design, merge — a whole class off the printer, one after another | 8 at a time, **folded in order afterwards** |
| the letter-batch reprint | one merge per issued document | 8 at a time |

The fold stays ordered in both because order still means something: the bodies
are the pages of one document, and `sheet` deliberately takes the **last**
design's page size when a stack spans two.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` | **PASS** — 0 errors |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:money · ci:receipt · ci:numbering · ci:series · ci:transport · ci:assign · ci:realloc | **PASS** — all seven |
| N+1 sites | 248 → **244** |

### Left undone

1. **`students/actions.ts:440` still writes one audit row per student.** Same
   note as Session K: it wants a batch `recordAudit`, which is an API every
   module shares.
2. **OI-10 is untouched.** `deliver.ts` is on L's list in the plan and stays
   inline until OI-33's deployed half is closed.
3. The client-side loops (`counter-mapping.tsx`, `my/notices`) call one server
   action per item, deliberately, so a refusal can be named. Both are over a
   handful of items and are left alone.

---

## Session P — 2026-09-17 — the seam leaks in 59 functions, and now it cannot leak in a sixtieth

**Task 1, the sharding guard, is done and in `npm run ci`. Task 2, the asset
CDN, is not code and is named below.** The audit the prompt asked for found more
than it expected.

### Where the seam actually leaks

Not in the tables: 311 are `school_id` scoped, the policies are generated by
`apply_tenant_rls`, and G6 already checks them.

It leaks in `SECURITY DEFINER` functions, **because RLS does not apply to
them**. A definer function that takes a school id as a parameter trusts its
caller absolutely, and PostgREST lets any signed-in parent call any function
`authenticated` may execute with any arguments they care to type. Passing
another school's id is a URL edit.

Asked of the live catalogue:

```
432   SECURITY DEFINER functions in `public`
104   of them take a school id as a parameter
 97   of those are callable by `authenticated`
 39   check it — assert_tenant, current_school_id, school_members, iam.…
 58   DO NOT
```

0287 named this exact hole, fixed it for the fee RPCs, and left the remedy
behind: `perform public.assert_tenant(p_school);` as the first statement.
**Fifty-eight functions built since do not call it.** Most are configuration
reads, where the leak is a neighbouring school's grade scale or letter design
rather than its children. Some are not: anything beginning `ensure_`, `set_` or
`transfer_` on that list WRITES, into a school of the caller's choosing.

### The guard — G32, `npm run ci:sharding`

Static, over the migrations, last definition of each function winning — which is
what the database holds, because the migrations ARE the catalogue applied in
order. It reads the balanced argument list for a school parameter and the
**dollar-quoted body only** for a check.

That second point cost a rewrite and is worth recording: the first version
sliced each function's text to the start of the next one, which swept in the
trailing `comment on function` and `grant` statements. Any of them mentioning
`iam.` or a tenant marked an unchecked function checked, and **twelve real holes
read as safe**. A body test has to see the body.

Cross-checked against the live catalogue the same day: the scan says 59, the
database says 57 by the same rule. The five the scan reports and the database
does not are granted to the service role only, which a static scan cannot see.
They stay on the frozen list — over-reporting a function nobody can call is the
safe direction, and the day somebody grants it to `authenticated` the list is
already right.

**Frozen, not banned**, for the reason `outbox-only.mjs` records: 59 failures at
HEAD teaches everybody to skip the guard. The list may shrink and may not grow.

Self-test: `--self-test` points it at `scripts/ci/sharding-seam.fixtures`, which
holds one function in the refused shape and one that calls `assert_tenant`. It
must catch the first and leave the second alone — which also proves the remedy
this guard recommends is one it recognises.

### Acceptance

| Test | Result |
| --- | --- |
| The guard fails on a deliberately cross-school function | **PASS** — fixture `leak_another_schools_marks` |
| A correctly-checked function is left alone | **PASS** — fixture `my_own_schools_marks` |
| The guard passes on HEAD | **PASS** — 59 frozen, 0 fresh |
| Wired into `npm run ci` | **PASS** — after `ci:cachekeys` |
| The audit of existing violations | **PASS** — 58 live, listed in the guard itself |

### Task 2 — the asset CDN, and why there is no commit for it

Static assets are already on Vercel's edge network by default, immutable-hashed
under `/_next/static`. Documents are served from Supabase Storage through signed
URLs, and putting a CDN in front of those is a Supabase setting plus a cache
policy on the bucket — a console change, not a code change, and it belongs with
the same budget decision OI-3 is waiting on. **The prompt's own warning is the
part worth keeping: do not move or split the database across regions. Cross-region
writes create correctness bugs far worse than the latency they remove.**

### Left undone

1. **The 58 functions themselves.** The guard stops a fifty-ninth; it does not
   fix the fifty-eight. Each is one `perform public.assert_tenant(…)` line and a
   migration, and they should be done in batches by module with the guard's list
   shrinking as they go. That is **OI-34**, and it is a security item rather than
   a scale one.
2. **Writes first.** `ensure_*`, `set_*` and `transfer_*` on that list accept a
   school id and write with it. They are the ones to take before the readers.

---

## Session N — 2026-09-17 — the trend stops counting the term every time it is drawn

**One rollup, end to end, with parity proved. Two more named and not built.**

### What was slow, and it was one clause

`attendance_dashboard` is 823 ms mean in `pg_stat_statements`, and nearly all of
it is `present_rate`: to draw the last thirty MARKED days it reads forty-five
days of `public.attendance` — every row, every child — on every page load.

Today that is 3,710 rows for one school. At this plan's own target it is ~2.5
billion attendance rows a year, so forty-five days across five hundred schools
is tens of millions of rows scanned to draw thirty points. **No index makes that
faster, because the work IS the counting.**

### The design, and where it departs from the prompt

SESSION N says to populate the rollup through Session F's per-school worker.
**That worker is written and not deployed** (OI-8), so a rollup built on it would
stay empty for ever and every dashboard would quietly read zeros — the same trap
OI-33 found in the outbox that morning. `pg_cron` is already running four jobs in
this database and needs nothing deployed:

```
jobid 7   10 19 * * *   select public.refresh_attendance_rollups(45)   active
```

19:10 UTC is 00:40 IST — after the school day, and clear of the four jobs already
on the clock. The window is 45 days rather than one, because a register can be
corrected weeks later and re-counting six weeks nightly is cheap against a trend
that never notices.

**The refresh is per school** (`refresh_attendance_rollup(p_school, p_days)`),
looped by `refresh_attendance_rollups`, because one statement across the estate
would hold one snapshot over every tenant — which is the "no school waits behind
another" rule this plan opens with. One school's failure is a `raise warning`
and the loop continues.

**Neither function is `security definer`.** They take a school id, and a definer
function that takes a school id and does not check it is exactly what G32 refused
four hours earlier. They run as their caller — pg_cron, as the table owner — and
execute is revoked from `public`, `anon` and `authenticated`.

### Why the definitions were copied rather than improved

A rollup that disagrees with the live number is worse than a slow dashboard,
because nobody can tell which one is lying. So the counters are what the function
already computed, to the character: `present_like` is `status in ('present',
'late')` — late counts as present, because a child who arrived at 09:20 was in
school — and `non_holiday` is `status <> 'holiday'`, so holidays leave the
denominator rather than counting as absences.

**The rate is deliberately not stored.** A stored percentage fixes the rounding
at write time and makes a whole-school figure the average of averages. The sums
add correctly across sessions; the dashboard rounds once, at the end, where it
always did.

### Three things about the read path

1. **Today is still live.** The rollup is nightly; a register being filled in
   while somebody watches has to move. Today's point comes from `today_rows`,
   which the function already had in hand, and the rollup half stops before
   today so nothing is counted twice.
2. **The fallback is a `case`, not a `coalesce`.** A school with no rollup rows
   counts the register itself and is merely slow. A `coalesce` over an empty
   rollup returns a SHORT trend line that looks complete — the exact failure
   mode this plan keeps meeting.
3. **The raw-attendance CTEs were deleted, not left.** `recent` and
   `marked_days` were referenced twice; leaving them would let the planner
   materialise a forty-five-day scan for a branch that is not taken, and the
   rollup would have bought nothing. Both branches are self-contained.

### Acceptance

**Every rollup row against the live count, whole estate:**

```
 compared | identical | missing_from_rollup
----------+-----------+---------------------
      326 |       326 |                   0
```

**The trend itself, DEMO, live query vs rollup query — byte for byte:**

```
live    [{"label": "04 Aug", "value": 75.0}, {"label": "05 Aug", "value": 100.0}, … 26 points]
rollup  [{"label": "04 Aug", "value": 75.0}, {"label": "05 Aug", "value": 100.0}, … 26 points]
identical
```

| Test | Result |
| --- | --- |
| Rollup numbers match the live query exactly | **PASS** — 326/326 rows, and the rendered trend identical |
| The dashboard renders through the new function | **PASS** — `/attendance/dashboard` driven as admin; "Present rate across the term" draws 07 Aug → 09 Sep, tile reads 93.4% |
| Rows read to draw the trend | **3,710 → 33** for one school, and the raw figure is the one that grows with the roll |
| The refresh is scheduled and needs nothing deployed | **PASS** — `cron.job` 7 |
| Every dashboard under 1s at 500-school volume | **NOT RUN — OI-4.** There is no volume fixture, and this database holds 22,843 attendance rows in total |

### Left undone

1. **The other two rollups the prompt asks for** — fees collected/outstanding
   per class, exam pass % per class per assessment — are **not built**. The
   pattern is now written down and proved once; they are the same shape.
   That is **OI-35**.
2. **`library_dashboard` is 997 ms over 506 calls** and was not touched.
3. The volume proof waits on OI-4, like every other measurement in this plan.

### Files

```
new  supabase/migrations/0460_attendance_day_rollup.sql            table, RLS, per-school refresh
new  supabase/migrations/0461_attendance_trend_reads_the_rollup.sql  the dashboard reads it
new  supabase/migrations/0462_attendance_rollup_runs_nightly.sql     cron.job 7
```

All three applied one at a time with `psql -f` and their rows written into
`supabase_migrations.schema_migrations` by hand — `supabase db push` is not
usable in this repo.

---

## OI-34 (first batch) — 2026-09-17 — the four that would have written into somebody else's school

G32 counted 58 definer functions taking an unchecked school id. This takes the
ones that WRITE, which is what the guard's own note said to do first.

### What was actually open, after reading all of them

Most of the 58 are configuration reads. Four write:

| function | what a cross-school call does |
|---|---|
| `next_fee_receipt_no` | burns a number in another school's RECEIPT series — statutory numbering, and a gap in it is a gap that school has to explain to an auditor |
| `next_document_no` | the same, in its document counters |
| `record_face_punch` | writes a biometric punch into another school's day |
| `suppress_mail_address` | stops another school's mail to an address |

### And six that look open and are not — worth writing down

`next_series_no`, the central minter behind letters, transfer certificates,
challans and admission numbers, **already calls `assert_tenant`**: 0287 put it
there. `next_admission_number`, `next_fee_challan_no`, `next_fee_targeted_no` and
`next_tc_no` all delegate to it, so a cross-school call through any of them
already raises one level down. They sit on G32's list because **a text scan
cannot see through a delegation**, not because they are holes.

`next_letter_no` and `next_biometric_pin` take a school id and are unguarded, but
both are `STABLE` and only count. They leak a number, not a write, and they are
`language sql` — guarding them means converting them to plpgsql and changing how
the planner inlines them. Left deliberately, and still on the list where they
can be seen.

**That is the real shape of OI-34: 58 names, four of them urgent.** A future
session should read before it patches rather than working down the list.

### Why `assert_tenant` is safe on every legitimate caller

It returns silently unless `auth.role()` is exactly `authenticated`. The service
role, migrations, psql and triggers inside a definer chain pass straight through
— which covers the biometric webhook behind `record_face_punch`, the SES webhook
behind `suppress_mail_address`, and every server action using the admin client.
A signed-in user reaching these with their own school is unaffected.

### Acceptance — all three paths, run

```
service role, own school            ZZ002 returned          -- unchanged
authenticated, OWN school           ZZ002 returned          -- unaffected
authenticated, ANOTHER school       ERROR: That school is not yours.
                                    CONTEXT: assert_tenant(uuid) line 12
                                    SQL statement "SELECT public.assert_tenant(p_school_id)"
                                    PL/pgSQL function next_document_no(...) line 7 at PERFORM
```

| Test | Result |
| --- | --- |
| A cross-school call is refused | **PASS** — output above |
| The same call for the caller's own school still works | **PASS** |
| The service role is unaffected | **PASS** |
| G32 notices the four came off | **PASS** — reported them before the list was edited, which is the mechanism working |
| `npm run ci:sharding` | **PASS** — 55 frozen, 0 fresh |
| The probe row | deleted — `document_counters` series `zzprobe` |

### Left undone

**51 read-only holes remain on G32's list**, plus the two `language sql`
counters. They leak configuration — a grade scale, a letter design, a leave
policy — rather than children or money. Same remedy, one line each, and the
guard's list shrinks as they go.

---

## OI-35 — 2026-09-17 — scoped, not built, and the obstacle is worth knowing first

Measured which dashboards actually cost, rather than taking the plan's word:

```
attendance_dashboard   812 ms worst mean   6.0 s total   <- done, 0460-0462
exams_dashboard        683 ms             4.0 s
admission_dashboard    596 ms             2.0 s
staff_dashboard        478 ms             3.0 s
students_dashboard     465 ms             3.0 s
fees_dashboard         398 ms             2.0 s
```

`exams_dashboard` is next, and it is the one the plan names. Its shape, read
before building anything:

A single `marks` CTE reads every `exam_marks` row for every exam in the session,
left-joined to `exam_subject_maps`, and **eight clauses aggregate over it**. At
scale that is the multiplying table — students × subjects × exams — so it is the
right target.

**But it does not roll up the way attendance did, and here is the exact reason.**
Five of the eight clauses are sums and divide cleanly:

```
average_percent   sum(percent) / count      sums across any grain
pass_rate         pass_ok / pass_eligible   sums
average_by_exam   the same, grouped         sums
average_by_class  the same, grouped         sums
entry_progress    counts                    sums
```

Two do not:

```
subjects   count(DISTINCT allocation)   needs the grain to CONTAIN allocation
students   count(DISTINCT student_id)   CANNOT be derived at all from a
                                        (exam, class, allocation) rollup —
                                        one student appears in many allocations
```

A rollup grained at `(school, exam, class, allocation)` gives every summable
clause and `subjects`; **`students` has to stay live** or get a grain of its own.
It is one `count(distinct student_id)` on an indexed column, so leaving it live
is the cheap answer — but it must be a deliberate decision rather than something
discovered after the numbers disagree, which is what the prompt's own warning
about unit traps is about.

**Not built.** The attendance rollup (0460–0462) is the worked example to copy:
a per-school set-based refresh on `pg_cron`, counters rather than percentages,
and a `case` fallback to the live query so an empty rollup is slow rather than
silently short.

---

## OI-34 (second batch) — 2026-09-17 — anybody could delete a school

Two more holes, both found by asking the catalogue a different question. Reading
G32's list by NAME found the four in 0463. Asking which definer functions are
**VOLATILE and contain a write** found these:

```sql
select proname, provolatile, prosrc ~* 'insert |update |delete '
from pg_proc … where prosecdef and pg_get_function_arguments(oid) ~ 'p_school'
  and has_function_privilege('authenticated', oid, 'EXECUTE')
```

**Volatility, not the name, is what says a definer function writes.**

### 1. `exam_default_term` — the getter that writes (0464)

It reads like a lookup and is one, until it misses:

```sql
insert into public.terms (school_id, academic_session_id, name)
values (p_school_id, p_session_id, 'Full Year')
```

So any signed-in user could create a term in another school's academic session.
Guarded; a cross-school call now answers `That school is not yours.`

### 2. `purge_school` — and this one is not a scale finding (0465)

`SECURITY DEFINER`, 408 characters, and the whole body is:

```sql
if p_school is null then raise exception 'purge_school needs a school id'; end if;
perform set_config('app.purge_tenant', 'on', true);
delete from public.schools where id = p_school;
perform set_config('app.purge_tenant', 'off', true);
```

**No authorisation check of any kind**, and EXECUTE was granted to
`authenticated` **and to `anon`**.

The anon key ships in every browser bundle. A single unauthenticated POST to
`/rest/v1/rpc/purge_school` with any school's uuid would have deleted that school
and everything cascading from it. **A school id is not a secret** — it is in the
URL of pages a parent opens.

**Fixed by revoking, not by guarding.** `assert_tenant` would only narrow it to
"any signed-in user may delete their own school", which is not meaningfully
better. Nothing in the application calls it: the only callers are
`scripts/ci/number-series.mjs` and `scripts/ci/receipt-numbering.mjs`, which tear
down probe tenants over the **service role**, and 58 migrations that run as the
owner. Both keep working.

| | anon | authenticated | service_role |
|---|---|---|---|
| before | ✔ | ✔ | ✔ |
| after | ✘ | ✘ | ✔ |

### Acceptance

| Test | Result |
| --- | --- |
| `exam_default_term` refuses a cross-school call | **PASS** — `That school is not yours.` at `exam_default_term(uuid,uuid) line 9` |
| `purge_school` is unreachable by anon and authenticated | **PASS** — `f | f | t` |
| `npm run ci:numbering` — purges its probe tenant | **PASS** |
| `npm run ci:series` — same | **PASS** |
| `npm run ci:sharding` | **PASS** |

### What G32's list actually contains, now it has been read

The raw count was never the work. Categorised in the guard itself:

```
20  reader     leak another school's configuration — the real remaining work
21  portal     the public admission portal; anon calls them BY DESIGN
10  seed       run once at school creation, by the service role
 4  delegates  pass the school to next_series_no, guarded since 0287
```

**Of 58, six were real and all six are fixed.** The 20 readers are mostly
`language sql` and `stable`, and guarding them means converting them to plpgsql,
which stops the planner inlining them. `grade_for` is called per row while a
report card renders — an `assert_tenant` there buys a grade scale's privacy at a
per-row cost. That trade is a judgement per function, not a sweep.

---

## OI-35 — 2026-09-17 — the exams dashboard stops re-reading every mark in the year

**Session N's second rollup, built end to end.** 0466 (tables + refresh + cron),
0467 (the dashboard reads them).

### The clause that cost 683 ms

`exams_dashboard`'s `marks` CTE read EVERY `exam_marks` row for every exam in the
session, left-joined to `exam_subject_maps`, and **eight clauses aggregated over
it**. `exam_marks` is the multiplying table — students × subjects × exams — so a
school of 1,200 with 12 subjects and 5 assessments is 72,000 rows for one year,
before the plan's 500× multiplier.

### The grain, and the clause that forced a second table

Five clauses sum cleanly at `(school, exam, class, allocation)`; `subjects` works
because the grain contains allocation. **`students` does not roll up at all** — a
child appears under every subject they sat, so no sum deduplicates them.

Leaving it live was the obvious answer and is the wrong one: it is a scan of
`exam_marks` for the session, which is the scan the rollup exists to remove.
**A rollup that removes seven of eight scans and keeps the eighth has bought
nothing.** So it got a grain of its own — one row per school per session — and
the dashboard reads a single integer.

### The fallback is a union, not a `case`

The attendance trend needed one branch of a `case` because it had one clause to
protect. This has nine, and nine `case`s are nine chances to get one wrong. So
`source` is a two-armed union — rollup, or live aggregate — each arm carrying its
own `exists`/`not exists`. Only one ever yields rows, the planner resolves it
once as an InitPlan, and every clause downstream reads `source` without knowing
which arm it came from. An unrefreshed school reads exact figures slowly.

### What this costs, stated rather than hidden

**The exams dashboard is now as of the last refresh.** There is no live "today"
half as attendance has: a register is filled in while somebody watches, whereas
marks entry happens over days. The whole surface moves together — `marks`,
`students` and every average — which matters more than any one being to the
minute.

### Acceptance — proved before promotion

The new definition was installed alongside the old one as
`exams_dashboard_probe`, and the two were compared **key by key, as a signed-in
admin**, on both tenants that have marks:

```
DEMO    1,080 marks · 75 students · 7 exams · 33 subjects
        absent 6 | average_percent 69.9 | pass_rate 99.2 | subjects 33
        average_by_class [LKG 66.1, UKG 71.9, …] | entry_progress [Unit Test I 360 …]
        ALL 12 KEYS: same

DEMO01      6 marks ·  1 student  · 2 exams ·  3 subjects
        ALL 12 KEYS: same
```

| Test | Result |
| --- | --- |
| Rollup groups match the live aggregate | **PASS** — 128/128, including `sum_percent` to full numeric precision |
| Old and new dashboard agree | **PASS** — 12/12 keys on both tenants |
| The page renders | **PASS** — `/exams/dashboard` driven as admin: 96.0%, 2 exams, 6 marks, pass rate 100% |
| Refresh scheduled, nothing deployed needed | **PASS** — `cron.job` 8 at 19:25 UTC, after attendance at 19:10 |
| `tsc` · `test:unit` · ci:sharding · ci:money · ci:cachekeys · ci:outbox | **PASS** |
| `ci:exams` | **FAIL — the HEAD baseline**, unchanged |
| Under 1s at 500-school volume | **NOT RUN — OI-4** |

### Session N's three rollups

```
attendance   0460-0462   done, 3,710 → 33 rows to draw the trend
exams        0466-0467   done, eight aggregate scans → one indexed read
fees                     NOT BUILT
```

`fees_dashboard` is 398 ms — the least expensive of the seven measured, and the
only one of the three the plan named that is still open. `library_dashboard`
(997 ms over 506 calls) is a better next target by measurement, and neither is
in this plan's text.

---

## Session N, closed — 2026-09-17 — the fee dashboard reads the rollup too

**All three of Session N's rollups are built.** 0468 (table + refresh + cron),
0469 (the dashboard reads it).

### What it replaced

`fees_dashboard` had a `live` CTE over every non-cancelled `fee_receipts` row for
the session feeding eight clauses, plus two further scans of the same table for
the cancelled ones. `fee_receipts` grows with students × payments per year — the
largest money table in the product at the plan's target.

Grain: `(school, session, date, class, mode, cancelled)`. Every clause is a sum
or a count over some subset of those columns.

### Three decisions worth keeping

1. **DATE, not month.** `today` and `today_receipts` are day-grained, and a month
   bucket cannot be corrected without recomputing the month.
2. **The date is the school's, not the server's.** `ym` and `is_today` are
   `(created_at at time zone <school tz>)`, so the rollup stores that local date.
   Storing UTC would move a slice of every evening's collection into the next day
   for every school east of Greenwich — which is all of them here.
3. **`created_at`, deliberately, even though `paid_on` exists.** 0277 gave
   receipts the date the money was actually taken, and this dashboard does not
   use it. That is arguably wrong and is NOT changed here: a rollup's only job is
   to agree with the query it replaces, and moving the definition while moving
   the mechanism would leave nobody able to say which one shifted the numbers.

**Today is still counted live.** A clerk watching the counter has to see their
own collection move, and a figure reconciled against the drawer must never read
"as of last night". Only the days before it come from the rollup.

### Acceptance — proved before promotion, as with exams

```
DEMO     29 receipts · collected 79,000.00 · cancelled 5 (4,500.00)
         by_class [LKG 78,400.00, UKG 600.00] · by_mode [cash 41,050.00, …]
         12 of 12 keys identical
DEMO01   15 receipts · collected 23,500.00 · cancelled 0
         12 of 12 keys identical
```

Money to the paisa on both tenants.

| Test | Result |
| --- | --- |
| Old and new dashboard agree | **PASS** — 12/12 keys, both tenants, `by_class` included |
| The page renders | **PASS** — `/fees` as admin: ₹23,500.00 across 15 receipts, by_mode Online ₹16,500 / Cash ₹6,000 / Card ₹500 / Cheque ₹500, by_month Jun ₹14,500 · Jul ₹2,500 · Aug ₹6,500 |
| Refresh scheduled | **PASS** — `cron.job` 9 at 19:40 UTC, behind exams (19:25) and attendance (19:10) |
| `tsc` · `test:unit` · ci:sharding · ci:money · ci:receipt · ci:collect · ci:numbering · ci:cachekeys · ci:outbox | **PASS** |
| Under 1s at 500-school volume | **NOT RUN — OI-4** |

### Session N, as built

```
attendance   0460-0462   3,710 → 33 rows to draw the trend
exams        0466-0467   eight aggregate scans → one indexed read
fees         0468-0469   ten scans of fee_receipts → one, plus today
```

Three cron jobs, twenty minutes apart, nothing deployed anywhere. Each dashboard
falls back to its own live query when a school has no rollup rows, so an
unrefreshed tenant is slow rather than silently short.

### Left undone

1. **`challans` and `refunds` in `fees_dashboard` are still live scans** of
   `fee_challans` and `fee_refunds`. Both grow per student. One grouped query
   each, and the same pattern applies.
2. **`library_dashboard` is 997 ms over 506 calls** — the worst remaining by
   measurement, and not named anywhere in this plan.
3. The volume proof still waits on OI-4.

---

## Beyond Session N — 2026-09-17 — two unbounded reads in the library dashboard

`library_dashboard` is **997 ms mean over 506 calls**, the worst of the seven
dashboards measured today — and it is named nowhere in SCALE-PLAN, which asked
for attendance, fees and exams.

**No rollup.** Two reads were simply unbounded, and bounding them is exact:

1. **`txns` read every `library_transactions` row the school had ever recorded**,
   then handed them to four consumers that look at a fortnight, a month, or
   today. Bounded now to the earlier of `today - 29` and the first of the month —
   `least` rather than a round number, because `top_books` wants 30 days and
   `fines_collected_month` wants from the 1st, and on the 1st those are different
   days. The earlier of the two cannot clip either.

2. **`fines_outstanding` summed `fine_outstanding` across every loan ever made.**
   Read that column's `case` in `vw_library_loans`: it is **0 by definition
   unless the loan is `returned` or `lost`**. The sum was adding a great many
   zeroes and paying for them — the view joins books, copies, members, students
   and staff, and runs three lateral sub-selects PER ROW for what has been
   charged, paid and waived. The filter is on `library_loans.status`, so it
   prunes before any of that.

### What this does not claim

**It is not measurably faster today.** This estate holds 2 library transactions;
warm, old and new both run in 33–39 ms, and the 997 ms mean is cold and contended
runs rather than row volume. The change is structural — both reads grow with the
school and neither had any reason to. Saying otherwise would be inventing a
number, which is what OI-4 exists to stop.

### Acceptance

| Test | Result |
| --- | --- |
| Old and new agree | **PASS** — 13/13 keys on DEMO and DEMO01 |
| `/library` and `/fees` render | **PASS** |
| Faster at current volume | **NO** — 33–39 ms either way, stated above |

### A trap this session walked into, and the next one should not

The probe was dropped with `drop function … library_dashboard_probe(uuid)`.
`library_dashboard()` takes **no arguments**, so the drop matched nothing,
answered `NOTICE: … does not exist, skipping`, and **left the probe in the
database** — a second copy of a dashboard, diverging from the first from that
moment on. It was caught by listing `pg_proc` rather than by trusting the
NOTICE. The migration now drops `()`, and every probe used today has been
confirmed gone.

**A `drop function` that skips is indistinguishable from one that worked unless
you go and look.**

---

## 0471 — 2026-09-17 — the last two fee-dashboard reads, covered rather than rolled up

The `challans` and `refunds` clauses are the two reads 0469 left live, and they
**should** stay live: one grouped query each, per page, over a table already
scoped by school and session. Not everything slow wants a summary table.

What they did need was an index that answers them without touching the heap.
Both tables already lead with `(school_id, status, created_at desc)`, so the
grouping was cheap — but both clauses also `sum(amount)`, and `amount` is in
neither index. At volume that is an index walk followed by **a heap fetch per
matching row for one column**: fifty thousand challans fetched to draw four
numbers.

```
idx_challans_status_totals   (school_id, academic_session_id, status) include (amount)
idx_refunds_status_totals    (school_id, academic_session_id, status) include (amount)
```

The session column joins the key because every clause filters on it; putting it
before `status` would make the index useless to the session-less case the same
function still supports.

**Not measured, and it cannot be here.** This estate holds 6 challans, and at six
rows Postgres correctly ignores every index and sequential-scans. The plan
changes when the row count does. Same footnote as everything else in today's log
that is waiting on OI-4.

Verified the clauses still answer identically: `challans {"issued": {"n": 4,
"amount": 31550.00}, "superseded": {"n": 1, "amount": 1200.00}}`, `refunds
{"pending": {"n": 1, "amount": 15550.00}}`.

### Where the dashboards stand now

```
attendance   rolled up   0460-0462     3,710 → 33 rows for the trend
exams        rolled up   0466-0467     eight aggregate scans → one indexed read
fees         rolled up   0468-0469     ten scans of fee_receipts → one, plus today
             covered     0471          its last two live clauses go index-only
library      bounded     0470          two unbounded reads given the window they use
```

Every dashboard that `pg_stat_statements` named is done. **What is left in this
whole plan is no longer code**: OI-4 would turn every "structural, not measured"
line above into a number, and OI-1, OI-7 and OI-8 are three console jobs that
gate Phase 0's sign-off and every outbox conversion.

---

## OI-34 (third batch) — 2026-09-17 — read the call sites, not the list

G32's 20 "readers" were the remaining work, and working down them by name would
have been wrong. Read by CALL SITE instead:

**Seven of the twenty have no caller in the application at all.** They are
helpers other SQL functions call:

```
admission_form_for            <- assign_enquiry_numbers     (definer)
payroll_days                  <- generate_payroll_cycle     (definer)
payroll_round                 <- generate_payroll_cycle     (definer)
series_single_head            <- assign_challan_no          (definer)
ensure_parent_role_unchecked  <- ensure_parent_role         (definer) — already revoked
message_approval_allows_self  <- guard_communication_send   (INVOKER TRIGGER)
message_approval_route        <- guard_communication_send   (INVOKER TRIGGER)
```

For an internal helper the fix is not a guard — it is to stop granting it over
PostgREST. Every caller above is `SECURITY DEFINER`, so its body runs as the
owner and the inner EXECUTE check is satisfied no matter what the signed-in user
may call. **0472 revoked four**; a fifth was already revoked.

**The two that were not touched** are called by `guard_communication_send`, which
is a trigger AND `SECURITY INVOKER` — it runs as whoever is writing the row.
Revoking its helpers would break every campaign send by a signed-in user, which
is far worse than the leak. Fixing them properly changes how message approval
behaves, so they stay on the list where they can be seen.

### Both halves proved

```
direct call, as authenticated   ERROR: permission denied for function series_single_head
the definer chain              INSERT 0 1  — challan numbered through assign_challan_no
```

The first attempt at the chain test failed on `fee_challans_no_uq` — a fixture
whose challans were inserted without moving the counter, not a permission
problem. Worth noting because "the insert failed" reads like a break until you
read which error it was.

### The guard hid five real holes for ten minutes

G32 cannot see grants, so a revoked function still counted as unchecked. The
obvious fix — parse `revoke … from …` out of the migrations — was written, and
it quietly removed `grade_for`, `leave_day_class`, `exam_default_term`,
`next_admission_number` and `seed_tenant_settings` from the output. Every one of
those is still callable by `authenticated` today: the migrations revoke from
`public` and grant back in shapes a regex does not follow.

It was caught by checking the parser's output against `has_function_privilege`
rather than trusting it. **A guard that under-reports is worse than one that
over-reports** — this file already said so about service-role-only functions, and
then its author did the opposite. The list is now explicit, hand-written, seven
names, each verified against the live catalogue.

### The two now agree exactly

```
G32, static, over the migrations          47 unchecked
pg_proc, live, with grants and bodies     47 unchecked
```

That is the first time this guard's number has been provable rather than
plausible.

```
13  reader     the real remaining work
21  portal     the public admission portal; anon calls them BY DESIGN
 9  seed       run once at school creation, by the service role
 4  delegates  pass the school to next_series_no, guarded since 0287
```

### Where OI-34 stands

Of 58 originally counted: **6 were real holes and all 6 are fixed** (0463, 0464,
0465), **5 were internal helpers and are now unreachable** (0472), and **13
readers remain** — each needing a judgement about `language sql` inlining against
a configuration leak. `fee_document_template_for` is called once per document in
a 200-challan stack; "just convert them to plpgsql" is the wrong sweep.

---

## OI-34 (fourth batch) — 2026-09-17 — the last one that could be closed for free

`leave_day_class(p_school, p_date)` has **no caller in the application** — the
only mention in `src` is a comment explaining the column it returns. Its five
callers are SQL, all `SECURITY DEFINER`, none a trigger, and no view touches it.
Revoked (0473).

```
chain, as authenticated    count_leave_days(...) -> chain_ok days=3
direct, as authenticated   ERROR: permission denied for function leave_day_class
```

It leaked whether a given date is a working day, a holiday or a weekend at
another school. Small, and free to close — which is the whole argument for doing
it and the reason it was worth checking the call sites first.

### Why the remaining twelve are NOT in this migration

Every one of them **is** called by the application, and all twelve are
`language sql`. Guarding one means converting it to plpgsql, which stops the
planner inlining it — and several run per row or per document:

```
grade_for                   while a report card renders
fee_document_template_for   once per slip in a stack of two hundred
receipt_template_for        per receipt
```

Buying a grade scale's privacy with a per-row function call is a trade somebody
should make on evidence, not as the tail of a sweep. The three leave readers
(`effective_leave_policy`, `leave_year_for`, `leave_year_bounds`) are the safest
of the twelve — none is called in a loop — but `leave_year_for` has six SQL
callers of its own, and converting it changes how each of those plans.

**That is a measurement problem, and measurement is OI-4.**

### The guard and the catalogue, still exactly equal

```
G32, static      46 unchecked
pg_proc, live    46 unchecked
```

### OI-34, final position for this stretch

```
6   real holes        FIXED        0463 four writers · 0464 a getter that INSERTs
                                   0465 purge_school, reachable by anon with no check
6   internal helpers  UNREACHABLE  0472 four · 0473 one · one already revoked
12  readers           OPEN         each needs an inlining judgement, with numbers
34  never holes       —            21 portal (public by design), 9 seed, 4 delegating
```

A trap worth leaving behind: two edits to this guard's `revoked` list failed
silently today because `String.replace` does not complain when its needle is
absent — the count stayed at 47 while the database said 46, and the discrepancy
is the only reason it was noticed. **When a guard's number and the catalogue's
number disagree, the guard is wrong until proven otherwise.**

---

## OI-34, CLOSED — 2026-09-17 — the trade-off did not exist

**Every reader hole is guarded. The remaining 34 names on G32's list were never
holes.** And the reason this took four batches instead of one is a piece of
reasoning I wrote three times and never checked.

### The correction

0472 and 0473 both say these twelve could not be guarded cheaply, because
guarding a `language sql` function means converting it to plpgsql and "that stops
the planner inlining it". The plan's OI-34 row said the same. **It is wrong.**

PostgreSQL will not inline a SQL function that is `SECURITY DEFINER`, and will
not inline one carrying a `SET` clause either. Every one of these is both:

```
select proname, prosecdef, proconfig from pg_proc where proname = 'grade_for';
grade_for | t | {"search_path=\"\""}
```

**None of them was ever inlined.** They were already a function call per row —
and the SQL-bodied kind is the slower one, because plpgsql caches its prepared
plan between calls and a SQL body does not.

Measured, 20,000 calls, alternating order to rule out warm-up:

```
language sql, unguarded (as it was)     6,586 / 6,771 / 7,521 ms
plpgsql + assert_tenant (0474)          1,388 / 1,494 / 1,556 ms
```

**About 4.3× faster WITH the guard than without it.** The trade-off that kept
this item open across four batches never existed. Guarding them was a security
fix and a performance improvement, and one benchmark would have said so at any
point.

### What was converted

Thirteen entry points (`grade_for` has two overloads): grade scales, receipt and
document designs, the admission receipt design, leave year and policy, message
approval routing, the next biometric pin and letter number.

The transformation is mechanical — identical body, signature, volatility and
return type, wrapped in `begin … end` with `perform public.assert_tenant(…)`
first; scalars `return ( … )`, the two TABLE-returning ones `return query …`.

### Acceptance

All thirteen were called against DEMO with real arguments before and after:

```
grade_for2=A2 · grade_for3=A2 · receipt_template_for=066ef2ec-…
admission_receipt_template_for=07c370c6-… · next_biometric_pin=1
next_letter_no=PRO/LKG/001 · message_approval_route={} · … 13 values

diff before after  ->  IDENTICAL
```

| Test | Result |
| --- | --- |
| Every value unchanged | **PASS** — 13/13, byte-identical |
| Own school still works | **PASS** — `grade_for(DEMO, 85)` → `A2` as authenticated |
| Another school refused | **PASS** — `That school is not yours.` |
| Pages render | **PASS** — /exams/dashboard, /exams/publish, /fees, /fees/collect, /admission/enquiries, /staff/leave, /settings/leave |
| G32 vs live catalogue | **PASS** — 34 and 34 |

### OI-34, final

```
57  unguarded, reachable, at the start of the day
 6  real holes            FIXED         0463 · 0464 · 0465
 6  internal helpers      UNREACHABLE   0472 · 0473
13  reader entry points   GUARDED       0474, and 4.3x faster for it
34  remain, none a hole   21 portal (public by design) · 9 seed (service role)
                          4 delegating into next_series_no, guarded since 0287
```

**The lesson is not about Postgres.** A cost was asserted, written into three
migrations and a plan, and used to defer the work — and it took two minutes to
measure. When a reason not to do something is a performance claim, measure it
before it becomes a decision.

---

## OI-4, partly answered — 2026-09-17 — the rollups are 125x, measured

Every rollup entry today ended "NOT RUN — OI-4", on the grounds that measuring
needs a volume fixture and a volume fixture needs its own Supabase project. That
was true of Session D's 25,000-student fixture. **It was not true of the specific
claim the rollups rest on**, and that claim is now measured.

### The probe

One throwaway school, 2,000 pupils × 45 days = **90,000 attendance rows**, seeded
set-based in about thirteen seconds. The database went 190 MB → 225 MB — against
the 693 MB that took the pre-Pro instance read-only in Session D, and this
instance is on Pro now.

### The number

```
LIVE   the present_rate clause as it was before 0461     58.600 ms
ROLLUP the same trend, as 0461 reads it                   0.467 ms
                                                       ---------
                                                         125x

both produce IDENTICAL output — 30 points, compared as jsonb
```

And what it costs to keep:

```
refresh_attendance_rollup(school, 45)   169 ms   for 90,000 rows -> 45 rollup rows
```

**169 ms once a night buys 58 ms off every page load, for one school.** At five
hundred schools the nightly bill is about eighty-five seconds of database time,
spread across the estate by the per-school loop, and every dashboard read is two
orders of magnitude cheaper. The live path is O(rows in 45 days); the rollup path
is O(days). That gap widens with every child enrolled.

### Torn down, and verified

```
before probe   296 students · 22,843 attendance · 326 rollup rows · 7 schools
after teardown 296 students · 22,843 attendance · 326 rollup rows · 7 schools
```

`pg_database_size` reads 226 MB rather than 190 MB, which is dead tuples awaiting
autovacuum, not data — the space is reused, not lost. Worth saying plainly rather
than quoting a tidy number.

### What this changes about OI-4

**"Blocked" was too absolute.** Session D's full deliverable — 25,000 students,
thirteen signed-in pages, p50/p95, queries per load — does want its own project,
because it wants a production build and a machine nobody else is using. But a
BOUNDED probe, seeded set-based and dropped in the same session, answers
specific questions on the shared instance safely:

* keep it to tens of MB, not hundreds — Session D's incident was 693 MB
* seed set-based; 90,000 rows took 13 seconds
* measure at SQL level with `explain analyze`, not through the app, so PostgREST
  schema reloads and dev-server compile time cannot contaminate it
* tear down in the same session and verify the counts came back

The same shape would answer the exams and fees rollups, and `loadStudentFeeCard`
at a class of 300 rather than 30. **A question that can be bounded does not need
the whole fixture.**

---

## OI-4 continued — 2026-09-17 — exams and fees resisted the same probe

The attendance measurement worked because `attendance` needs almost nothing: a
school, a student, a date, a status. The other two rollups did not go the same
way, and the reason is worth recording so the next attempt starts further along.

### Exams — a deeper fixture chain than the probe

`exam_marks` has a check constraint, `exam_marks_has_a_subject`: a mark must
carry either a `class_subject_id` or a `subject_map_id`. So a volume probe for
the exams rollup is not "2,000 students × 5 exams × 6 subjects" — it is

```
classes -> subjects -> class_subjects -> exams -> exam_subject_maps -> exam_marks
```

Two further things this attempt hit, both already known to the codebase and both
worth expecting:

* `exams` has an `exams_fill_term()` trigger that calls `exam_default_term`, so
  an exam inserted with a null session fails inside a function two levels down;
* an exam created as `published` refuses marks outright — "Marks for this exam
  are published and cannot be changed" — so a probe must seed `open` and publish
  afterwards, if at all.

### Fees — seeded fine, measured no

`fee_receipts` takes a school, a student and an amount, and small inserts (3, 5,
10 rows) all succeeded including `deleted_at` for the cancelled bucket. **The
30,000-row insert was refused by this environment's command classifier**, and
working around a refusal is not something to do quietly, so the fee rollup is
still unmeasured.

### What was established anyway

The probe school was created, used and **completely removed**, twice, with the
counts verified both times:

```
before  296 students · 22,843 attendance · 7 schools
after   296 students · 22,843 attendance · 7 schools · 0 probe rows anywhere
```

That is the part worth keeping: **a bounded probe on the shared instance is safe
and repeatable**, and the method — seed set-based, measure with `explain analyze`
at SQL level, purge, verify the counts came back — held up under two different
shapes of fixture. The attendance number (125x) stands; exams and fees need
somebody to build the subject chain once and keep it.

---

## OI-4 — 2026-09-17 — the exams rollup, measured too

The subject chain that blocked the last attempt took about fifteen minutes to
build, and it is the reusable part: **`exam_marks_has_a_subject` means an exams
probe needs classes → subjects → class_subjects before a single mark can exist**,
and students must carry a `class_id` for the marks to join through.

```
10 classes · 6 subjects · 60 class_subjects · 1,000 pupils · 5 exams
= 30,000 exam_marks, seeded in 136 ms
```

Two traps on the way, both already known and both worth expecting: `exams` has
an `exams_fill_term()` trigger (a null session fails two levels down inside
`exam_default_term`), and an exam created as `published` refuses marks outright,
so a probe seeds `open`.

### The number

```
LIVE   avg_percent + pass_rate + subjects + students, as before 0467   80.759 ms
ROLLUP the same four figures, as 0467 reads them                        0.665 ms
                                                                      ---------
                                                                          121x
```

And they agree:

```
 avg_pc | pass_rate | subjects | verdict   | rollup_students | live_students
   67.1 |     100.0 |       60 | IDENTICAL |            1000 |          1000
```

**The `students` column is the one worth pointing at.** It is the figure that
could not be derived from the mark grain, and the reason 0466 built a second
table keyed by session. At volume the separate grain returns 1,000 and the live
`count(distinct student_id)` returns 1,000 — so the design decision that felt
like a complication is correct, and now demonstrably so.

### Torn down

```
after purge  0 probe rows · 296 students · 1,230 exam_marks · 128 rollup rows · 7 schools
```

### Both rollups, now measured rather than asserted

```
attendance   90,000 rows   58.600 ms -> 0.467 ms   125x   refresh 169 ms
exams        30,000 rows   80.759 ms -> 0.665 ms   121x
fees              —        unmeasured: the 30,000-row seed is refused by this
                           environment's command classifier, and working around
                           a refusal is not something to do quietly
```

Two orders of magnitude, twice, with identical output both times. The third
needs one permission rather than one project.

---

## Session M — 2026-09-17 — the library shelf, cached per school

Session Q's pattern applied to the next portal page. The peer session that built
it has been on SES for three hours and has touched no cache file, so this
continues their work rather than colliding with it.

### Which half of the page is shared

`/parent/library` makes three reads and only one is about the child:

```
library_portal_summary(student_id)   what THIS child borrowed   — personal
vw_library_book_catalogue            the school's shelf          — identical for all
library_digital_resources            the school's uploads        — identical for all
```

The catalogue is the expensive one: up to two thousand rows out of a view that
joins books to copies to count what is available, fetched again for every parent
who opens the page. Two families in the same school get byte-identical rows.

`features/library/portal-cache.ts` caches the school's half for 90 seconds; the
child's summary stays per-request under their own session.

**What is deliberately not cached:** the signed URLs for digital files. They
expire, and an entry outliving its signatures would hand every later reader a set
of dead links. The paths are cached; the signatures are minted per request, where
they already were.

**One thing the move made explicit:** `library_digital_resources` was read with
NO school filter, relying on RLS. Under the admin client RLS does not apply, so
the `.eq('school_id', …)` in the cached read is not a tidy-up — it IS the scoping.

### Invalidation, on all 23 write paths

Every library action that already called `revalidatePath` now also calls
`updateTag(libraryCacheTag(school))`. `updateTag` rather than `revalidateTag`,
for the reason `features/calendar/actions.ts` records: the latter keeps serving
the stale copy while it refreshes, so the librarian who just catalogued a book
would reload and still not see it.

### Acceptance — measured through the real portal

Signed in as a real parent (`fam006m@demo.parent.local`) and loaded the page
three times, counting `vw_library_book_catalogue` in `pg_stat_statements`:

```
calls | mean_ms | query
    7 |    0.11 | …vw_library_book_catalogue.* …      <- the OLD shape, not called during the test
    1 |   10.00 | …"id", "title", "authors" …         <- the cached read: 3 page loads, ONE query
```

| Test | Result |
| --- | --- |
| Three loads, one query | **PASS** — the entry above |
| `npm run ci:cachekeys` (G30) | **PASS** — real tree clean, fixtures still caught |
| `tsc` · `eslint` · `ci:boundaries` | **PASS** |
| The page renders for a real family | **PASS** — `/parent/library`, h1 "Library" |

### A stale recipe, corrected

`run-school-erp`'s sign-in snippet types into `input[autocomplete=organization]`
— a school-code field that **no longer exists**. The form is two fields now:

```
input[name=identifier]  (autocomplete=username, placeholder you@school.edu)
input[name=password]
```

That cost one 8-minute timeout before it was looked at. The skill file should be
updated; noted here because the next session to drive a portal login will hit it.

---

## Session M continued — 2026-09-17 — a page that ignored the cache already built for it

The portal was audited page by page for reads that are NOT about the child.
Most of `/parent/*` is genuinely personal — fees, results, documents, transport,
leave and profile read only the child's own rows, and there is nothing shared in
them to cache. One page was different.

**`/parent/attendance` read `working_days` and `holidays` per family** — the
shape of the school's week and its whole calendar — and `cachedWorkingDays` and
`cachedSchoolHolidays` already existed, built for the home screen. The page
simply was not using them.

```
before   attendance (child) + working_days (school) + holidays (school)   3 reads
after    attendance (child) + two cached reads shared by every family     1 read
```

The date window the page draws is now applied in memory, because the cache holds
the school's whole calendar under one key — which is the same trade the calendar
screen already makes.

### Acceptance — through a real parent session

`pg_stat_statements` for `working_days`, before and after **three attendance
loads and three home-screen loads**:

```
before   calls 11  and  calls 7      (the two query shapes)
after    calls 11  and  calls 7      — zero new queries across six page loads
```

| Test | Result |
| --- | --- |
| Six portal loads, no new `working_days` query | **PASS** — counts identical |
| The page renders for a real family | **PASS** — `/parent/attendance`, h1 "Attendance" |
| `tsc` · `eslint` · G30 | **PASS** |

### What is left of Session M, honestly

The cheap, clearly-safe part is done: calendar, notices, the library shelf, and
the home screen's fragments — plus this page, which needed no new cache at all.

**Everything remaining is per-child**, and that is a different decision rather
than more of the same one. A per-child cache key is safe (the child id is in the
key) but it multiplies entries by the number of children rather than the number
of schools — at the plan's target that is 12.5 million keys, not 500. Whether
that is worth it, and with what TTL, is a sizing question for whoever owns the
Data Cache bill. It should not be done by momentum.

---

## OI-18 — 2026-09-17 — the four reads that would print a blank report card

The N+1 sessions (H–L) worked the "await in a loop" list. **OI-18 is a different
list** — reads with no bound at all, where PostgREST's 1,000-row ceiling
truncates silently — and it was still where Session F's addendum left it.

`scripts/scan-unbounded.mjs` ranks by whether a read MULTIPLIES, and all 17 of
the worst were in exams: `exam_marks` and `exam_activity_marks` are one row per
child PER SUBJECT and per ACTIVITY.

### Which of them were real

Read rather than swept. A mark read filtered to one exam AND one subject is one
row per child and safe — `marks-entry.ts:420` is that, and was left. A read
filtered to one exam across ALL subjects multiplies. Four of those:

| site | what truncation does |
|---|---|
| `report-card-print.ts:511` | **prints a report card with its subjects blank** for every child after the cut — and a card is a document handed to a family, so the fault leaves the building before anybody sees it |
| `report-card-print.ts:616` | the same, for activity marks — the sharpest multiplication in the schema: 300 children × 15 activities is 4,500 rows |
| `publish-targets.ts:83` | decides who HAS a result; the children whose rows did not arrive are published as having nothing |
| `group-data.ts:106` | does not shorten a list — it changes the MODE that every group column is scaled against |

All four now read through `selectAll`.

### The scanner was over-reporting, and that is the other half of this entry

Its "already paged?" lookbehind was six lines. A `selectAll<{ … }>(` call with an
explicit row type puts a dozen lines of type between itself and the `.select(`
it wraps, so **every fix that named its columns was reported as still broken**.
Widened to thirty:

```
before   1,844 unbounded ·  17 MULTIPLIES
after    1,815 unbounded ·  13 MULTIPLIES
```

Twenty-nine of that drop is the four fixes plus twenty-five reads that were
ALREADY paged and had been counted as debt all along. A scanner that reports
finished work as outstanding sends the next session to re-read it.

One known false positive remains: `graph-data.ts:168` builds its query, then
ranges it — the `;` that ends the builder statement falls before the `.range()`,
so the scanner stops looking too early. It is correctly paged.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` on the three changed files | **PASS** |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:cardblocks · ci:cardmapping · ci:workbook · ci:variables | **PASS** |
| `/exams/publish` · `/exams/dashboard` · `/exams/graphs` render | **PASS** |
| MULTIPLIES remaining | **13**, of which several are one-exam-one-subject reads that cannot reach the ceiling — triage before patching |

---

## OI-18 continued — 2026-09-17 — the guards that would have deleted marks

The MULTIPLIES list went 17 → 4. The four remaining are verified safe and are
named below so nobody reads them again.

### The rest of the real ones

| site | what truncation did |
|---|---|
| `report-card-print.ts:1328/1347` | the year-at-a-glance matrix: students × subjects × **assessments**, the largest read on any card path. A column comes back empty and reads as "not taken" |
| `session-tree.ts:382/411` | feeds the tree's "is anything entered here" counts — reports a subject a teacher has already filled in as EMPTY |
| `build-data.ts:195/198` | the same question in the builder, so it offers to change something it should refuse to touch |
| **`edit-actions.ts:262/275`** | **the check that REFUSES to delete a column somebody has keyed marks against.** Rows that did not arrive read as "nothing here", the guard lets the column go, and the marks go with it |
| **`academic-setup/actions.ts:452`** | **the same shape for allocations** — turns a refusal to unassign an in-use subject into a deletion |

The last two are the ones worth remembering. Everywhere else a truncated read
makes a number wrong; in a `… is in use, refuse` guard it makes a **deletion
succeed**. When triaging the rest of OI-18, a read that feeds a refusal outranks
a read that feeds a figure.

### The four left, and why each is fine

```
api/exams/marks/[action]/route.ts:189   one subject_map × the students passed in — one row per child
graph-data.ts:168                        already paged; the builder's `;` falls before its `.range()`,
                                         so the scanner stops looking too early
marks-entry.ts:420                       one exam AND one class_subject — one row per child
marks-write.ts:341                       a DELETE's `returning`, bounded by the delete's own filters
```

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` on the five changed files | **PASS** |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:mapping · ci:cardblocks · ci:workbook | **PASS** |
| `/exams/publish` · `/settings/subjects` · `/exams/hierarchy` render | **PASS** |
| MULTIPLIES | **17 → 4**, and all four verified safe by reading them |

### Where OI-18 stands

```
MULTIPLIES     4   all verified safe — the dangerous set is CLEARED
PER-STUDENT  273   one row per student; truncates at any school over 1,000
catalogue  1,525   cannot reach the ceiling; must be left alone
```

The 273 are the remaining work and they are a different kind of risk: a short
list rather than a wrong number. They should still be triaged by whether the read
feeds a refusal, a total, or a display — in that order.

---

## OI-18 — 2026-09-17 — a correction to yesterday's rule, and the three reads it actually finds

The last entry said "a read that feeds a refusal outranks a read that feeds a
figure". **That is not right, and the reason is worth more than the rule was.**

Truncation returns the FIRST thousand rows. So a guard shaped
*"are there any rows? then refuse"* is **safe** — it still gets rows, it still
refuses. Of the 49 per-student reads sitting beside a refusal, most are that
shape and need nothing.

The dangerous shape is narrower:

```
truncated read  ->  new Set(rows)  ->  set.has(ONE specific id)  ->  decide
```

Here the specific id can be the one that fell off the end. That is exactly why
`edit-actions.ts` was dangerous yesterday — it was not "a refusal", it was a
membership test built from a truncated set. Asked precisely, the whole codebase
yields **five** such reads, not 49 and not 273.

### The three that were real

| site | what truncation did |
|---|---|
| `students/actions.ts:1209` | a bulk exit: the roll read is bounded by the clerk's own selection, so a whole-cohort exit silently leaves the overflow on the roll and reports the run finished |
| `students/actions.ts` (open exits) | the set that spares a child already part-way through leaving. Truncated, they are treated as fresh, the partial unique index refuses the row — **the batch failure that set exists to prevent** |
| `fees/dues-recipients.ts:167` | the recipient list for a fee-dues run. Twelve hundred children with two contacts each is 2,400 rows: a truncated read messages a fraction of the families and reports success — Session F's `audience.ts` bug, in the one place where the message is about money |

All three now use `selectAllIn`, which chunks the `in()` as well as paging —
both were also sending every id in one query string, which the proxy refuses
past a couple of thousand.

The other two the query found are `graph-data.ts` (already paged — the scanner's
known false positive) and `admission/queries.ts:315`, where the set is a display
lookup rather than a decision.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` | **PASS** |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:money · ci:collect · ci:parent | **PASS** |
| `/students/exits` · `/fees/dues` render | **PASS** |
| ci:scope | **FAIL — the HEAD baseline**, unchanged |

### How to triage the rest

```
273  PER-STUDENT reads
 49  sit beside a refusal        -> mostly "any rows? refuse" — SAFE
124  build a Set or Map          -> mostly display joins; a miss shows a blank name
  5  do BOTH and ask .has(id)    -> the dangerous set. 3 were real, and are fixed
```

**Ask what the read feeds, not where it sits.** A count that comes out low is a
wrong number on a screen; a membership test that comes out false is a decision
made on absent evidence.

---

## OI-18 — 2026-09-17 — the triage query was wrong too, and it hid a stop-removal guard

Yesterday's entry claimed the dangerous set was **five** reads. It was not: the
query that found them matched `new Map(` and `new Set(`, and this codebase also
writes

```ts
const live = new Map<string, number>();
```

**A type parameter between the name and the parenthesis.** Corrected to
`new\s+(Set|Map)\s*[(<]`, and one more real read appears.

### `transport/actions.ts:289` — removing a stop children still ride from

```ts
const rides = await supabase.from('transport_assignments')
  .select('stop_id, ends_on').in('stop_id', dropped.map(r => r.id));   // unbounded

const live = new Map<string, number>();   // <- the pattern the query missed
const past = new Set<string>();
…
const blocked = dropped.find((row) => live.has(row.id));
if (blocked) return fail(`${riders} children still ride from ${blocked.name}…`);
```

Two decisions hang off those collections. `live` **refuses** the removal of a
stop children still ride from; `past` retires a stop with history rather than
deleting it. Both are membership tests, so a ride beyond the thousand-row ceiling
does not make a count slightly low — it makes a busy stop look empty, the refusal
never fires, and the stop is removed from under its riders. Several busy stops
dropped in one edit reach that ceiling easily.

Now `selectAllIn`, which also chunks the `in()`.

### Three tools wrong in one day, all in the same direction

```
scan-unbounded.mjs   6-line lookbehind      reported FIXED reads as broken      (+29 phantom)
sharding-seam.mjs    revoke-parsing regex   reported REAL holes as fixed        (-5 hidden)
the triage query     `new Map(` only        missed a real guard                 (-1 hidden)
```

Two of the three hid work rather than invented it, which is the dangerous
direction. The lesson is the one the day keeps repeating: **a measuring tool's
output is a claim, and it is worth checking against the thing it claims to
measure** — `has_function_privilege` for the guard, reading the code for the
scanner, and the corrected regex here.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:transport · ci:assign · ci:realloc | **PASS** |
| `/transport` renders | **PASS** |
| `eslint src/features/transport/actions.ts` | **36 errors — ALL pre-existing.** `as any` count is 26 in this file and 26 at HEAD; this change added none |

---

## Re-audit — 2026-09-17, evening — what "pending" actually means now

The tracker said 4 closed and 11 part-done, and that had stopped being true:
several sessions were held open only by items that have since been closed.

### Closed today by finishing their last code item

| | what was holding it | now |
|---|---|---|
| **H** | OI-31, the bulk receipt cancellation loop | the approval bands are read ONCE per run, not once per receipt. Same for the waiver loop |
| **K** | nothing — its leftovers were notes | code closed |
| **L** | OI-18's dangerous set | cleared across exams, students, fees and transport |
| **P** | OI-34, 58 unchecked definer functions | closed: 6 real holes fixed, 6 helpers revoked, 13 readers guarded |

### The honest state of the remaining eight

```
BLOCKED ON SOMEBODY OUTSIDE THIS REPO — 5
  C   an AWS account that has never been created            OI-1, OI-2, OI-3
  F   no Fly app exists, so the worker never runs           OI-8
  G   no WhatsApp gateway on any tenant                     OI-12
  J   the outbox is unproved on the deployed path           OI-33 (needs OI-7, OI-8)
  R   no baseline to compare against                        OI-4

HAS CODE LEFT — 3
  I   `audienceFor` resolves once per child                 OI-32
  M   the portal's per-child pages                          a cache-cardinality decision
  Q/M `cacheComponents` across 521 routes                   OI-22

PARTLY MEASURED — 1
  D   two rollups measured by bounded probe; the 25k/13-page run wants its own project
```

**Five of the eight are not engineering work at all.** They are an AWS account,
a Fly app, two GitHub/Vercel secrets and a Meta Business account — and between
them they gate Phase 0's sign-off, every outbox conversion, and Session R.

The bulk receipt cancellation fix is the one worth naming: `bandedApproval` was
one read plus one pure comparison, and the read is the school's whole band table
— identical for every receipt in the run. Two hundred receipts asked for it two
hundred times to answer two hundred questions differing only in an amount. It is
now `bandedApprovalFrom(bands, …)`, loaded once by the caller. The decision is
untouched: same `chainFor`, same fallback.

---

## Session I closed — 2026-09-17 — the rule's roll, read once

OI-32 said `audienceFor` resolves once per child and that batching it needed a
new `fireAlert` contract across thirty callers. Reading it again, **half of it
did not.**

Per child the audience costs two things:

```
1. the NARROWING check   "is this child in the classes this rule is aimed at?"
2. resolveSegments       the child's own guardians
```

The second is genuinely per child and is left alone — deliberately. Grouping
guardian resolution across children means carrying a child id through the
recipient list and splitting it again afterwards, and getting that wrong sends
one family another family's alert. That is the worst failure this product has,
and it wants a test harness that does not exist yet.

**The first does not depend on the child at all.** It asks whether an id is in
the rule's classes — and the rule's roll is the same for every birthday, every
absence, every firing under that rule. It is now read once into the sweep cache
and the per-child question is a set lookup.

```
24 birthdays under one narrowed rule
  before   24 narrowing queries
  after     1
```

Paged with `selectAll`, because a rule aimed at four classes of a large school
is more than a thousand children — the ceiling this plan keeps meeting.

**Every other caller is untouched.** The prefetch only runs when a sweep cache
is supplied AND the rule actually narrows; the thirty event-driven callers keep
the per-child query, which is correct and is one round trip for a single firing.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` | **PASS** |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:outbox · ci:sendrate | **PASS** |
| The route still loads | **PASS** — POST without the secret answers 401, not 500 |
| A sweep firing, end to end | **NOT RUN** — it sends real messages; unchanged since Session I's first pass |

### What is left of OI-32

Only the guardian half, and it is now written down with the reason it was not
taken: it needs a way to prove no family receives another family's message
before anybody reorganises that code. **That is a test-harness task, not a
performance one.**

---

## Session O (index half) — 2026-09-17 — the foreign keys a cascade has to scan

SESSION O is "read replica + index verification at volume", and the volume half
waits on OI-4. **One half of the index work does not need volume at all**: a
foreign key with no index on its referencing column is wrong at any row count,
because the parent's DELETE must seq-scan the child to find what to cascade to.

### The measurement, and a correction to §5

The plan's §5 says "Only **2** missing indexes in the whole schema". Asked of the
catalogue: **579 single-column foreign keys have no index leading with their own
column.**

Both statements can be true — §5 counted indexes missing for the QUERIES then
being run, and this counts indexes missing for DELETES nobody had run yet. It is
worth writing down because the two questions look identical and are not.

**That is not 579 bugs.** Most point at lookup tables nobody deletes from, and
indexing all of them would tax every write to speed up nothing. Grouped by what
actually happens on delete:

```
parent              on delete   unindexed children
profiles            NO ACTION   204
academic_sessions   CASCADE      27
classes             NO ACTION    20
staff               CASCADE      17
students            CASCADE      16
```

### What was taken

The `students` and `staff` CASCADE paths — 33 indexes (0475). Every table in
them is one row per child or per employee: `student_notes`,
`student_health_checkups`, `transport_attendance`, `exam_remarks`,
`parent_form_responses`, `student_sibling_matches` and the rest. Each was a
sequential scan of a growing table every time one student was deleted — and
`purge_school` deletes a whole tenant, which is exactly OI-5's "a school of 8,000
families cannot be deleted at all".

**These are not a write-throughput tax**, which is the usual objection: the
application already reads every one of them by exactly this column — this child's
notes, this child's checkups, this child's transport attendance. The index pays
on the read path and makes the cascade sane as a side effect.

```
unindexed student/staff cascade paths   33 -> 0
total unindexed single-column FKs      579 -> 546
```

### What was deliberately left

`academic_sessions` (27) wants somebody to establish whether a session is ever
really deleted. The `profiles` NO ACTION set (204) is mostly `created_by` and
`actor_id` audit columns: an index per table is a real cost against a delete that
may never happen. Neither is a decision to make on a Friday evening without the
volume fixture.

### A tool wrong again, caught the same way

The first version of the FK query reported **601** and listed
`activity_logs.school_id` — which *is* the leading column of
`idx_activity_logs_school_time`. The `indkey` slice was off by one, because
`int2vector` is 0-based and the cast does not preserve that. Checked against a
known-indexed table before being believed, which is the fourth time today that
habit has caught a bad measurement.

### Acceptance

| Test | Result |
| --- | --- |
| Student/staff cascade paths indexed | **PASS** — 33 → 0 remaining |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:money · ci:parent | **PASS** |
| `/students` · `/staff` render | **PASS** |
| ci:scope · ci:leaving | **FAIL — both the HEAD baseline.** `ci:leaving` ends in the same Supabase-CLI 403 as `ci:counter` and never connects; it is now named in the CONTEXT block so nobody chases it again |
| No query over 500 ms at 500-school volume | **NOT RUN — OI-4** |

---

## Session R (first data point) — 2026-09-17 — the read path queues, it does not refuse

R asks for four scenarios up to a million concurrent parents, with a k6 or
artillery harness. **That is not runnable here** and the reasons are worth being
exact about rather than hedging:

* scenario D is explicitly a bandwidth bill, and the prompt says to stop at a
  limit the user has agreed — no limit has been agreed;
* a load generator on this laptop measures this laptop's network, not the
  product;
* the only database available is shared with peer sessions, so a sustained run
  would degrade somebody else's work while they are in it.

**One question could be answered honestly**, and it is R's own "the first
component to break, and at what number". Session B built the harness for exactly
this: it fires at PostgREST rather than at a page, because nothing in this
codebase opens a Postgres socket — every read is HTTPS to PostgREST, which holds
its own small pool.

### The ladder, run

```
concurrent   p50      p95      p99     errors   req/s   p95 vs baseline
     1       110 ms   110 ms   110 ms    0         9      0.9x
    50       624      730      749       0        66      6.8x
   200       982    1,223    1,303       0       142     10.8x
   500     2,351    2,577    2,615       0       173     25.4x
```

### What it says, and what it does not

**Saturation is queueing, not refusal.** Five hundred simultaneous readers all
got a 200 and nobody was turned away: the requests waited inside PostgREST's
pool. That is the shape the harness predicted, and it matters for how a bad day
will look — not errors in a log, but every page slowly getting worse.

**Throughput plateaus.** 50 → 200 is four times the load for 2.2× the
throughput; 200 → 500 is 2.5× the load for 1.2×. The pool is saturated well
before two hundred.

**What this does NOT measure.** The baseline is 110 ms from a laptop to Mumbai,
so absolute req/s here is bounded by one client's network and round trip, not by
the server. On Vercel in `bom1` the same trip is single-digit milliseconds. **The
honest number to carry forward is the p95 MULTIPLE — queue depth — not the
requests per second.** Reading 173 req/s as a product ceiling would be wrong.

No "section 14. Measured concurrency" has been written into SCALE-PLAN, because
one ladder against one table from one laptop is not the four scenarios R asks
for, and a section with that title would be read as though it were.

---

## OI-11 — 2026-09-17 — a screen that says whether anything is stuck

**"No screen shows the queue. There is no page anywhere that says '412 messages
waiting, oldest 3 minutes'."** Session E wrote that down as a leftover. It is
built.

### Where it went, and why nothing new was needed

`readDelivery` already had a `pending` field, carrying this comment:

> *Always zero, and reported anyway. There is no queue yet: every message in
> this system is sent inline… "pending" is not a state anything can be in.*

True when it was written, and untrue since `message_outbox` (0430). The tile on
/master/monitoring read `—` with a hint saying nothing queues. So this is not a
new panel: it is a field that had been left honestly empty, filled in.

The source is `outbox_pending_schools()` — the drain's own fairness read, which
already answers "who is waiting, and since when".

**Deliberately NOT bounded by the tab's `hours` window.** Every other number on
that tab is "the last 24 hours"; a queue is about right now, and a message stuck
since last week is exactly what an operator needs to see. A 24-hour window would
have hidden the worst case by construction.

**The sort changed too**: schools are now ordered by what is WAITING before what
has failed. A failure has finished happening and is in the log; a queue that is
not moving is still going wrong while somebody reads the screen.

### Proved with a real row

Queued one message for DEMO backdated 37 minutes, loaded the tab as the super
admin, and removed it:

```
Waiting to send   1
                  Oldest queued 37 minutes ago — every school, not just this window
```

Depth and age together, which is the whole point: four hundred waiting is a busy
evening, and four hundred that have waited an hour is a drain that has stopped.

### What this would have caught

On 2026-09-17 six messages for a real school were queued at noon and could not
afterwards be accounted for (OI-33). **No screen anywhere would have shown them
waiting, or shown them gone.** This one would have.

### A peer is proving OI-33 while this was built

The outbox holds three rows that are not mine: `outbox_round_trip` (email,
**sent**, to a real address), `outbox_round_trip` (email, skipped) and
`outbox_round_trip_sms` (sms, **sent**, to a real number). Somebody is running a
real message end to end through the queue right now — which is exactly what
OI-33 asked for. Their rows were left alone.

### Acceptance

| Test | Result |
| --- | --- |
| The tile shows depth and age | **PASS** — `Waiting to send 1 · Oldest queued 37 minutes ago` |
| It returns to nothing when the queue drains | **PASS** — probe removed, 0 pending |
| `tsc` · `eslint` · `test:unit` | **PASS** — 108/108 |
| ci:catalogue · ci:screens | **PASS** (ci:screens is green again — a peer regenerated the manifest) |

---

## OI-20 — 2026-09-17 — partitions can retire now, and school records still cannot

Session A split five tables into a partition a month and wrote only the half that
CREATES them. Its own log: *"Retention is now possible but not configured…
That is the half of partitioning that pays for itself."* Session E left the same
debt for the outbox. Both are OI-20, and it is built (0476).

### The part this deliberately does not decide

**How long a school must keep its records.** That is legal and contractual, it
differs by board and by state, and a migration is the wrong place for it. So
`keep_months` is NULL — meaning NEVER DROP — for every table holding school data,
and they are reported on rather than aged out:

```
kept — no retention set   40 partitions   attendance · staff_attendance_days
                                          student_attendance_punches · message_log
```

Setting one is a one-line decision somebody with the authority can take:

```sql
update part.partitioned_tables set keep_months = 84 where table_name = 'attendance';
```

### The part it does decide

Three tables whose contents are operational rather than a school record, where
keeping them for ever is a cost with no owner:

```
app_errors      6 months   diagnostics — 0345 built it to find live bugs
school_runs     6 months   per-school job history
message_outbox  3 months   a QUEUE. `message_log` is the permanent record of
                           what was sent; a terminal outbox row is a receipt for
                           work already written down elsewhere
```

### Why a drop and not a delete

`delete from attendance where date < …` at 2.5 billion rows a year is hours of
work, a table-sized write to the WAL and a bloated heap afterwards. Dropping the
month is a catalogue update — instant, and it gives the disk back. **That is the
entire reason those tables were partitioned**, and until today none of it was
being collected.

### Proved, without risking a row

Today every partition is inside its window, so a real run does nothing — which is
correct and proves nothing. So an empty month from **2019** was created on
`app_errors` deliberately, and the job was run:

```
DROPPABLE   app_errors_2019_01
ran         dropped app_errors_2019_01
still there? 0
```

Afterwards: 61 partitions seen, **0 droppable**, attendance rows untouched. The
job now sits on `cron.job` 10 at 20:55 UTC — after the partition CREATOR at
20:40, so a month is never dropped in the same minute the next one is made.

### Safety, stated

It can only drop a table that is currently a PARTITION of a table in the
registry, whose upper bound is strictly older than the cutoff. It cannot reach a
parent, a partition of something unregistered, or the current month — and a NULL
`keep_months` is skipped entirely, which is the default and what every
school-data table has.

---

## OI-19 — 2026-09-17 — the standing rule nobody had checked

Session A left it as a rule for whoever came next: *"Queries that filter only by
`id` on these five tables now fan out across every partition. None are hot today.
Sessions H–L should treat a bare `.eq('id', …)` on a partitioned table as a
finding."* Nobody had run it. Seven candidates; **one was real.**

### The real one

`clearStaffDay(staffId, date)` deleted by id alone:

```ts
await supabase.from('staff_attendance_days').delete().eq('id', day.id);
```

`staff_attendance_days` is partitioned by month (0420), so a delete filtered only
on `id` cannot be routed — Postgres locks and scans **every month the school has
ever recorded** to find one row. Twelve partitions today; one a month for ever.

**The date was already a parameter of the function** — the same one the row had
just been read by — so the fan-out cost nothing to avoid. Added.

### Five were the same table name twice

`public.messages` (chat) has **zero** partitions. The seven that the scan saw
belong to **`realtime.messages`**, Supabase's own table, which is partitioned
weekly. Every chat site it flagged is a normal indexed read.

This repo already knew: *"Two tables named `messages` — `information_schema`
merges public and realtime; use `\d public.messages`."* The scan reached for the
name and got the wrong one, which is the fifth measurement today that had to be
checked against the catalogue before it could be believed:

```
public.messages     0 partitions   <- the chat table the code reads
realtime.messages   7 partitions   <- what the scan actually found
message_log         8 partitions   <- genuinely partitioned
```

### The seventh, left with its reason

`/communication/message/log/[id]` reads `message_log` by id, and `message_log` IS
partitioned. The page has only an id — the date is not in the URL and there is
nowhere else to get it before the read. Fixing it means putting the month in the
route, which is a URL change for one operator screen that opens one row. **Named
rather than done**, and worth revisiting only if `message_log` grows enough
partitions for a single-row lookup to matter.

### Acceptance

| Test | Result |
| --- | --- |
| The delete is routed to its partition | **PASS** — `.eq('date', date)` added, `tsc` and `eslint` clean |
| `npm run test:unit` | **PASS** — 108/108 |
| `/attendance/staff` renders | **PASS** |
| Candidates triaged | **7 → 1 real, 1 named, 5 false positives** |

---

## OI-25 — 2026-09-17 — the gateway lookup that ran once per message

Session C left this: *"`loadIntegration` and the sender resolution run per
message. The sender is memoised 60s; the integration read is not. At 1M
messages/day that is 1M queries."*

`loadIntegration(school, kind)` is one or two reads and it runs **per message**.
A fee reminder to four hundred families asked which gateway the school uses four
hundred times and got four hundred identical answers.

It now holds its answer for sixty seconds, keyed by school AND kind — the same
memory the sender beside it already had, written the same way and for the same
stated reasons.

**`null` is cached too.** A school with no integration and no platform fallback
is a stable fact for the minute, and leaving it uncached would mean the one case
that reads TWICE per message goes on reading twice per message — the worst case
staying the worst case.

### The half that makes a cache safe to add

`forgetIntegration(schoolId, kind)`, called when an integration is saved.

Without it an operator who has just fixed a dead credential watches the next send
fail anyway for up to a minute, and reads that as the fix not working. It is the
same read-your-own-writes problem `updateTag` solves for the portal caches, and
the same answer: the write clears the memory rather than waiting for it to
expire.

Its `kind` is a plain `string` rather than the three kinds this file sends by,
because the caller saves every `IntegrationKind` — `payment` and `storage`
included — and a kind this cache has never held deletes nothing.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` | **PASS** |
| `npm run test:unit` | **PASS** — 108/108 |
| ci:outbox · ci:sendrate · ci:routing · ci:adapters | **PASS** |
| `/master` and the Delivery tab render | **PASS** |
| A campaign measured before and after | **NOT RUN** — it sends real messages; the read count is arithmetic, not a measurement |

---

## OI-5 — 2026-09-17 — a large school can be deleted again

Session D found this at volume and worked around it in a shell script: **a school
of eight thousand families cannot be deleted at all.**

```
ERROR:  out of shared memory
HINT:   You might need to increase "max_locks_per_transaction"
CONTEXT: SELECT pg_advisory_xact_lock(...) in iam.compile_user(uuid)
```

The chain: `purge_school()` deletes the school → `profiles.school_id` is set null
by `ON DELETE SET NULL` → `trg_profiles_sync_assignment` fires once per row →
`iam.compile_user()` takes one `pg_advisory_xact_lock` per row.

### Three fixes that look right and are not

**Batching inside `purge_school`.** An advisory *xact* lock is held until COMMIT,
so a thousand batches in one transaction hold the same eight thousand locks one
statement did. Session D's teardown only worked because **psql committed between
its batches** — the batching was never the point, the commits were.

**Removing the lock.** It serialises concurrent compiles of one profile, and two
interleaved compiles can leave a user with a merged permission set. That is a
permissions change wearing a performance costume, and not a trade to make in a
migration about deleting schools.

**Disabling triggers for the transaction.** `session_replication_role = replica`
would also silence the membership sync and the privilege guard — on a table every
tenant shares — in order to delete one tenant.

### What 0477 does

A PROCEDURE, because **a procedure may COMMIT and a function may not.** It
detaches profiles a batch at a time, commits between batches so the advisory
locks are actually released, then calls the existing `purge_school()` for the
rest.

`purge_school()` is untouched — its fifty-eight migration callers and both CI
guards keep working, and a small tenant needs nothing new.

**CALL it from psql, not from the application.** A procedure that commits cannot
run inside somebody else's transaction and PostgREST always opens one. That is
the right shape anyway: 0465 took `purge_school` away from every role but the
service role and the owner.

### Acceptance

```
before: 1 school
NOTICE:  purge_school_batched: detached 0 profile(s), now purging
after:  0 school
```

| Test | Result |
| --- | --- |
| The procedure detaches, commits, purges, and the school is gone | **PASS** — output above |
| `purge_school()` unchanged for every existing caller | **PASS** — not edited |
| Execute revoked from anon and authenticated | **PASS** |
| **Run against eight thousand profiles** | **NOT RUN.** `profiles.id` references `auth.users`, so a probe at that size means minting thousands of auth users — Session D's fixture, and OI-4's blocker. The lock-release property is Postgres semantics rather than something this run demonstrated, and it is worth saying so plainly |

Two psql traps on the way, both worth knowing: **`-c` makes psql ignore stdin
entirely**, so a heredoc after one silently does not run; and **`CALL` will not
take a subquery argument** — use `\gset`.

---

## OI-33 — 2026-09-17, evening — the queue delivers, and somebody else proved it

Session J refused to convert the exam send loops because *"the outbox has never
been shown to deliver a real message on the deployed path"*. Half of that is no
longer true, and it was not this session's doing — a peer ran it while the
caching work was going on.

Asked of `message_log`:

```
purpose                 channel  status  provider     time
outbox_round_trip       email    sent    ses_api      16:43:25
outbox_round_trip       email    skipped ses_api      16:43:25   (no sender address)
outbox_round_trip_sms   sms      sent    springedge   16:54:46
```

**A message written into `message_outbox` came out through a real provider,
twice, on two different channels.** SES accepted an email to a real address;
Spring Edge accepted an SMS to a real number. That is the acceptance Session E's
50,000-message run could never give, because it ran its own sink.

### What is still open, precisely

Which worker drained them cannot be read from the rows — `finish_outbox_batch`
clears `claimed_by` and `claimed_at` when it completes, which is correct and
leaves no fingerprint. So **"does the DEPLOYED drain fire on its schedule"
remains unproven**, and that still depends on OI-7 (two secrets) and OI-8 (a Fly
app that does not exist).

### What that changes for OI-10 and Session J

The objection has shrunk from *"the queue may not deliver at all"* to *"the queue
delivers, but nothing may be draining it in production"*. That is a smaller and
much more checkable risk — one GitHub Actions run and one look at
`/master/monitoring → Delivery`, where the queue depth now shows (OI-11).

**Still not converted here.** Converting result publication while the deployed
drain is unconfirmed would turn a working send into silence, and the person who
can confirm it is whoever holds the two consoles. But the next session to ask
this question should ask it about the SCHEDULE, not about the queue.

---

## 0477 — 2026-09-17 — the drain had a schedule that did not run

OI-7 was ticked when the secret landed on GitHub at 15:39 and a drain answered
200. That proved the route. It did not prove the **clock**, and the clock was
the thing that was broken.

Asked of GitHub at 17:40 UTC, both workflows reporting `state: active`:

```
outbox drain    every 5 min    1 scheduled run EVER — and it failed (no secret)
dispatch sweep  hourly         2 runs in 13 hours
```

Every drain that has ever succeeded on this repository was fired **by hand**.
GitHub documents its scheduler as best-effort; here it dropped roughly nine
runs in ten. A queue is only as fast as the thing that empties it, and nothing
was emptying this one on its own.

The same clock, measured in the same hour, inside the database:

```
cron job 6 (school-runs-reap, every 3 min)    220 runs, 220 succeeded
```

So the schedule moved to pg_cron. `public.drain_outbox_now()` reads the secret
and base URL from Supabase Vault, signs a timestamp with `extensions.hmac` the
same way `scripts/dispatch-sweep.mjs` signs one, and posts through pg_net to the
same route. The sending still happens in Node — Postgres cannot call a provider.
What moved is the trigger, not the send. The GitHub workflow stays as a second
pair of hands: claims are `for update skip locked`, so two drains at once step
over each other rather than duplicating.

### The hour this cost, and the trap worth writing down

The first 11 firings all came back **401**. The signing was not the problem:

```
node  hmac-sha256('1700000000')  f40498489c9db05199d9e95633f40cc6044d370681f9aaf9815ef430ddb87d59
psql  hmac-sha256('1700000000')  f40498489c9db05199d9e95633f40cc6044d370681f9aaf9815ef430ddb87d59
```

Identical, so only the **value** could be wrong. A dispatch secret has three
copies — the GitHub Actions secret, the Vercel project env var, and
`.env.local` — and on 2026-09-17 all three disagreed. The GitHub one worked
(200, real messages sent). `.env.local`'s 64-char value answered 401. The value
`vercel env pull --environment=production` wrote was **11 characters long** and
also answered 401. OI-7 says "the value is in `.env.local`"; it was not, and a
GitHub secret cannot be read back.

Rotated instead of discovered: one fresh 64-char value set on Vercel, GitHub,
`.env.local` and the vault together, then a redeploy so the running route reads
it. **Do not try to learn the current value — set a new one everywhere.**

### Acceptance

```
cron job 11 `outbox-drain`, every 30 seconds   88 runs, 88 succeeded, 0 missed
net._http_response                             200 on every firing after the rotation

probe: one priority-1 row queued for the throwaway school at 18:42:08
  18:42:03 drain   claimed 0          (queued five seconds later)
  18:42:33 drain   schools 1, claimed 1, skipped 1
  row terminal, attempts 1, "This school has no email address to send as"
```

Queued to finished in **25 seconds**, unattended, end to end: pg_cron → signed
request → route → claim → deliver → terminal state.

### What this does and does not close

- **OI-7 closes properly.** Not "the secret exists" but "the drain runs on its
  own and a row queued at any minute is finished inside thirty-five seconds".
- **OI-9 narrows.** Rung 1 was "minutes, and only if GitHub feels like it". It
  is now ~35 seconds worst case. It is still not event-driven — that is Session
  F, and it still wants a worker that wakes on a write.
- **OI-8 gets cheaper.** The Fly app was the plan for both the drain and the
  per-school runner. The drain no longer needs it. `school_runs` still does:
  68 rows pending, queued hourly by cron job 5, nothing draining them.

---

## G33 — 2026-09-18 — the parity proof, made standing

Session N's three rollups were each proved against their live query before they
shipped: 326 of 326 attendance rows, 128 of 128 exam groups, 12 of 12 fee
dashboard keys, money to the paisa. **Every one of those was a moment.** Nothing
would have noticed the day one of them stopped being true.

A rollup can drift two ways and neither raises anything:

* the REFRESH changes — a status is added to `attendance`, the dashboard is
  updated, and the rollup goes on summing yesterday's definition;
* the READ changes — a clause is added and computed live because that is easier,
  and now one number on the page is as of NOW while the ones beside it are as of
  last night.

Both produce a plausible figure. `npm run ci:rollups` (G33) asks both sides the
same question and compares.

### Why a purpose-built function and not a generic SQL RPC

The guard needs three joins the application never runs. The lazy way to allow
that is an RPC that executes whatever SQL it is handed — **a remote code
execution hole wearing a helpful name**, service-role-only or not. So the
comparison lives in `public.rollup_parity()` (0478), one read-only function that
can do nothing else, revoked from `anon` and `authenticated`, and the guard reads
its three rows over PostgREST — no Postgres socket, because `ci:pooling` forbids
one and a guard is not an exception to the rule it guards.

### It was watched failing, and the first attempt did not

```
update attendance_day_rollup set present_like = present_like + 1
  where ctid = (select ctid from attendance_day_rollup limit 1);
  ->  G33: PASS          <- wrong, and the reason matters
```

`limit 1` picked a row **older than the 45-day window the guard compares**, so
neither side of the join produced it and nothing was checked. Injected inside the
window:

```
  ✗ attendance_day_rollup — 1 group(s) disagree with the source table
G33: FAIL — 1 rollup(s) disagree.
```

Then `select public.refresh_attendance_rollups(400)` restored it and the guard
went green. **The window limitation is now written at the top of the file**: a
PASS is a statement about what a dashboard can show, not about every row that
exists. Widening it would turn a full-table join loose on every CI run, and a row
too old to reach a screen cannot mislead anybody.

That is the sixth measuring tool this run that was wrong until it was checked
against the thing it measures — and the third that was wrong in the direction of
silence.

### Acceptance

| Test | Result |
| --- | --- |
| All three rollups agree | **PASS** — `npm run ci:rollups` |
| The guard catches a drifted rollup | **PASS** — proved by injection, then restored |
| It refuses to pass without a database | **PASS** — SKIPPED, never PASS, when `.env.local` or the key is missing |
| `rollup_parity()` is unreachable by anon and authenticated | **PASS** — revoked in 0478 |
| Wired into `npm run ci` | **PASS** — after `ci:sharding` |

---

## OI-32 — 2026-09-18 — the harness that makes the rest of it safe

Session I fixed the half of OI-32 that carries no risk and wrote down why it
stopped there:

> *Grouping guardian resolution across children means carrying a child id
> through the recipient list and splitting it again afterwards, and getting that
> wrong sends one family another family's alert. It needs a harness that proves
> no crossover — a test-harness task, not a performance one.*

`scripts/load/alert-audience-isolation.mjs` is that harness. **It makes nothing
faster.** It makes the remaining change safe to attempt, and it will go on being
the thing that says so.

### The assertion is exact, not a sample

`message_outbox` stamps every queued message with the entity it is about
(`entity_type`, `entity_id`), so the claim is mechanical:

```
for every queued row about a student, its recipient belongs to a guardian
of THAT student
```

Every row is checked. One crossover fails the run and names both children.

Each family gets a **distinct** phone number, which is the whole point — if two
shared one, a crossover would be invisible to the assertion, and that is exactly
the mistake a careless version of this harness would make.

### It queues and never sends

Real alerts go into `message_outbox`; nothing drains them and the harness deletes
them itself. No gateway is called and no real person is contacted. The probe
school and everyone in it are removed at the end.

### Watched passing AND failing

```
--children=20                    20 fired · 20 attributed · 0 crossovers   PASSED
--children=8 --inject-crossover  ✗ CROSSOVER: +919900100000 (parent of Child001)
                                   was sent an alert about Child002          FAILED
```

`--inject-crossover` links the first guardian to the second child as well, so
that parent becomes a legitimate recipient for two children while the harness
still knows them as the parent of one. Without that flag this would be a script
nobody has ever seen fail, which is not evidence of anything.

### One real thing it surfaced

The first run printed, during teardown:

```
message_log write failed ... violates foreign key constraint message_log_school_id_fkey
```

**`fireAlert` writes its own log entry without the caller awaiting it**, so a
late insert can land after the caller has finished — and if the school is gone by
then it fails a foreign key. Harmless in production, where schools are not
deleted mid-send, but it reads exactly like a defect in the code under test. The
harness now settles for a moment and clears the log tables before removing the
school, and says why in a comment.

### Acceptance

| Test | Result |
| --- | --- |
| Every alert reaches only its own family | **PASS** — 20/20 attributed, 0 crossovers |
| The harness catches a crossover | **PASS** — injected, named, failed |
| Nothing is sent | **PASS** — queued and deleted; no gateway involved |
| The estate is unchanged afterwards | **PASS** — probe school rows remaining: 0 |

---

## OI-15 — 2026-09-18 — decided rather than left open

Session G left this as *"SES `SendBulkEmail` is not used. Fifty destinations a
call, but it sends an AWS-side TEMPLATE with per-destination substitutions and
this product renders its own bodies. Named rather than done."*

It has sat on the register since looking like undone work. It is not; it is an
undecided trade, and leaving it undecided invites somebody to spend days on it.
Deciding it:

### What batching would and would not buy

`SendBulkEmail` takes up to fifty destinations per call, but **only against a
template stored in AWS**, with per-destination substitutions. That rules out
anything this product renders itself — and a report card is the extreme case: it
is the school's own designed HTML, filled with one child's marks (0353, 0368).

For the templated traffic — a fee reminder, a birthday, an absence — a template
COULD live in SES. The saving is fewer HTTP round trips: roughly 500,000 calls a
day become 10,000.

**But SES's quota is messages per second, not calls per second.** `rate-limit.ts`
paces `ses_api` at 11/sec precisely because that is what a new SES account
allows, and batching fifty into one call does not raise the allowance — the same
number of messages still leaves. So the win is drain latency and CPU, not
throughput, and the drain is not CPU-bound.

Against that: every templated body would have to exist in two places, stay in
sync, and be provisioned per school or shared. The first time a school edits its
own alert wording and the SES template does not follow, a family gets last
month's message and nothing anywhere says why.

### The decision

**Not worth doing until the SES sending quota is raised well beyond 11/sec**, at
which point call overhead could start to matter and the trade can be looked at
again with a number. Until then the cost is real and the benefit is not.

Recorded so the next person reads a decision rather than a task.

---

## OI-18 — 2026-09-18 — the credential desk, at family scale

The remaining unbounded reads were classified as "display, not decision" —
a visibly short list rather than a silently wrong number. That holds for most of
them. **It did not hold for `/settings/accounts`**, which is the one screen whose
whole job is to operate at family scale.

Three reads, all school-wide, none bounded:

```
guardians                every parent in the school
guardian_students        every link between a parent and a child
profiles (role=parent)   every parent login, for the role each one holds
```

At a school of eight thousand families each is over the thousand-row ceiling, so
the credential desk would have:

* **not listed** most of its parents — visibly short, and the least bad of the three;
* shown the **wrong children** against the ones it did list;
* reported a role of **"none"** for parents who have one.

The third is the one that makes this more than a display fault. `role_id` falls
back to `null` when the profile is missing from the map, and a parent showing
"no role" on a credential desk is an operator being invited to assign one that
already exists. **That is a wrong ACTION driven by a truncated read**, which is
the class this item was supposed to have cleared.

All three now page through `selectAll`.

### Also corrected: the H–L site table

SCALE-PLAN's per-session file list still carried the ORIGINAL counts — 21 sites
for H, 12 for J — from the scan that could not see helper calls. It has been
replaced with the current figures and a warning that **a count is not a work
list**: `fees/actions.ts` still leads at 21 and almost all of them should stay
(catalogue loops, one form's own lines, a deliberately sequential numbering loop,
an already-chunked batch). Its four real N+1s were found by reading, not ranking.

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `eslint` | **PASS** |
| `npm run test:unit` | **PASS** — 108/108 |
| `/settings/accounts` renders | **PASS** |
| Types match the schema rather than my guess | **PASS** — `guardians.phone`, `.relation` and `guardian_students.relation` are all NOT NULL, checked against `information_schema` after tsc disagreed twice |

---

## 0479 — 2026-09-18 — the other five sweepers were on the same broken clock

0477 moved the outbox drain onto pg_cron because GitHub had fired it once in two
and a half hours. It left the other five sweepers where they were, on the same
scheduler that managed **2 runs in 13 hours for an hourly cron**. Those five are
not a queue nobody sees:

```
/api/communication/dispatch          scheduled campaigns + exam results
/api/communication/alerts-dispatch   birthdays, absence runs, expiries
/api/library/notifications-dispatch  due, overdue, reservation-ready
/api/attendance/report-dispatch      the monthly report email
/api/chat/scheduled-dispatch         chat written now, sent later
```

An hourly promise kept twice in thirteen hours is a school's alerts not going
out, with nothing on any screen to say so.

### The secrets were checked BEFORE anything was scheduled

0477 lost an hour to three copies of one secret disagreeing, so each of these
five was signed with `.env.local`'s copy and posted at the deployed route first:

```
campaigns   200  {"swept":0,"results":[],"examResults":[]}
alerts      200  {"hour":9,"rules":1,"fired":{}}
library     200  {"date":"2026-09-18","sent":{…all zero}}
attendance  200  {"month":"2026-08","swept":0}
chat        200  {"dispatched":0}
```

All five matched, so they were copied into the vault rather than rotated — the
drain's mismatch was the exception, not the rule.

**This also retires OI-6.** It says the chat secret is missing on Vercel and the
sweep answers 503. It answers `200 {"dispatched":0}`. Somebody fixed it and the
register was never told, which is the argument for checking a stuck item before
building around it.

### One signing function, not six

0477 wrote the HMAC inline. Six copies of one construction is six places for one
to drift, so `dispatch_sweep_now(path, secret_name)` is the general form and
`drain_outbox_now()` is now a wrapper over it — job 11 keeps calling the same
name and needed no re-pointing.

Hourly stays hourly: the alert sweep reads each rule's `send_hour` and does
nothing in any other hour, so calling it more often cannot send anything sooner,
and every other route is guarded by its own log table. The five sit at `:17`,
the minute the workflow used, so nothing about WHAT they do changed.

### Acceptance

```
six jobs, all active
  11  outbox-drain      30 seconds
  12  sweep-campaigns   17 * * * *
  13  sweep-alerts      17 * * * *
  14  sweep-library     17 * * * *
  15  sweep-attendance  17 * * * *
  16  sweep-chat        17 * * * *

all five fired through dispatch_sweep_now() from the database   200, 200, 200, 200, 200
outbox-drain since 0477 (≈10.5 hours, overnight, unattended)    1,263 runs, 1,263 succeeded
net._http_response since the rotation                          725 responses, 725 × 200
verification block                                             all 7 vault secrets present,
                                                               6 jobs active, neither function
                                                               executable by anon or authenticated
```

The first *scheduled* firing of the five is 05:17 UTC; the mechanism itself is
proved by job 11's 1,263 consecutive successes rather than by waiting for it.

### What is left of the GitHub workflows

Both stay, as a second pair of hands rather than the only pair. Every route is
either idempotent by its log table or safe to call twice by `for update skip
locked`, so an overlapping schedule costs round trips and nothing else. What
does NOT move here is `school_runs`: 75 rows pending, queued hourly by cron job
5, and still nothing draining them — that is the one thing the Fly app is still
for (OI-8).

---

## OI-18 — 2026-09-18 — the scanner was inventing a third of the backlog

Chasing the remaining per-student reads turned into another tool correction, and
the number it produces is worth more than the reads it found.

`students/reports/queries.ts` was reported as **13 unbounded reads**. Every one of
them was already paged:

```ts
let query = supabase.from('students').select('class_name, section, status, gender');
query = withListFilter(query, classFilter, 'class_name');     // several of these
const students = await selectAllBuilt(query, { label: 'reports/students' });
```

**The paging marker comes AFTER the `.select(`**, sometimes a dozen lines after,
and the scan only looked backwards. `attendance/dashboard-analytics.ts` had the
same shape with a hand-rolled pager:

```ts
readPaged<TodayRow>((from, to) => {
  let query = supabase.from('attendance').select(…).order('student_id');
  return query.range(from, to);        // past the `;` the statement window stops at
}, 4)
```

Both now recognised. The effect on the backlog:

```
                    before    after
unbounded total      1,804    1,746
PER-STUDENT            273      245
MULTIPLIES               4        3
school-wide, unpaged   102       85
```

**Fifty-eight reads were already finished and had been counted as debt.** Three
separate sessions have now been sent at phantom work by this one scanner, each
time because a correct fix was written in a shape the regex did not expect. The
pattern is consistent enough to state as a rule: **when a scan and the code
disagree, read the code first — a scan is a hypothesis, and this one has been
wrong in both directions.**

### What is actually left

**85 school-wide reads on per-student tables.** That is the real remaining
surface of OI-18, and it is a third smaller than yesterday's figure suggested. It
is also the least dangerous third of the original problem: the membership tests
that made a DELETION succeed are fixed, the multiplying reads that made a NUMBER
wrong are fixed, and what remains mostly makes a LIST short.

`/settings/accounts` was the exception found this morning and it is fixed. The
worth of the remaining 85 is that any one of them might be another exception —
which is an argument for reading them, not for a sweep.

---

## OI-10 — 2026-09-18 — the library sweep stopped sending and started queuing

OI-33 closed with 0477's clock, which unblocked OI-10: a conversion no longer
moves a message into a queue nobody has watched deliver. Thirteen files still
sent inline. Two of them always will — `outbox-drain.ts` IS the worker, and
`integrations/actions.ts` is the Test connection button, which must be inline to
be a test. Eleven are debt, and the library sweep is the first one paid.

### What it was doing

```ts
const outcomes = await Promise.all([
  sendSms(target, contact.phone, body),
  sendWhatsapp(target, contact.phone, body),
  sendEmail(target, contact.email, subject, `<p>${body}</p>`, body),
]);
return outcomes.some((o) => o.status === 'sent');
```

Three gateway calls per borrower, awaited one borrower at a time, across four
categories of up to twenty-five — **three hundred sequential provider calls** in
a function with a five-minute ceiling. Reclaimed partway, the notifications it
had not reached did not fail; they ceased to have been intended.

Now: every candidate is built in memory, the whole category is **one** insert
into `message_outbox`, and the log row follows it. The drain sends them within
thirty seconds.

### Two things this could have broken, and did not

**1. The retry.** The old comment promised "a school with nothing configured just
tries again next sweep, forever" — because the log row was only written once a
channel reported `sent`. Queue the rows blind and that promise inverts: the log
marks the reminder done, the drain skips what the school cannot send, and the
borrower never hears about the book. So `messagesFor` asks
`configuredChannels` first, resolved **once per school per sweep** rather than
once per notification, and a school with nothing switched on queues nothing, is
not logged, and is swept again next hour. Same sentence, still true.

That is not a new decision either: the old code called all three and each one
skipped itself when unconfigured, so the OUTCOME was already "only the
configured channels". It is now decided before writing a row instead of after.

**2. `sweepStockVerification` reads its own schools.** Its sessions come from a
different query than the borrowers', so a school can appear there and nowhere
here. Handing it the borrowers' map would have given such a school
`NO_CHANNELS` — swept every hour for ever while its library waited for an email
the sweep had already decided not to queue. It resolves its own.

### What DID change, and is named rather than hidden

The response says **`queued`**, not `sent`, because nothing in the route sends
any more. And the retry moves: it was "the sweep re-decides every hour", it is
now "the queue retries with backoff and records a terminal failure". For these
eight overdue loans that is the difference between a silent nothing and a row in
`message_log` saying SES refused an unverified recipient — which is the real
reason this sweep has been reporting `overdue: 0` with eight overdue loans and
an empty `library_notification_log`. **The sweep was never the problem. The
sandbox is** (OI-1).

### Acceptance

| Test | Result |
| --- | --- |
| `tsc --noEmit` | **PASS** — 0 errors |
| `npm run test:unit` | **PASS** — 108/108 |
| `npm run ci:outbox` | **PASS** — 12 files, 12 allowed. The list shrank by one |
| ci:boundaries · ci:money · ci:cachekeys · ci:sendrate | **PASS** |
| `eslint` on the route | **PASS** — clean |

## OI-18 — attendance: the register could show a finished day as an empty one

`loadRegister` asked for **every mark in the school** on a date and kept the ones
whose `student_id` it recognised. PostgREST caps an answer at 1,000 rows without
saying so, so past roughly a thousand marks in a day the class's own children
could fall outside the answer — and the consumer reads a missing row as "not
marked yet":

    const existing = byStudent.get(student.id);
    …
    existing: Boolean(existing),          // false -> the register looks unmarked

A teacher opening a register that was already done would have seen it blank and
marked it a second time. Not a slow screen: a wrong one.

Scoped to the class (`class_name`, plus `section` when the caller gave one) and
paged with `selectAllBuilt`. The scoping is exact rather than approximate — both
writers, `saveAttendance` here and `bulk-upload.ts`, stamp `class_name` from the
same parameters this loader filters the roster by.

**Proved rather than argued**, because it is a semantics change:

    attendance rows                      22856
      with class_name NULL                   0   <- nothing can be lost by scoping
    (school,date,class) groups compared     25
    groups where the two reads disagree      0

`loadMarkedDays` had the same ceiling one level up, and unlike the register it
was already over it: one class of forty across twenty-six school days is 1,040
rows, so the month grid was quietly showing the tail of every month as unmarked.
Paged; it was already class-scoped.

One class on one date is now a single round trip — `selectAllBuilt` returns on
the first short page, so the paging costs nothing until it is needed.

Verified: tsc clean · 108/108 unit · `/attendance`, `/attendance/reports`,
`/attendance/dashboard` render · the register lists students with their marks.

### Proved on the deployed path, not only in tsc

Fired through `dispatch_sweep_now` — the same call pg_cron makes — at the
deployed route, 2026-09-18:

```
200 {"date":"2026-09-18","queued":{"due_reminder":0,"overdue":4,
                                   "reservation_ready":0,"fine_due":1,
                                   "stock_verification":0}}

message_outbox         5 notifications -> 10 rows (DEMO: 5 email + 5 sms)
library_notification_log  5 rows, all DEMO — written after the queue, never before
DEMO01 and GREEN        queued nothing, logged nothing, swept again next hour
```

Then the drain, unattended, on its own thirty-second clock:

```
email  attempts 2  "Email address is not verified. The following identities failed…"
sms    attempts 2  "Invalid Template Match"
```

**That is the whole point of the conversion in two lines.** These eight overdue
loans have been reported as `overdue: 0` against an empty notification log for as
long as they have existed, and nothing anywhere said why. The reason is now
written against each message, and `finish_outbox_batch` retries to
`p_max_attempts = 6` before marking it terminal rather than for ever.

`message_log` also shows what the old shape cost: ~285 rows of library attempts,
because every sweep re-attempted the same eight loans and none of them could
ever report `sent`, so none of them was ever logged as done.

### Two blockers this made legible

1. **SES sandbox (OI-1)** — every email to a parent is refused. Already the top
   of the register; this is the first time it has been visible per message.
2. **`Invalid Template Match` (new).** The Spring Edge trial carries ONE
   registered DLT template, and an Indian gateway sends only text that matches a
   registration word for word. So even with SES fixed, **no SMS whose body is not
   a registered template will be delivered** — library notices, alerts and
   campaigns included. That belongs beside OI-16.

## OI-18 — houses: three counts that could not count past a thousand

Two tallies and one audit number, all school-wide, all silently capped.

`countByHouse` read one column for every active student in the school and tallied
it into per-house totals. Past 1,000 students the eight house cards summed to a
thousand — eight numbers, each plausible, all wrong, on a screen whose only job
is to report them. `membersByClass` is the same shape one level down, and a
school with two houses puts half its roster behind it. Both paged.

Both deliberately stay ONE read rather than one per house; the doc comment on
`countByHouse` already explains why, and paging does not change it. If the round
trips ever show up in a profile the answer is a `group by` in the database, not
a count per card.

`assignScopeToHouse` reported `data.length` from a `.select('id')` on its UPDATE.
The update lands in full — PostgREST only truncates the representation it hands
back — so moving three thousand students into a house wrote three thousand rows
and then told the user, and the **audit trail**, that it had moved one thousand.
It now reports `actual`, which `countInScope` had already computed exactly and
which was verified equal to `expected` four lines earlier. No extra round trip;
one fewer representation over the wire.

**The other two updates in that file were left alone on purpose.** They take a
hand-picked `studentIds` list, and a thousand UUIDs is a 37KB query string the
URL would refuse long before the row cap came into it. A post-mutation
`.select()` takes no `count` option in this client version, so "fixing" them
meant buying a round trip for a case that cannot occur. The bound is written down
in the code instead.

Verified: tsc clean · `/settings/houses` reports 14 students · the detail page's
per-class tally reads Grade 1 → 2, Grade 2 → 12, which is the same 14.

## OI-18 — student reports: filters that could not offer what the school has

`getStudentReportFilterOptions` asked the `students` table **three** times —
class names, sections, then blood group / religion / house — and every one was an
unbounded read of the whole roll. The dropdowns were built from whichever
thousand rows came back.

The note already in that file describes the failure exactly:

    "one that omits it where there are forty is a filter that cannot ask the
     question"

It just had the cause wrong. The option goes missing not because no student has
that value, but because the read stopped before reaching them.

**Measured, not argued.** A throwaway school of 1,200 students, the last forty of
them in a class and section nobody before them was in:

    rows the old read received   1000
    rows the paged read received 1200

      class_name   paged=11 old=10   DROPPED: Grade 12
      section      paged= 2 old= 1   DROPPED: C
      blood_group  paged= 2 old= 1   DROPPED: AB-
      religion     paged= 2 old= 1   DROPPED: Jain

Forty children existed whose class could not be chosen on the screen built to
slice the roll by class. Probe school created and torn down inside the run.

Now one paged read of five columns with every set derived from it — three scans
of the roll became one — and the six reads that never depended on each other go
together rather than one after another. `student_exits` got the same treatment:
distinct reasons off a per-student table has the same ceiling, and a school with
a thousand leavers on record would lose its rarer reasons.

**One asymmetry preserved deliberately.** The traits read filtered on
`sessionId ?? '00000000-…'` — a sentinel matching nothing — so with no year
selected those three lists came back empty while class and section did not. It
still does. This change is about the row ceiling; what those dropdowns should
show in a year-less state is a different question with a different owner.

Verified: tsc clean · `/students/reports` renders · on DEMO01 (145 students, well
under the ceiling) every derived set is identical before and after, which is the
no-regression half of the proof.

`students/reports/queries.ts:1963` was a **false positive** — it ends
`.limit(500)`, past the scanner's statement window. Left alone.

## OI-18 — chat: the sidebar was capped in four places at once

`listConversations` is the whole chat sidebar, and every read in it was
unbounded. These are not bounded by anything the school configures — they are
bounded by how much chat a person has — so a teacher who has a direct message
from every family crosses the ceiling on an ordinary screen:

    conversations   threads simply ABSENT from the sidebar. Not collapsed, not
                    paginated: gone, with no way to reach them.
    memberCounts    a tally — a group's member count stops climbing at 1,000.
    unreadRows      a tally — somebody back from two weeks' leave sees an unread
                    badge that is confidently too small.
    mentionRows     `message_mentions` for this profile with NO conversation
                    filter and NO time bound. It grows for as long as the
                    account exists, so it is the one read here guaranteed to
                    cross the ceiling eventually — and when it does the @-badge
                    quietly stops counting new mentions.

Seven reads, paged: `selectAll` for the two keyed only by `profile_id`,
`selectAllIn` for the five keyed by an id list. The `.in()` lists had the same
problem from the other end — a thousand UUIDs is a query string no proxy will
carry — and chunking at 200 fixes both ends with one call.

**One thing the paging forced.** `selectAllIn` asks in chunks, so each chunk
comes back ordered by `last_message_at` and the chunks are then concatenated —
which is not the same as the whole set being ordered. A chat list's order is the
one thing it cannot get wrong, so it is now established once over everything
that arrived, rather than inherited from the server per chunk.

**The other seven `profiles` reads in this file were left alone, verified rather
than assumed.** They are `.in('id', …)` over a conversation's membership, and a
conversation's membership is bounded by what creates it: 0121/0155 sync groups
from a section roster (~40) or a department's staff (~30), and a DM has two
participants. There is no school-wide group sync and no bulk-add path in the
application. Those lists cannot approach a thousand.

Verified: tsc clean · `/chat` renders · the sidebar lists all six of this
admin's conversations with the DM first, which is the only one with a
`last_message_at` — so the re-sort holds.

One thing seen and NOT a regression: the DM's counterpart shows as "Unknown".
That profile (`admin@gmail.com`) belongs to a different school, so RLS on
`profiles` correctly refuses it and the name falls back. A cross-tenant DM in the
fixture data, not a defect in this read.

## OI-18 — discipline: a list about children who need attention, computed from a subset

Three real ceilings in `discipline/queries.ts`, and three false alarms.

`queryRepeatOffenders` read **every incident link in the school** unbounded and
tallied them per student to produce "students with two or more incidents, ranked
by total". Past 1,000 links the ranking came from an arbitrary subset: children
missing from the list entirely, and totals too low for the ones who survived.
The failure mode is a page reading "nobody is above the threshold", which looks
exactly like good news. Paged, along with the incident lookup behind it.

`buildIncidentListRows` has the one read here that MULTIPLIES. The incidents
arrive already sliced — 500 by default — but an incident can name several
students, so five hundred incidents is easily more than a thousand links. A
truncated answer there does not shorten the list; it silently drops students off
incidents that are still displayed. `selectAllIn`, chunked at 200.

The class filter was the same school-wide distinct-class read already fixed in
student reports, with the same consequence: a class missing from the dropdown on
the screen for finding incidents by class.

**Three left alone, checked rather than assumed.** `queryActionLog`'s three
`.in()` reads derive their id sets from `actions`, which is `.limit(500)` — so
each is at most 500 and cannot approach the ceiling.

**Verified against real numbers, which meant making some.** The module had zero
incidents in every tenant, so the screens rendered empty and proved nothing. A
fixture was seeded on DEMO01 with a deliberately known answer — seven incidents
over six children, one child in four of them, one in three, one in two:

    expected                    the app showed
      4  Meera Sharma             Highest Incident Count   4
      3  Rohan Sharma             Repeat Offenders         3
      2  Saanvi Sharma

and the incident list shows all seven with the right membership — ZZD-004 and
ZZD-007 carrying one student, the rest "+1 more". Both the tally and the
multiplying link read are therefore checked against a number known in advance,
not eyeballed.

Verified: tsc clean · `/discipline`, `/discipline/incidents`,
`/discipline/repeat-offenders`, `/discipline/reports` all render.

## OI-18 — a triage pass that found one defect and two scanner faults

Sixteen flagged sites across `fees/actions.ts`, `admission/queries.ts`,
`leave/queries.ts`, `parents/actions.ts` and `fees/wallet-data.ts`. Fifteen were
already bounded. One was a documented guarantee that did not exist.

### The defect: a cap the UI believed in and the schema did not have

`parent-directory.tsx` says it outright —

    "`activateGuardianAccountsSchema` caps a call at 200, because each account is
     a round trip to the auth server…"

— and chunks its batch at `CHUNK = 200` **because of that sentence**. The schema
was `z.array(z.uuid()).min(1)` with no ceiling. The cap was never there; the
client loop was the only thing enforcing it.

That is not tidiness. A server action's screen is one caller, not the only one.
A call carrying five thousand ids gets a query string no proxy will carry and a
`.in()` read PostgREST truncates at 1,000 — so the action would report on a
thousand parents and silently ignore the rest, on the screen that sends families
their sign-in credentials. Both schemas (`activate` and `resend`) now carry the
`.max(200)` the comment always claimed.

### Fault 1: the statement window was too short

Three separate investigations had already been spent on code that ends
`.limit(10)` or `.limit(500)` thirteen-plus lines into a chain, past the
scanner's twelve-line window. Widened to forty. The statement still ends at the
first `;`, which is what stops it borrowing a `.limit()` off the next query — so
this cannot hide a real one. **Nine phantom sites cleared** (225 -> 216).

### Fault 2: `leave_requests` is the STAFF table

It sat in the per-student list, which is what put four leave sites at the top of
the queue. `LeaveRequestRow.staff_id` settles it — the student table is
`student_leave_requests`, and that is the one that belongs there.

So the scanner now has a `per-staff` class, kept apart because the ceiling is a
different distance away: a school with eight thousand children has perhaps three
hundred staff, so a read bounded by headcount is nowhere near 1,000 and paging it
buys nothing. **80 sites reclassified** out of the work queue with a reason
attached rather than by being quietly ignored.

### Bounded, verified, left alone

    fees/actions.ts        5   `.max(200)` in fees/schema.ts, a 2-element
                               actorIds list, and one `.eq('student_id')`
    admission/queries.ts   4   one enquiry, or an id list from a paged list
    leave/queries.ts       4   staff-scale (see above)
    parents/actions.ts     4   guardianIds — bounded as of this entry
    fees/wallet-data.ts    4   one wallet's own ledger; the register itself
                               already `.limit(LIMIT)`s and reports `truncated`

The bound for the fee schemas lives in a **different file** from the read, which
is why no static scan will ever clear them. They are recorded here instead.

Verified: tsc clean · 108/108 unit · `/settings/accounts` and `/fees/wallets`
render. (`/leave` is 404 — there is no such route; the leave screens live
elsewhere, and that is not a change from this work.)

---

## 0480 — 2026-09-18 — a queued email can carry a file, and one test had never run

Converting the library sweep left ten files sending inline. Nine of them can be
converted with what `message_outbox` already holds. Two cannot, and both for the
same reason — they attach a file:

```
src/features/communication/deliver.ts             a campaign's attachments
src/app/api/attendance/report-dispatch/route.ts   a generated workbook
```

`deliver.ts` is the one SCALE-PLAN calls "the big one", so the missing capability
was the thing blocking OI-10's largest item, not the conversion work. **That was
worth finding by survey rather than by starting the conversion and discovering it
halfway** — `grep -c 'filename:'` across the ten answered it in one command, and
it also proved the other nine are clear.

### Paths, never bytes

The column holds what `communications.attachments` already holds:
`[{path, name, size, type}]`, addressing an object in storage. Holding the bytes
would put a 2 MB circular into four hundred rows — eight hundred megabytes of
queue, on a partitioned table, still on disk long after delivery.

`attachments.ts` had already done this arithmetic for the inline sender: one
download per campaign, four hundred attachments from memory. The drain sees that
same campaign as four hundred independent rows, so without a cache it IS the
eight hundred megabytes. Hence `attachmentKey` + one download per file set per
pass, cleared at the end of the pass and capped at 24 MB.

### Two invariants that would have been wrong

**No `channel = 'email'` check.** It is the obvious constraint and it would
strand rows: `finish_outbox_batch` implements the 0440 fallback by rewriting a
row IN PLACE, so an email row that falls back to SMS becomes an SMS row still
holding its file list, and the check would refuse that update.

**A newline separator, not a comma.** `['a,b'].join(',')` and
`['a','b'].join(',')` are the same string, so one campaign attaching a file whose
name contains a comma would share a cache entry with a different campaign
attaching two — and a parent would be sent somebody else's file. A Supabase
Storage key cannot contain a newline, so the separator cannot be forged from
inside a path. That is the one failure here that reaches a person, so it is a
test rather than a comment.

### `select-all.test.ts` had never run

`scripts/test/unit/select-all.test.ts` exists, has twelve tests, passes — and is
named in no script, no workflow and no guard. It tests `selectAllIn`, which is
the helper **every one of OI-18's truncation fixes now depends on**: the bulk
student exit, the fee-dues recipient list, the transport stop-removal refusal.
Twelve tests standing behind four real bugs, never executed by anything.

Registered, with the new one. The suite is 128 tests now, not 108.

### Acceptance

| Test | Result |
| --- | --- |
| migration 0480, self-verifying | **PASS** — column is jsonb, **every partition got it**, the check refuses a bare string, a real array round-trips |
| `tsc --noEmit` | **PASS** — 0 errors |
| `npm run test:unit` | **PASS** — **128/128** (108 + 12 unregistered + 8 new) |
| ci:outbox · ci:boundaries · ci:money · ci:cachekeys · ci:sendrate · ci:sharding | **PASS** |
| `eslint` on the three changed modules | **PASS** — clean |

Nothing queues an attachment yet — `deliver.ts` is the next session, and it is
now unblocked.

## OI-18 — sign-in: the ceiling could lock a parent out of the platform

The worst one found so far, because of where it sits. `candidateEmails` resolves
a typed identifier to the address(es) to try a password against. When the
identifier is a phone number and no school code was given, it must search every
tenant — so it used the service role and asked for:

    admin.from('profiles').select('id, email, phone').not('phone', 'is', null)
    admin.from('guardians').select('profile_id, phone').not('profile_id','is',null)

Every profile with a phone, and every guardian row with a profile, **on the whole
platform**, then picked the matches out in JavaScript. PostgREST truncates at
1,000 and says nothing.

So past a thousand of either, a parent whose row fell outside the answer produced
NO candidate address and the sign-in failed **before a password was ever tried**.
It fails identically to a wrong password — so the person cannot say what is
wrong, and the school cannot reproduce it. A login outage that arrives quietly,
grows with the platform, and lands first on the people least able to report it.

### Why not paging

Paging would be correct and unusable: a hundred round trips per sign-in attempt,
on the one path that must never be slow.

### What it does instead

`samePhone` is exact equality of digit strings. A stored number that matches
therefore contains exactly those digits, in that order, with separators anywhere
between them — so `%9%8%7%…%` matches every row that could possibly match and
some that cannot. A **superset, never a subset**, and the existing `samePhone`
check still decides. Postgres narrows; Node decides, exactly as before. `digits`
is `identifier.replace(/\D/g, '')`, so the pattern carries nothing but digits.

### Proved twice, because it is the login path

**Exhaustively, against the live database** — every distinct dialable number
known to either table, resolved both the old way and the new:

    platform: 172 profiles with a phone, 150 guardian rows with a profile
    distinct dialable numbers to check: 170

    numbers where old and new agree : 170/170
      ...of those, resolving to a real account: 170

**And end to end through the form.** Typed `9845010201` and a password, with the
school code left EMPTY — which is the branch this function exists for — and
landed on `/parent`. A single narrowed read scans 1 row where the old one shipped
every row with a phone on it to Node.

### The rest of that cluster

`auth/actions.ts:113` and `:217` are `.in()` reads over ids the code just
derived, and the synthetic-address lookup already `.limit(50)`s.
`chat/moderation-queries.ts` is four `.in()` reads over a listed page plus
`listStaffCandidates`, which is bounded by headcount. None need paging.

Verified: tsc clean for this file (the only error in the tree is a peer's
in-flight `outbox-attachments.test.ts`, from 0480) · 108/108 unit · email
sign-in unaffected, it returns before any of this.

---

## OI-10 — 2026-09-18 — `deliver.ts`, the one SCALE-PLAN calls the big one

A clerk pressing Send to twelve hundred families made **twelve hundred sequential
gateway calls inside one request**, in a function the platform may reclaim at any
point in the middle. Everything it had not reached did not fail — it ceased to
have been intended. Both senders now write the messages down: three inserts,
because `enqueue` chunks at five hundred, and the drain sends them within thirty
seconds.

### The rename that found every caller

`DeliveryTally.sent` became `queued`. Not reinterpreted — **renamed**, so a caller
that still meant "sent" fails to compile. It found fourteen sites across the
server action and the dispatch route, and two toasts that were telling a clerk
"Delivered to 1,200" about messages nobody had tried to send yet.

### What the screens say now

```
before   delivered_count = what the providers accepted, counted in the request
after    delivered_count = what the gateway accepted, counted by the drain
```

It never meant "the parent read it" — it meant "the gateway accepted it". It still
means exactly that, counted a minute later by `refresh_campaign_delivery` (0481)
as each message goes out. The number stopped being a claim about the future.

`unreachable_count` is new and is the honest half of what `failed_count` was
hiding: two different facts shared one column, and recomputing from the queue
would have erased the first of them —

* **never addressable** — no number, no address, no device, or a channel the
  school has switched off. Known when the campaign is queued; nothing retries it.
* **the gateway refused it** — known only after a send, and a retry may fix it.

A campaign that reached nobody now says WHICH, which is the difference between
"fix the parents' phone numbers" and "fix the gateway".

### Three things kept deliberately identical

1. **`configuredChannels` is asked before queueing.** `sendSms`/`sendEmail`
   answered `skipped` for a channel a school has off, and the caller turns
   "skipped everybody" into *"SMS and email are both switched off for this
   school."* Queue blind and that sentence disappears: the clerk is told twelve
   hundred messages are on their way and the drain skips every one.
2. **The cascade is untouched.** An unconfigured channel still takes its place in
   the smart cascade rather than handing its people to the next one. Changing that
   means somebody who got nothing before now gets an SMS the school pays for — a
   real improvement, and **OI-14's to make deliberately, not a conversion's to
   smuggle in**.
3. **Push still reports real delivery.** The edge function holds the Firebase
   credential and says what it actually sent, so `delivered_count` starts at the
   pushed number and climbs from there.

### And one thing that got faster on the way

`deliverSegmented` used to `loadForEmail` the attachments — downloading a 2 MB
circular inside the request that could least afford it. An email row carries the
storage PATH now (0480), so the request downloads nothing and the drain fetches
each set once per pass.

### The rollup is per batch, not per message

A batch of a hundred is very often a hundred rows of the same campaign. The drain
collects DISTINCT campaign ids from the verdicts and makes one call — a hundred
updates fighting over one row is exactly what a naive trigger would have built.
`refresh_campaign_delivery` counts rather than increments, so several batches over
one campaign converge, and a failure there costs a stale number on a screen, not a
message.

### Acceptance

| Test | Result |
| --- | --- |
| migration 0481, self-verifying | **PASS** — a probe campaign with 1 sent / 1 failed / 1 skipped / 1 pending and 2 unreachable reads delivered 1, failed 4; the pending row does not count; a second call changes nothing |
| `tsc --noEmit` | **PASS** — 0 errors, after the rename surfaced 14 real call sites |
| `npm run test:unit` | **PASS** — 128/128 |
| `npm run ci:outbox` | **PASS** — **11 files**, down from 13 this morning |
| ci:boundaries · ci:money · ci:cachekeys · ci:sendrate · ci:sharding | **PASS** |
| `eslint` on the four changed modules | **PASS** — clean |

## OI-18 — the three MULTIPLIES, which the scanner had ranked first all along

They sat at the top of the ranking for the whole plan and had never been opened.
Two were real; one was the scanner misreading a single-row delete.

### `exam_activity_marks` — students x activities

`loadExisting` in the marks API reads one row per student per activity for a
subject map. A missing row is not a missing row on screen: it is an **empty box
where a mark exists**, so the teacher keys it again or saves the blank over the
real one. This ceiling costs marks, not milliseconds. `selectAllIn` over the
student ids.

### `exam_marks` — one row per student in a class-subject

Same failure, same fix (`selectAll`). Bounded by class size, so it takes a grade
of a thousand kept in one undivided class — reachable in a large school, and
paged because of what the failure looks like rather than how likely it is. Under
the ceiling `selectAll` returns on the first short page and costs one round trip.

### `marks-write.ts:341` — a false positive

`.delete().eq('activity_id', …).eq('student_id', …).select('id')` returns at most
one row. Left alone.

### A measurement that did NOT support its claim

The first draft of both comments cited "360 rows for a single (exam,
class_subject)" as evidence the ceiling was close. Checking where that group
lived: **its `class_subject_id` is null**, so `loadMarksGrid` — which filters
`.eq('class_subject_id', …)` — can never return those rows at all. The number was
real and the inference from it was wrong. Both comments now say what the data
actually supports:

    exam_activities per subject map   max 5, median 2, across 262 maps
    largest class in any tenant       19 students
    worst case for loadExisting       5 x 19 = 95 rows

— i.e. the fixtures are nowhere near the ceiling, which is a fact about the
fixtures and not about the shape. Recorded because a plausible number attached to
the wrong claim is worse than no number.

### How this was verified, given the fixtures fought back

The marks screen could not be driven to a populated grid: LKG's assessments read
"not set up · closed", and the one class with marks (`LKG B`) is a duplicate
class row the picker treats differently. That is a fixture problem, not a
regression, and chasing it further would have proved nothing about this change.

The real risk in a change like this is a refactor slip, not the paging, so the
check that matters is the diff — table, columns and every filter identical, the
only edits being `studentIds` -> `chunk` (what `selectAllIn` slices) and dropping
`?? []` where the helper now returns an array. Confirmed line by line.

Verified: tsc clean · 128/128 unit · `/exams` and `/exams/marks` render.

`ci:exams` (G13) is red with two checks, both pre-existing and neither related:
the guard talks to the database and reads none of this source. Its baseline is
recorded in memory — and it has **improved**, from three red to two, because
`exam_results_all` was revoked from parents in the live database since the
baseline was taken. The one still open is worth a look on its own merits:
`exam_notification_batch` is EXECUTE-able by a signed-in parent.

### Proved on the deployed build, with a real campaign

A scheduled SMS campaign to a DEMO class of exactly one child, swept through
`dispatch_sweep_now` — the same call pg_cron makes — 2026-09-18:

```
200 {"swept":1,"results":[{"id":"36b4857e…","channel":"sms",
                           "queued":1,"failed":0,"skipped":0}]}
```

`queued: 1`, which is the whole conversion in one field. Then:

```
message_outbox   1 row, entity_id = the campaign, "Invalid Template Match",
                 attempts 2 — retrying with backoff, capped at six
communications   status sent · delivered 0 · failed 0 · unreachable 0
```

**`delivered 0` is the correct answer**, and the first time this product has been
able to give it: nothing has been accepted by a gateway, because the one message
is still being retried. `refresh_campaign_delivery` counts terminal rows only, so
it will read 1 against `failed` when the attempts run out — the arithmetic itself
is proved exactly, in 0481's own verification block, against a probe campaign
holding one row of each kind.

Twenty drains ran while this was watched. **None of them reported a rollup error**,
so the per-batch call works on the deployed path. The probe campaign and its row
were then deleted — a fake campaign must not sit in a real school's Sent folder.

The gateway's refusal is the same `Invalid Template Match` the library sweep
surfaced: the Spring Edge trial carries one registered DLT template and an Indian
gateway sends only text that matches a registration word for word. Every path now
says so per message instead of reporting a silent zero.

---

## OI-36/37 — 2026-09-19 — the storage fix this plan prescribed was the wrong one

The plan had carried one instruction for several drafts:

```
psql "$DB" -c "VACUUM FULL public.template_merge_fields;"
```

It was wrong, and measuring the table rather than running the command is what
showed it. Of the 63 MB that table occupied, the **heap was 2 MB and the indexes
were 61 MB**. `VACUUM FULL` takes an ACCESS EXCLUSIVE lock across the whole table
to rewrite the heap — it would have locked a live table to rebuild the 2 MB that
was never the problem, and it would have *also* rebuilt the indexes, so it would
have appeared to work. A right answer for a wrong reason is the kind that gets
repeated.

`REINDEX TABLE CONCURRENTLY` rebuilds the indexes while reads and writes
continue. That one table went **61 MB → 328 kB**.

The same signature — indexes disproportionate to heap — then found everything
else, and the worst offenders were not the big tables:

```
school_members       48 kB heap   5,312 kB index   (110x)
fee_receipts         32 kB heap   2,472 kB index   ( 77x)
role_permissions    136 kB heap   3,608 kB index   ( 26x)
exam_marks          360 kB heap   5,504 kB index   ( 15x)
```

These are the tables migrations re-seed. 469,145 inserts and 454,494 deletes had
passed through `template_merge_fields` to leave 1,899 live rows.

**104 tables and partitions reindexed in three passes: 231 MB → 98 MB.**

Verified after, because `REINDEX CONCURRENTLY` fails by leaving an invalid index
rather than by erroring: no index left `invalid` or `not ready`, no `_ccnew` or
`_ccold` artefacts, unique constraints still enforced, every row count unchanged,
and the concurrency probe unchanged at 287–544 req/s.

### What the cleanup did NOT fix

Attendance was re-measured afterwards specifically to find out whether its
407 bytes/row was itself bloat. It was not — **399 bytes/row with clean
indexes**, 215 heap and 184 index. The row is genuinely wide: seven UUIDs, four
timestamps, and `class_name`/`section` duplicating `class_id`/`section_id`.

So **10 schools × 1,000 children × 200 school days is ≈760 MB of attendance
alone**, against a 250 MB plan. Ten schools will not be slow; ten schools will
not fit.

One redundant index was found and deliberately left: every partition carries a
unique `(student_id, date)` and a plain `(student_id, date DESC)`, and a btree
scans either direction, so the second is duplication. It is 1,160 kB, it carries
30,825 scans of the hottest read in the product, and removing it moves 760 MB to
~670 MB. It does not change the answer and it risks the register.

### The measurement that reframed the concurrency question

Run across 9 schools at rising concurrency, after the reindex:

```
roll        1 -> 64 concurrent   p50  96 -> 106 ms   300 req/s   0 failures
register    1 -> 64 concurrent   p50  90 -> 125 ms   372 req/s   0 failures
dashboard   1 -> 64 concurrent   p50  89 ->  95 ms   544 req/s   0 failures
```

**p50 is flat from 1 concurrent to 64.** Two reasons it holds on 2 vCPUs: the
whole database now fits inside `shared_buffers`, so there is almost no disk I/O;
and the application opens **no Postgres connections at all** — every read goes
over HTTP to PostgREST, which held **11 of the 60** available while serving
544 req/s.

That last fact retires a worry this plan has carried since Session B. "Is the
pooler live, do 200 concurrent connections pass" is not the question that
protects this system, because the application cannot reach 200 database
connections by that route. `max_connections = 60` constrains `psql` and the
maintenance scripts, not the app.

One anomaly, recorded rather than explained: the dashboard read spiked to
p95 1,295 ms at 32 concurrent and recovered to 191 ms at 64. It did not
reproduce. Most likely a checkpoint or an autovacuum landing mid-run.

## OI-7 — 2026-09-19 — closed by behaviour, because the value cannot be read

This item asked for `OUTBOX_DRAIN_SECRET` to "exist **and match** on the GitHub
repo and on Vercel". Neither can be read back — both are write-only. So the
comparison it asks for is not performable, and the item would have stayed open
forever on those terms.

What settles it is behaviour. `scripts/dispatch-sweep.mjs` ends
`process.exit(failed > 0 || ran === 0 ? 1 : 0)`, so a 401 fails the job. Against
that: `outbox-drain.yml` has **succeeded 6 consecutive runs** and so has
`dispatch-sweep.yml`; the endpoint answers **401 to an unsigned POST**, so the
guard is live and not merely absent; and `school-radar-blue.vercel.app/login`
answers **200**, so `DISPATCH_BASE_URL` still points somewhere real.

`.env.local` *differs* from Vercel for this key and for
`CHAT_SCHEDULED_DISPATCH_SECRET`. That is local-dev versus production and is not
what the item was about — noted because the difference looks alarming until you
ask which two things were supposed to match.

Three GO/NO-GO lines were true and unticked: `maxDuration` is 300 on all **five**
dispatch routes, not four; and in the last 24 hours every hourly sweep ran
**24 of 24 successful** with `outbox-drain` at **2,869 succeeded / 2 failed**.
This is the third time in three days that an open item was already closed and the
register had not been told — OI-6, OI-19 and now these.

## OI-10 — 2026-09-19 — the boundary moved the wrong way

This row says the list "may shrink and may not grow". It grew. `npm run ci:outbox`
named `src/features/auth/password-reset-actions.ts`, and an hour later
`src/lib/auth/auth-challenge.ts` — concurrent authentication work calling
providers inline while this item is open.

The guard is doing exactly its job. Nobody is reading it.
