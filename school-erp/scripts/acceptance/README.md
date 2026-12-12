# Two-tenant acceptance run

Builds two schools at once, runs each through a complete academic year, turns
the year over, and measures what happens when sixteen members of staff use both
schools at the same moment. Written 2026-09-18.

```bash
R="--experimental-strip-types --no-warnings --import ./scripts/acceptance/register.mjs"

node $R scripts/acceptance/01-provision.mjs     # two tenants, concurrently
node $R scripts/acceptance/02-lifecycle.mjs     # a year of work, by the right people
node $R scripts/acceptance/02b-modules.mjs      # admission, guardians, messaging, exit
node $R scripts/acceptance/02c-coverage.mjs     # report cards, library, transport, discipline, health, front office
node $R scripts/acceptance/02d-coverage.mjs     # gate passes, payroll, inventory, chat, procurement
node $R scripts/acceptance/02e-deep.mjs         # the money paths: fines, loans, purchase requests, stop pricing
node $R scripts/acceptance/02f-billing.mjs      # bills the year, then a waiver and an adhoc charge
node $R scripts/acceptance/02g-chains.mjs       # chains where a link can report success and move nothing
node $R scripts/acceptance/02h-documents.mjs    # receipt, ID card and letter, each checked against its record
node $R scripts/acceptance/03-rollover.mjs      # 2026-2027 -> 2027-2028 + the AY matrix
node $R scripts/acceptance/05-scale.mjs         # a thousand children in one school

npx next build && npx next start -p 3210 &      # page timings need a real build
node $R scripts/acceptance/04-concurrency.mjs http://localhost:3210

node $R scripts/acceptance/report.mjs           # -> docs/*.docx
node $R scripts/acceptance/06-teardown.mjs      # remove both tenants
```

Stages hand work to each other through `.run-state.json`; findings accumulate
in `.findings.json` keyed by stage, so re-running one stage replaces its own
findings and leaves the rest. Both files, and the three measurement files, are
git-ignored.

## Never start a stage straight after a migration

Applying DDL makes PostgREST reload its schema cache, and on two burstable vCPUs
that saturates the instance. A run started in that window does not go red — it
goes **confidently wrong**: on 2026-09-18 a pass immediately after migration
0487 produced nine "major" findings across the admission funnel and the
composer, every one of them a statement timeout or a schema-cache error dressed
up as a product defect. Re-run on a settled instance, all nine were gone.

Every writing stage now calls `awaitSettledDatabase()` first and prints what it
is waiting for. If you see `waiting for the database`, that is the guard doing
its job — let it finish rather than reading the findings it would have produced.

## Why the actions run in-process

`register.mjs` gives plain Node a real request scope: `cookies()` resolves to a
genuine Supabase session jar, held in `AsyncLocalStorage` so sixteen staff can
be in flight at once without sharing one. The stages then import and call the
application's own server actions, so Zod validation, `requirePage()` grants, RLS
under the caller's own JWT and the RPCs all run exactly as they do behind a
browser. A test that re-implemented those rules would prove nothing about them.

`next/cache` is recorded rather than performed, `redirect()` throws a tagged
error that `attempt()` unwraps into `{ ok: false, denied }`, and `after()` runs
inline — see the comments in `next-request-hook.mjs` for why each is the
narrowest honest stub.

`01-provision.mjs` has to remove the previous run's tenants before it can build
new ones, and it cannot always do so — see below. Export `ACCEPTANCE_PG_URL`
with a Postgres connection string and it will fall back to psql for the one case
that needs it; without that variable it prints the statement and stops.

## Tearing down is not one call

`purge_school()` does not simply work. Of this schema's 42 delete guards, 5
honour its `app.purge_tenant` flag and 37 do not; a non-null `profiles.role_id`
fails it outright; and PostgREST's 8-second `statement_timeout` cuts it off on a
tenant with a year of data. A fourth refuses even the postgres superuser: `guard_enquiry_delete` blocks a
tenant that has confirmed an admission, and the enquiry row is immutable so it
cannot be detached first.

`05-teardown.mjs` clears what can be cleared and says so plainly when the rest
bites, rather than reporting a success that did not happen.

**If you reach for `session_replication_role = replica`, be surgical.** It
disables foreign-key actions along with the guards, so wrapping the whole purge
in it removes the `schools` row and fires none of its cascades — 8,556 orphaned
rows, in this run, invisible to every query and blocking `auth.admin.deleteUser`
with an opaque 500. Suppress triggers only long enough to delete the blocking
`admission_enquiries` rows, set the role back to `origin`, and then call
`purge_school()`. `unlock.mjs` does it in that order; `repair-orphans.mjs` fixes
the mess if it has already happened.


## Two ways a stage lies, both of which have happened here

**A persisted field that is only written on failure.** Stages hand work to each
other through `.run-state.json`, which outlives the run. Four fields were
assigned only in the failing branch and never cleared on success, so each read
the previous run's value back and re-reported a defect that had already been
fixed — one of them under a log line saying the document had rendered. Any field
a later gate reads must be assigned on **both** paths. `02b-modules.mjs` carries
the note.

**A check that cannot fail.** The receipt amount was first verified by stripping
the page to digits and looking for the amount with trailing zeros removed, which
turns `5000.00` into `5` — and every receipt ever printed contains a 5. It
passed, and would have passed a receipt printing the wrong money. When a check
is cheap, try it against a value you know is wrong before trusting the pass.
