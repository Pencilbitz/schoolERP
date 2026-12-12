-- =============================================================================
-- 0471 — the last two live scans on the fee dashboard, covered
--
-- `fees_dashboard`'s `challans` and `refunds` clauses are the two reads 0469 did
-- not move to the rollup, and they should not be: each is one grouped query per
-- page, over a table already scoped by school and session. They do not need a
-- summary table.
--
-- What they did need is an index that can answer them WITHOUT going to the heap.
-- Both tables already lead with `(school_id, status, …)`:
--
--     idx_challans_status   (school_id, status, created_at desc)
--     idx_refunds_pending   (school_id, status, created_at desc)
--
-- so the grouping is cheap. But both clauses also `sum(amount)`, and `amount` is
-- in neither index — so at volume the planner walks the index and then fetches
-- every matching heap row for one column. A school with fifty thousand challans
-- pays fifty thousand heap fetches to draw four numbers.
--
-- `include (amount)` makes both index-only. The session column joins the key
-- because every clause filters on it, and putting it before `status` would make
-- the index useless to the session-less case the same function supports.
--
-- ── Not measured, and cannot be here ────────────────────────────────────────
-- This estate holds 6 challans. At six rows Postgres correctly ignores every
-- index and sequential-scans the table, so there is no before-and-after to
-- quote — the plan changes when the row count does. Stated rather than dressed
-- up, like everything else waiting on OI-4.
-- =============================================================================

begin;

set local lock_timeout = '5s';

create index if not exists idx_challans_status_totals
  on public.fee_challans (school_id, academic_session_id, status) include (amount);

create index if not exists idx_refunds_status_totals
  on public.fee_refunds (school_id, academic_session_id, status) include (amount);

commit;
