-- =============================================================================
-- 0178 — Fix an ambiguous-overload bug introduced by 0176.
--
-- `create or replace function attendance_month_facts(p_from date, p_to date,
-- p_school_id uuid default null)` does not replace the pre-existing
-- `attendance_month_facts(p_from date, p_to date)` from 0086 — Postgres keys a
-- function's identity on its parameter TYPE LIST, and a third defaulted
-- parameter makes a different type list, so 0176 left two functions of the
-- same name in the database instead of one.
--
-- PostgREST does not do SQL's own default-argument overload resolution — when
-- called with exactly `{p_from, p_to}` (which is what every interactive call
-- in this app makes) it cannot decide between the two candidates and refuses
-- with PGRST203. That broke the live attendance report page the moment 0176
-- was applied. This drops the now-redundant two-argument overload so only the
-- three-argument one (which behaves identically for a caller that omits
-- `p_school_id`) remains.
-- =============================================================================

drop function if exists public.attendance_month_facts(date, date);
