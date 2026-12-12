-- =============================================================================
-- 0545 — a seed is not a public function
--
-- ── The two G32 has been failing on ────────────────────────────────────────
-- `ci:sharding` has reported three violations at HEAD since before this
-- change. One of them — `cancel_queued_messages` (0530) — is not a violation
-- at all: its ACL reads `{postgres, service_role}`, so 0530's revoke is
-- intact and the guard simply cannot see a grant. It is recorded in the
-- guard's `revoked` list in the same commit as this migration.
--
-- The other two are real:
--
--     seed_fee_concession_tokens   0535
--     seed_fee_balance_tokens      0536/0537
--
-- Both are `security definer`, both take a school id and use it without
-- checking it, both WRITE — they insert template merge-field tokens for the
-- school they are handed — and neither has ever had a `revoke`. Their ACLs are
-- the untouched Supabase default:
--
--     {=X/postgres, postgres=X/postgres, anon=X/postgres,
--      authenticated=X/postgres, service_role=X/postgres}
--
-- `=X` is PUBLIC, and `anon` has its own grant besides. So both were callable
-- by anyone holding the anon key, with any school id, since the day they were
-- written. Not through drift, as in 0543 — these were simply never revoked.
--
-- ── Revoked rather than guarded, for the same reason as 0544 ───────────────
-- Their only callers are `perform public.seed_fee_*_tokens(...)` from inside
-- 0535/0536's own definer functions: once per school from a trigger on
-- `schools`, and once per existing school from each migration's backfill loop.
-- A definer function called from inside another definer function is authorised
-- by that function's owner and not by these grants, so taking the grants away
-- costs the seeding nothing.
--
-- `assert_tenant` would be the wrong remedy twice over. It exempts `anon`
-- outright, so it would not have closed the door these were standing behind;
-- and the trigger that calls them fires while a school is being CREATED, when
-- the creator's own `current_school_id()` is not yet the school being seeded —
-- so the guard would refuse the one caller they have.
--
-- `service_role` is left in place. It is how `scripts/` reseeds a tenant by
-- hand, and it is the role the seeding path already runs as.
-- =============================================================================

revoke all on function public.seed_fee_concession_tokens(uuid) from public, anon, authenticated;
revoke all on function public.seed_fee_balance_tokens(uuid)    from public, anon, authenticated;


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* The privilege is asserted, not the REVOKE line. 0540's first application    */
/* reported REVOKE and changed nothing, because it named only the roles and    */
/* not PUBLIC — which is exactly the shape of the ACL above.                  */
/* -------------------------------------------------------------------------- */

do $$
declare
  f    text;
  v_oid oid;
begin
  foreach f in array array['seed_fee_concession_tokens', 'seed_fee_balance_tokens'] loop
    v_oid := to_regprocedure('public.' || f || '(uuid)');

    if v_oid is null then
      raise exception '0545: %(uuid) is missing', f;
    end if;

    if has_function_privilege('anon', v_oid, 'EXECUTE') then
      raise exception '0545: anon can still execute %', f;
    end if;

    if has_function_privilege('authenticated', v_oid, 'EXECUTE') then
      raise exception '0545: authenticated can still execute %', f;
    end if;

    -- The seeding path runs as the service role, and the trigger path runs
    -- inside a definer chain that does not consult this at all. Losing it
    -- would break reseeding a tenant by hand.
    if not has_function_privilege('service_role', v_oid, 'EXECUTE') then
      raise exception '0545: service_role LOST execute on %', f;
    end if;
  end loop;

  raise notice '0545: both fee token seeds are service-role only.';
end $$;
