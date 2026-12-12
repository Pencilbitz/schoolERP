-- =============================================================================
-- 0230 — the merit list goes.
--
-- ── What is being removed, and what is not ─────────────────────────────────
-- `admission_merit_list(uuid, uuid)` ranked applicants by their entrance-test
-- total so a selection committee could draw a line. The screen that called it
-- has been removed: the schools using this product admit on age, sibling and
-- interview, not on a ranked test, so the list was a page nobody opened.
--
-- `admission_seat_matrix(uuid)` STAYS, and this is the important half. Its
-- screen went at the same time, so it looks equally orphaned from the
-- application — but it is not orphaned at all. `admission_dashboard()` (0092)
-- sums it through a LATERAL for the "Places left" tile and the Seats panel,
-- entirely inside SQL. Dropping it because no TypeScript names it any more
-- would leave the dashboard reporting zero capacity for every school, and the
-- failure would look like a data problem rather than a missing function.
--
-- ── Why drop it rather than leave it ───────────────────────────────────────
-- It carries `grant execute … to authenticated`, which makes it a live
-- endpoint: any signed-in user of any tenant can still call it over PostgREST
-- and be handed a ranked list of applicants with their test scores. It is
-- `security invoker`, so RLS keeps the rows to the caller's own school — this
-- is not a leak. It is an unmaintained surface that answers questions the
-- product no longer asks, which is the same reason this codebase does not keep
-- unused `'use server'` exports lying around.
--
-- Reversible: the definition is in 0033 and can be replayed verbatim.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

drop function if exists public.admission_merit_list(uuid, uuid);

/* -------------------------------------------------------------------------- */
/* Prove it                                                                    */
/* -------------------------------------------------------------------------- */

do $$
begin
  -- Gone.
  if exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'admission_merit_list'
  ) then
    raise exception '0230: admission_merit_list survived the drop';
  end if;

  -- Still here, because the dashboard reads it.
  if not exists (
    select 1 from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'admission_seat_matrix'
  ) then
    raise exception '0230: admission_seat_matrix is missing — admission_dashboard() depends on it';
  end if;

  raise notice '0230: merit list dropped, seat matrix retained for admission_dashboard()';
end $$;
