-- =============================================================================
-- 0472 — four internal helpers stop being a public API
--
-- G32's list of definer functions taking an unchecked school id has 20 "reader"
-- entries left. Working down it by name is the wrong move — some are called per
-- row while a report card renders, and converting those from `language sql` to
-- plpgsql to fit an `assert_tenant` in would cost more than the leak is worth.
--
-- So the list was read by CALL SITE instead, and seven of the twenty turned out
-- to have **no caller in the application at all**. They are helpers that other
-- SQL functions call:
--
--     admission_form_for            <- assign_enquiry_numbers      (definer)
--     payroll_days                  <- generate_payroll_cycle      (definer)
--     payroll_round                 <- generate_payroll_cycle      (definer)
--     series_single_head            <- assign_challan_no           (definer)
--     ensure_parent_role_unchecked  <- ensure_parent_role          (definer) — already revoked
--     message_approval_allows_self  <- guard_communication_send    (INVOKER TRIGGER)
--     message_approval_route        <- guard_communication_send    (INVOKER TRIGGER)
--
-- For an internal helper the fix is not a guard at all — it is to stop granting
-- it over PostgREST. Nothing loses anything: every caller above is `SECURITY
-- DEFINER`, so its body runs as the owner and the inner EXECUTE check is
-- satisfied no matter what the signed-in user may call.
--
-- ── The two that are NOT revoked, and why ───────────────────────────────────
-- `guard_communication_send` is a trigger AND it is `SECURITY INVOKER`, so it
-- runs as whoever is writing the row. Revoking its two helpers from
-- `authenticated` would make the trigger fail for every signed-in user sending a
-- campaign — a much worse bug than the leak. Fixing those two properly means
-- either making the trigger a definer or guarding the helpers, and both change
-- how message approval behaves. Left alone, deliberately, and still on G32's
-- list where they can be seen.
--
-- ── What the leak was ───────────────────────────────────────────────────────
-- Modest, and worth being accurate about: these read another school's enquiry
-- form layout, its payroll rounding rule and working days, and whether its
-- number series uses a single head. Configuration, not children and not money.
-- The reason to close it anyway is that it costs nothing to close.
-- =============================================================================

begin;

revoke all on function public.admission_form_for(uuid, text, text) from anon, authenticated, public;
revoke all on function public.payroll_days(date, date, uuid)       from anon, authenticated, public;
revoke all on function public.payroll_round(numeric, uuid)         from anon, authenticated, public;
revoke all on function public.series_single_head(uuid, jsonb)      from anon, authenticated, public;

commit;
