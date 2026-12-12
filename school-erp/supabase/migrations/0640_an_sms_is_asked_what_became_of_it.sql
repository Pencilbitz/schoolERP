-- =============================================================================
-- 0640 — AN SMS IS ASKED WHAT BECAME OF IT.
--
-- Spring Edge was supposed to call back with a delivery report (0633 added
-- `delivered_at` for it), and it never has: the OTP of 2026-12-03 failed a
-- second after sending and its row said `sent` until somebody corrected it by
-- hand. The app now asks instead, from the dispatch sweep that runs every
-- minute (`src/lib/messaging/springedge-poll.ts`).
--
-- The sweep reads Spring Edge rows still marked `sent` with no `delivered_at`,
-- newest first, from the last 30 minutes, 6 hours or 48 hours depending on
-- the minute. On `idx_message_log_time` (0633) that is a walk over every
-- message in the window, every minute. This index holds only the rows the
-- sweep can still act on. A row leaves it the moment it is settled either way,
-- so it stays small however large the log grows.
--
-- The predicate must match the sweep's filters exactly, or the planner will not
-- use it. They are written side by side in `springedge-poll.ts`.
--
-- Only an index: no data changes, and nothing else reads it.
-- =============================================================================

begin;

create index if not exists idx_message_log_springedge_unsettled
  on public.message_log (created_at desc)
  where provider = 'springedge'
    and status = 'sent'
    and delivered_at is null
    and provider_ref is not null;

commit;
