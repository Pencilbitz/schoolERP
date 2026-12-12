# One-school load test

Answers one question before launch: **can one large school (about 8,000 students)
use SchoolRadar with about 500 people on it at the same time, for 30 minutes,
on the database size we pay for today? If not, what breaks first?**

The people it plays, out of 500 by default:

| Who | Share | What they do |
|---|---|---|
| Parents on the website | 40% | `/parent`, attendance, notices, fees, results, calendar |
| Parents on the mobile app | 30% | The app's own reads, straight to the database API (children, notices, attendance, fees, results, messages) |
| Teachers on the website | 16% | Dashboard, attendance, students, exams |
| Teachers taking the register | 10% | Read a section's roll, mark it for a minute or two, save it in one go |
| Office staff | 4% | Fee counter, dues, students (only if you set up office logins, step 5) |

Each person waits 10–30 seconds between screens, like a real user. Open web tabs
also send the 5-minute "last seen" ping. Add `REALTIME=1` to hold one live
connection per open web tab as well; the dashboard keeps one open for the
online dots.

## Never against production

`.env.local` points at **the live app's database**. A load test against it would
slow down or stop every school using the app. Both scripts refuse production
before they send anything:

- `prepare-sessions.mjs` refuses the production project's ref, and also any URL that matches `.env.local`.
- `one-school.k6.js` refuses `schoolradar.in`, any school's subdomain of it, and a session file made against production.

Everything below uses a **separate staging Supabase project** and a **separate web deploy**.

## 1. Set up the staging copy (once)

1. **Create a Supabase project** in the same region as production (Mumbai) and
   **on the same compute size**. If staging is bigger or smaller, the result
   tells you nothing about production.
2. **Apply every migration** in `supabase/migrations/`, in order, using the
   staging project's connection string (Project Settings → Database):
   ```sh
   for f in supabase/migrations/*.sql; do
     psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -q -f "$f" || { echo "stopped at $f"; break; }
   done
   ```
3. **Seed the test school** (LOAD25: 8,000 students, 150 staff, 16,000
   guardians, and every day of attendance since 1 April). It takes a few minutes:
   ```sh
   psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f scripts/load/seed-volume-school.sql
   ```
   The seed was written in September. If it fails on a newer table, fix the seed, not the schema.
4. **Raise the staging sign-in limit.** Go to Authentication → Rate Limits and
   set sign-ins to at least 1,000 per 5 minutes. Step 2 below signs in about
   540 accounts. Without the higher limit it still finishes, just slowly,
   because it waits and retries. Optional: set the JWT expiry (Authentication →
   Sessions) to 7200 so the sign-ins last longer than the default hour.
5. **Optional: office staff.** Seeded staff are all teachers, and teachers
   can't open the fee counter. To include the office, promote five staff in
   the staging SQL editor:
   ```sql
   update public.profiles
      set role = 'admin',
          role_id = (select r.id from public.roles r
                       join public.schools s on s.id = r.school_id
                      where s.code = 'LOAD25' and r.code = 'school_admin')
    where email in ('e1@load25.test','e2@load25.test','e3@load25.test','e4@load25.test','e5@load25.test');
   ```
   Then add `--office 5` in step 2. Teachers then start at `e6`.
6. **Deploy the web app against staging.** Make a branch (for example
   `load-test`) and add Vercel environment variables scoped to **Preview, that
   branch only**:
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`: all from **staging**.
   - Leave the SMS, email and push keys **unset**, so nothing reaches a real phone or inbox.

   Then create a bypass secret under Settings → Deployment Protection →
   Protection Bypass for Automation. Pass it as `VERCEL_BYPASS`. Without it,
   every request gets Vercel's login page.

## 2. Run it

Run the session step right before k6. The sign-ins last one hour by default,
and k6 refuses to start a run that would outlast them.

```sh
export STAGING_SUPABASE_URL=https://<staging-ref>.supabase.co
export STAGING_SUPABASE_ANON_KEY=<staging anon key>

node scripts/load/one-school/prepare-sessions.mjs          # add --office 5 if you did step 5

