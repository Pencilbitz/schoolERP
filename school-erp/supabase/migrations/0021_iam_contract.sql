-- =============================================================================
-- 0021 — CONTRACT SURFACE: what the G5 test reads to prove the two engines
--        agree.
--
-- Phase I-1, guard G5 of docs/architecture/iam/18-data-model-and-delivery.md
-- §18.6.
--
-- ADR-I7 — "the database is the authority, the application mirrors it" — is a
-- promise nothing enforces on its own. `can()` in TypeScript and `iam.can()` in
-- Postgres are two implementations of one rule, written at different times by
-- different hands. These functions let `scripts/ci/contract-permissions.mjs`
-- assert they have not drifted.
--
-- Service role only. They expose the vocabulary and the legacy mapping across
-- every tenant, which is a CI concern and never a request-time one.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- The closed vocabularies, in the order that matters.
--
-- Scope order is load-bearing, not cosmetic: `breadth` is what decides which
-- grant wins when two are equally specific. If the TypeScript array and the
-- table ever disagree on ordering, the two engines resolve ties differently and
-- the disagreement is invisible in any single check.
-- -----------------------------------------------------------------------------
create or replace function public.iam_vocabulary()
returns table (kind text, value text, label text, ordinal smallint)
language sql stable security definer set search_path = '' as $$
  select 'action', a.action, a.label, a.sort_order from iam.actions a
  union all
  select 'scope',  s.scope,  s.label, s.breadth    from iam.scopes  s
  order by 1 desc, 4
$$;

revoke execute on function public.iam_vocabulary() from authenticated, anon;
grant execute on function public.iam_vocabulary() to service_role;

-- -----------------------------------------------------------------------------
-- The legacy page → resource mapping, as the database holds it.
--
-- Compared against `RESOURCE_FOR_PAGE` in src/lib/auth/iam.ts. A page pointing
-- at the wrong node does not fail loudly — it silently authorises against a
-- different subtree, which is the quietest possible way to get a permission
-- system wrong.
-- -----------------------------------------------------------------------------
create or replace function public.iam_legacy_map()
returns table (legacy_page_key text, path text, kind text, label text)
language sql stable security definer set search_path = '' as $$
  select r.legacy_page_key, r.path, r.kind, r.label
  from iam.resources r
  where r.legacy_page_key is not null
  order by r.legacy_page_key
$$;

revoke execute on function public.iam_legacy_map() from authenticated, anon;
grant execute on function public.iam_legacy_map() to service_role;

-- -----------------------------------------------------------------------------
-- Tree health. Not read by G5 — read by a human wondering what exists.
-- -----------------------------------------------------------------------------
create or replace function public.iam_tree_summary()
returns table (
  kind          text,
  nodes         bigint,
  with_grants   bigint,
  granted_rows  bigint
)
language sql stable security definer set search_path = '' as $$
  select
    r.kind,
    count(*),
    count(*) filter (where exists (
      select 1 from iam.role_grants g where g.resource_path = r.path)),
    coalesce(sum((select count(*) from iam.role_grants g where g.resource_path = r.path)), 0)
  from iam.resources r
  group by r.kind
  order by 2 desc
$$;

revoke execute on function public.iam_tree_summary() from authenticated, anon;
grant execute on function public.iam_tree_summary() to service_role;

notify pgrst, 'reload schema';
