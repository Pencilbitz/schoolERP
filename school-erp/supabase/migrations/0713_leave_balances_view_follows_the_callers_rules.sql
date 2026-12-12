-- `vw_staff_leave_balances` was an ordinary view owned by `postgres`, so it ran
-- as its owner, the row rules on `staff_leave_balances` and `leave_types` never
-- applied, and it had no school filter of its own. It was also granted in full
-- to `anon`. Anybody holding the public anon key could read every school's
-- staff leave ledger (Supabase lint 0010, security_definer_view).
--
-- It now runs as the caller. Its readers are the leave ledger (leave
-- managers), the staff analytics page and the phone's staff profile, and those
-- already read `leave_requests` beside it under the same leave_management rule.
-- A person's own balances come from the definer `my_leave_kinds`, which the
-- apply form, the phone and (from this change) the dashboard card use.

alter view public.vw_staff_leave_balances set (security_invoker = on);

revoke all on public.vw_staff_leave_balances from anon;
revoke insert, update, delete, truncate, references, trigger
  on public.vw_staff_leave_balances from authenticated;
grant select on public.vw_staff_leave_balances to authenticated, service_role;
