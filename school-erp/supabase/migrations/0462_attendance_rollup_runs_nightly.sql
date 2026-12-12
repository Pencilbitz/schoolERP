-- =============================================================================
-- 0462 — the rollup refreshes itself
--
-- `pg_cron`, not Session F's worker: that worker is written and not deployed, so
-- a rollup that waited for it would stay empty and every dashboard would fall
-- back to counting the register for ever — slow, correct, and silently never
-- improving. This database already runs four cron jobs; this is the fifth.
--
-- 19:10 UTC is 00:40 IST — after the school day everywhere in the country, and
-- clear of the four jobs already on the clock (18:35, 20:40, hourly, and every
-- three minutes). The window is 45 days rather than one: a register can be
-- corrected weeks later, and re-counting a month and a half nightly is cheap
-- against the alternative of a trend that never notices.
-- =============================================================================

begin;

select cron.unschedule(jobid)
from cron.job
where command like '%refresh_attendance_rollups%';

select cron.schedule(
  'attendance-day-rollup',
  '10 19 * * *',
  $$select public.refresh_attendance_rollups(45)$$
);

commit;
