-- =============================================================================
-- 0465 — anybody could delete a school
--
-- ── What was open ───────────────────────────────────────────────────────────
-- `public.purge_school(p_school uuid)` is `SECURITY DEFINER`, so RLS does not
-- apply to it, and its whole body is:
--
--     if p_school is null then raise exception …; end if;
--     perform set_config('app.purge_tenant', 'on', true);
--     delete from public.schools where id = p_school;
--     perform set_config('app.purge_tenant', 'off', true);
--
-- There is no authorisation check of any kind — 408 characters, and the only
-- thing resembling one is a config flag that exists to let the cascade through.
--
-- EXECUTE was granted to `authenticated` AND to `anon`. **The anon key ships in
-- every browser bundle**, so a single unauthenticated POST to
-- `/rest/v1/rpc/purge_school` with any school's uuid would delete that school
-- and everything that cascades from it. A school id is not a secret: it is in
-- the URL of every page a parent opens.
--
-- ── The fix, and why it is a revoke rather than a guard ─────────────────────
-- `assert_tenant` would only narrow this to "any signed-in user may delete
-- THEIR OWN school", which is not meaningfully better. Nothing in the
-- application calls this function at all: the only callers are
-- `scripts/ci/number-series.mjs` and `scripts/ci/receipt-numbering.mjs`, which
-- tear down their probe tenants over the service role, and fifty-eight
-- migrations that run as the owner. Neither route is affected by a revoke —
-- `service_role` and `postgres` keep it.
--
-- Found by sweeping for VOLATILE definer functions that take a school id and
-- write, which is how 0464's getter-that-writes turned up too. Reading the list
-- by name would not have found either.
-- =============================================================================

begin;

revoke all on function public.purge_school(uuid) from anon, authenticated, public;

comment on function public.purge_school(uuid) is
  'Deletes a school and everything that cascades from it. Service role and owner
   ONLY — execute is revoked from anon and authenticated by 0465, because it has
   no authorisation check of its own and a school id is not a secret.';

commit;
