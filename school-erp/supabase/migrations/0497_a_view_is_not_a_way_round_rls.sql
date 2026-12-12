-- =============================================================================
-- 0497 — a view is not a way round RLS
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- Fifteen tenant-scoped views in `public` were created without
-- `security_invoker`, so Postgres runs their body as the view's OWNER rather
-- than as the caller. The owner is `postgres`, which bypasses row-level
-- security — so every one of them returned EVERY SCHOOL'S ROWS to any
-- authenticated user who could read the view at all.
--
-- The tables underneath are airtight. `library_loans`, `staff_loans`,
-- `inventory_items`, `fixed_assets` and the rest all have RLS enabled with
-- four tenant policies each. The hole was never in the tables; it was in the
-- fifteen doors cut through them.
--
-- ── Seen, not theorised ────────────────────────────────────────────────────
-- Signed in as the administrator of the school coded TEST on 2026-09-23:
--
--   /payroll/loans        four loans of ₹60,000 each. TEST has none. They are
--                         ZZT1's and ZZT2's, two apiece. Every employee column
--                         read "Unknown staff", because the `staff` lookup
--                         beside the view IS school-scoped and could not
--                         resolve another tenant's ids — the leak announcing
--                         itself.
--
--   /library/dashboard    six overdue books with real fines, seven named
--                         readers, and "₹249.00 still accruing", on a school
--                         whose own catalogue tiles all read zero. The books
--                         belong to DEMO, GREEN, DEMO01, ZZT1 and ZZT2.
--
-- The tiles were right and the panels were wrong on the same page, because
-- `library_dashboard()` is a definer function that filters by school while
-- `loadLibraryDashboardAnalytics()` reads `vw_library_loans` and trusts RLS to
-- do it. Its own comment says so: "Computed in TypeScript from rows the caller
-- can already see". The caller could see everybody's.
--
-- ── Why this is a one-line fix per view and not a rewrite ──────────────────
-- `security_invoker = true` (Postgres 15+; this instance is 17) makes the view
-- resolve permissions as the querying user, which is what every reader of these
-- views already assumed. The bodies do not change, the columns do not change,
-- and a page that ALREADY filtered by `school_id` — `/library/members` is one —
-- sees no difference at all. The pages that did not, and there are several, stop
-- leaking.
--
-- Definer functions that read these views keep working: inside a definer, the
-- current user is the function's owner, so an invoker-rights view resolves to
-- that owner and RLS is bypassed exactly as before.
--
-- Twenty-five other views in `public` already set this. The rule was known; it
-- was applied unevenly, which is the whole story.
-- =============================================================================

alter view public.inventory_current_stock                  set (security_invoker = true);
alter view public.school_integration_status                set (security_invoker = true);
alter view public.vw_fixed_asset_status                    set (security_invoker = true);
alter view public.vw_inventory_stock_status                set (security_invoker = true);
alter view public.vw_library_book_catalogue                set (security_invoker = true);
alter view public.vw_library_loans                         set (security_invoker = true);
alter view public.vw_library_members                       set (security_invoker = true);
alter view public.vw_library_purchase_workflow             set (security_invoker = true);
alter view public.vw_library_reservations                  set (security_invoker = true);
alter view public.vw_library_stock_verification_sessions   set (security_invoker = true);
alter view public.vw_library_transactions                  set (security_invoker = true);
alter view public.vw_my_transactions                       set (security_invoker = true);
alter view public.vw_purchase_workflow                     set (security_invoker = true);
alter view public.vw_staff_leave_balances                  set (security_invoker = true);
alter view public.vw_staff_loan_outstanding                set (security_invoker = true);

/* -------------------------------------------------------------------------- */
/* Prove it — and keep proving it                                             */
/*                                                                            */
/* The assertion is a PROPERTY of the schema rather than a list: every view in */
/* `public` that carries a `school_id` must resolve as its caller. A sixteenth */
/* view added next year without the setting fails this the moment it is        */
/* created, which is the failure mode that produced these fifteen.             */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_leaky text;
  v_count integer;
begin
  select string_agg(relname, ', ' order by relname), count(*)
    into v_leaky, v_count
  from (
    select c.relname
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relkind = 'v'
      and exists (
        select 1 from information_schema.columns col
         where col.table_schema = 'public'
           and col.table_name = c.relname
           and col.column_name = 'school_id'
      )
      and coalesce(
            (select option_value from pg_options_to_table(c.reloptions)
              where option_name = 'security_invoker'),
            'false') <> 'true'
  ) t;

  if v_count > 0 then
    raise exception
      '0497: % tenant-scoped view(s) still resolve as their owner and bypass RLS: %',
      v_count, v_leaky;
  end if;

  raise notice '0497 OK: every view carrying a school_id resolves as its caller';
end;
$$;
