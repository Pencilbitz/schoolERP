-- 0434 — one schedule for five hundred schools, and a net under the workers.
--
-- ── Why one cron job and not five hundred ──────────────────────────────────
-- pg_cron's job list is configuration, and configuration that has to be
-- written when a school signs up is configuration that will be missing for the
-- school that signed up on a Friday. One job that reads `schools` cannot drift
-- from the truth: a school created an hour ago is swept this hour, a school
-- deactivated an hour ago is not, and nobody had to remember either.
--
-- It is also the difference between one row in `cron.job` and five hundred
-- entries firing inside the same minute, each opening its own connection
-- against a `max_connections` of 60.
--
-- ── Why on the hour, in UTC, for an IST product ────────────────────────────
-- `cron.schedule` is UTC and IST is offset by half an hour, so "0 * * * *"
-- fires at 30 minutes past every IST hour. That is deliberate and it is not a
-- bug to be fixed by adding 30 to the minute field: `enqueue_school_runs`
-- rounds to the top of the IST hour itself, so the run is stamped 09:00 IST
-- whether it was queued at 09:00 or 09:30, and the finders read that stamp.
-- Queueing mid-hour rather than on the boundary also keeps this off the same
-- instant as every other hourly thing in the estate.
--
-- ── Why the reaper runs five times as often as the work ────────────────────
-- Because its cost is an index scan of rows that are almost always absent, and
-- its value is that a school whose worker was killed waits three minutes
-- rather than an hour. The asymmetry is the whole argument.

select cron.schedule(
  'school-runs-alerts',
  '0 * * * *',
  $$select public.enqueue_school_runs('alerts')$$
);

select cron.schedule(
  'school-runs-reap',
  '*/3 * * * *',
  $$select public.reap_stale_school_runs()$$
);

-- Once now, so the table is not empty until the top of the next hour — the
-- first thing anybody will do after applying this is look at it.
select public.enqueue_school_runs('alerts');
