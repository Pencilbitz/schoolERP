-- 0426 — next month's partitions get made without anyone remembering to.
--
-- A missing partition does not make an insert slow. It makes it fail: every
-- punch, every message, every recorded error refused, on the first of a month,
-- at whatever hour the first school opens. So the job runs daily rather than
-- monthly, and keeps two months of room ahead of today. A day of outage on the
-- job costs nothing; sixty consecutive days would be needed before the edge is
-- reached, and part.ensure_upcoming_partitions() raises a warning every time a
-- table fails rather than moving quietly on.
--
-- 20:40 UTC is 02:10 IST — after the day's writes, before the morning's. The
-- existing student-deactivation job at 18:35 UTC runs at 00:05 IST, so the two
-- do not overlap.

select cron.schedule(
  'partition-maintenance',
  '40 20 * * *',
  $$select part.ensure_upcoming_partitions()$$
);

-- Once now, so the plan's stated "two months ahead" is true from today and not
-- only from tomorrow night. 0421–0425 each created six months, so this normally
-- reports nothing to add; it is here so the invariant is established by the
-- migration rather than assumed.
select part.ensure_upcoming_partitions();
