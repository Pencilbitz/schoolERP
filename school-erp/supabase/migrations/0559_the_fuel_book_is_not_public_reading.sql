-- =============================================================================
-- 0559 — THE FUEL BOOK IS NOT PUBLIC READING.
--
-- `transport_fuel_logs` and `transport_service_logs` each carried exactly ONE
-- policy:
--
--     for all using (school_id = (select current_school_id()))
--
-- Right school, no other question asked. Every sibling table in the yard —
-- vehicles, routes, stops, drivers — carries the four-policy shape
-- `apply_tenant_rls` writes, where the tenant check is AND-ed with
-- `can_access('transport', …)`. These two were registered by hand and the
-- permission half was never added.
--
-- What that means in practice, measured on DEMO rather than reasoned about: a
-- PARENT portal login — no transport grant of any kind, and correctly refused
-- by `transport_vehicles`, `transport_routes` and `transport_drivers`, which
-- all return zero rows — reads all fourteen fuel logs and all ten service
-- logs. Fuel spend, bill numbers, odometer readings, workshop invoices. The
-- same policy is `for all`, so the same parent can UPDATE them: overwriting a
-- bill number on somebody else's refill was confirmed and reverted.
--
-- Two things hid it. The page is gated by `requirePage('transport')`, so no
-- screen ever showed the rows to anybody unauthorised — the exposure is
-- PostgREST, which every signed-in browser can reach with its own JWT. And the
-- tenant half of the policy was correct, so the fuel log page always showed the
-- right school's data and looked entirely well behaved.
--
-- ── Why the old policies are dropped by name ──────────────────────────────
-- `apply_tenant_rls` drops and recreates `<table>_select/_insert/_update/
-- _delete`. These two are called "Access transport fuel logs" and "Access
-- transport service logs", so the helper would not touch them — and PERMISSIVE
-- policies are OR-ed, which means leaving either in place would grant
-- everything the new four are written to refuse. The drop is the fix; the
-- helper call is only what puts the proper shape back.
--
-- ── What is deliberately NOT changed ──────────────────────────────────────
-- Neither table is year-scoped, and this migration does not make them so. A
-- refill is a fact about a bus on a date, not setup belonging to an academic
-- year — see `features/transport/year-scope.ts`, which states the same rule for
-- the fleet, its papers and its logs.
-- =============================================================================

begin;

-- ── 1. The hand-written catch-alls, gone ────────────────────────────────────
drop policy if exists "Access transport fuel logs"    on public.transport_fuel_logs;
drop policy if exists "Access transport service logs" on public.transport_service_logs;

-- ── 2. The shape every other table in the yard already has ──────────────────
-- Enables RLS, indexes `school_id` if it does not already lead an index, and
-- writes select/insert/update/delete against the `transport` page key through
-- whichever permission engine is live.
select public.apply_tenant_rls('transport_fuel_logs',    'transport');
select public.apply_tenant_rls('transport_service_logs', 'transport');

-- ── 3. Prove it, rather than assume it ──────────────────────────────────────
-- Four policies per table, each naming the transport page key. A policy that
-- reaches rows on the tenant alone is the defect this migration exists to end,
-- so its absence is what is asserted — not merely that four policies appeared.
do $$
declare
  t            text;
  v_total      int;
  v_tenantonly int;
begin
  foreach t in array array['transport_fuel_logs', 'transport_service_logs'] loop
    select count(*),
           count(*) filter (
             where coalesce(pg_get_expr(p.polqual, p.polrelid),
                            pg_get_expr(p.polwithcheck, p.polrelid), '')
                   not like '%transport%')
      into v_total, v_tenantonly
      from pg_policy p
     where p.polrelid = format('public.%I', t)::regclass;

    if v_total <> 4 then
      raise exception '0559: % has % policies, expected 4', t, v_total;
    end if;

    if v_tenantonly > 0 then
      raise exception
        '0559: % still has % policy/policies that ask only for the school', t, v_tenantonly;
    end if;
  end loop;

  raise notice '0559: fuel and service logs now answer to the transport grant, not just the school.';
end $$;

commit;
