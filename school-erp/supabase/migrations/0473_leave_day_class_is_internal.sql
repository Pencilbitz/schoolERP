-- =============================================================================
-- 0473 — one more internal helper leaves the public API
--
-- `leave_day_class(p_school uuid, p_date date)` is on G32's reader list and, like
-- the four in 0472, has **no caller in the application**. The only mention of it
-- in `src` is a comment explaining what the column it returns means.
--
-- Its five callers are all SQL, all `SECURITY DEFINER`, and none is a trigger:
--
--     count_leave_days · finalize_leave_request · is_working_day
--     payroll_days     · submit_leave_request
--
-- so taking EXECUTE away from `anon` and `authenticated` costs those paths
-- nothing — a definer's body runs as the owner.
--
-- What it leaked: whether a given date is a working day, a holiday or a weekend
-- at another school. Small, and free to close.
--
-- ── Why the other twelve readers are NOT in this migration ─────────────────
-- Because every one of them IS called by the application, and all twelve are
-- `language sql`. Guarding one means converting it to plpgsql, which stops the
-- planner inlining it — and several are called per row or per document:
-- `grade_for` while a report card renders, `fee_document_template_for` once per
-- slip in a stack of two hundred, `receipt_template_for` per receipt. Buying a
-- grade scale's privacy with a per-row function call is a trade somebody should
-- make deliberately, on the evidence, not as the tail of a sweep.
--
-- The three leave readers with app callers (`effective_leave_policy`,
-- `leave_year_for`, `leave_year_bounds`) are the safest of the twelve — none is
-- called in a loop — but `leave_year_for` has six SQL callers of its own, and
-- converting it would change how each of those plans. Left for a session that
-- can measure the result.
-- =============================================================================

begin;

revoke all on function public.leave_day_class(uuid, date) from anon, authenticated, public;

commit;