# A smoke first: 20 people for 3 minutes. Check that it passes cleanly.
k6 run -e BASE_URL=https://<preview>.vercel.app -e VERCEL_BYPASS=<secret> \
       -e PEAK=20 -e RAMP=1m -e HOLD=3m scripts/load/one-school/one-school.k6.js

# The rehearsal: ramp to 500 over 5 minutes, hold 30 (about 37 minutes in all).
k6 run -e BASE_URL=https://<preview>.vercel.app -e VERCEL_BYPASS=<secret> \
       scripts/load/one-school/one-school.k6.js
```

Before anyone is let in, k6 checks four things and stops (having tested
nothing) if any fails:

- The sign-ins last longer than the run.
- Every page in the mix loads for its type of user.
- A parent's app sees a child.
- A teacher's register save is accepted.

The check saves one real register (all present) for one section, on the date
being tested. Every register save in the test uses the same date, today in
India by default. On a Sunday or holiday, set `ATTENDANCE_DATE=` to a school
day in the active year.

Useful settings (`-e NAME=value`):

- `PEAK`: number of people. Try 250, then 500, then 1000 to find the edge.
- `HOLD`: how long to stay at the peak.
- `MIX`: the shares in the table above.
- `REALTIME=1`: add the live connections. Run this last. Supabase plans cap
  concurrent Realtime connections, and 500 open tabs may be over the cap.
- `TEACHER_PAGES`, `PARENT_PAGES`, `OFFICE_PAGES`: which pages are opened, written as `/path:weight,...`.

Where to run it: a laptop can produce this load, because 500 people with
pauses is only about 25 pages a second. A machine in Mumbai, though, gives
timings like a school's. It also avoids one home connection and one IP address
being the bottleneck, or Vercel's firewall throttling the test. `k6 cloud run`
works too, but it uploads `.sessions.json` along with the script. That's
acceptable, because those are staging sign-ins and they expire in an hour.

## 3. Watch while it runs

- **Supabase staging → Reports → Database:** CPU, connections, and API
  requests. Today's compute allows 60 connections. The earlier measurement put
  its ceiling at roughly 300–540 database calls a second. One teacher's
  dashboard costs about 50 calls and a parent home about 20.
- **Vercel → Observability:** function time and errors on the preview.
- k6 **stops by itself** once 5% of answers are 502/503/504/52x, meaning the
  platform or the database is giving up. This is the same signal as the 522s
  in the 2 December outage, and stopping leaves the database room to recover.

## 4. Reading the result

The run passes when all of these hold at the peak:

| Mark | Pass |
|---|---|
| Web page, 95th percentile | under 2.5 s |
| App database call, 95th percentile | under 0.8 s |
| Register save (a whole section), 95th percentile | under 1.5 s |
| Failed requests | under 1% (web and app separately) |
| Signed out mid-run (`signed_out`) | none |
| Unexpected redirects (`stray_redirect`) | none |
| Live connections joined (with `REALTIME=1`) | over 99% |

A failure usually looks like one of these:

- Page times climb steadily while database CPU sits near 100%: the database is too small. Upgrade the staging compute, run again, and compare.
- Errors start suddenly while CPU is fine: connections ran out (the 60-connection limit) or Vercel throttled the test.
- `signed_out` above zero: sessions are being lost under load. Investigate this before launch.

## 5. Clean up

- `psql "$STAGING_DB_URL" -f scripts/load/teardown-volume-school.sql`, or delete the staging project. It bills by the hour.
- Delete `scripts/load/one-school/.sessions.json`. It's git-ignored, but it holds live staging sign-ins for an hour.
- Remove the branch-scoped Preview environment variables from Vercel.

## What this does not test

- **Saving forms on the website:** fee collection, the web register, edits.
  These are Next.js server actions, and their ids change with every build, so
  a script can't call them. The app's register save stands in for attendance.
  Fee collection under load is not covered.
- **Images, JS and CSS:** these come from Vercel's CDN, not the database.
  Every page view in the test is a full page load. A real tab moves between
  pages more cheaply, so the web numbers lean pessimistic.
- **Link prefetching:** each link on screen costs one extra session check.
- **SMS, push, email and payments:** turned off on staging on purpose.
- **Many schools at once:** every school shares the one database. Ten schools
  this size use it at once is roughly ten times this load. Treat this run's
  database usage as one school's share.
