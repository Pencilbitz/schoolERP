-- =============================================================================
-- 0032_iam_permissions_payload.sql — IAM phase I-2: the 1000-row cliff
--
-- 0031 gave administrators real wildcard grants, which compile to roughly 1,700
-- rows. `public.iam_my_permissions()` returns `setof`, and PostgREST on Supabase
-- caps a response at 1,000 rows. So an administrator's permission map arrived
-- silently truncated:
--
--     admin@demo.school (admin) · 105 tuples · 1000 compiled rows   ← exactly 1000
--
-- G5 caught it as a contract disagreement. The severity is higher than a failing
-- test: src/lib/auth/session.ts calls this RPC on every authenticated request,
-- so an administrator's own session would hold a partial permission map — and
-- which 700 permissions went missing depends on the row order PostgREST happened
-- to return. Silent, non-deterministic, and it only appears for the accounts
-- that hold the most grants.
--
-- Two things change:
--
--   1. The RPC returns ONE row of jsonb. A row cap cannot truncate a single row,
--      so this failure mode is gone by construction rather than by configuring a
--      larger limit that a bigger tenant would eventually reach again.
--   2. The payload is grouped by resource: { path: { action: scope } }. The old
--      shape repeated the resource path once per action — 1,700 rows carrying
--      about 200 distinct paths. Grouping cuts the wire size by roughly two
--      thirds and maps directly onto how PermissionSet indexes it.
--
-- WORTH FLAGGING, because this migration only removes the cliff and not the
-- reason the payload is large: a wildcard grant compiles to the full cross
-- product of its subtree and every action. That is ADR-I6's bargain — expand
-- once at write time so RLS never walks the tree — but it means one
-- administrator costs ~1,700 rows in iam.effective_permissions, and §18.11
-- budgets a full recompile of a 5,000-user tenant at under 30 seconds. Whether
-- wildcard holders should stay unexpanded and be resolved by prefix at read time
-- is a real question for I-3, and it is not answered here.
--
-- BEHAVIOUR CHANGE: administrators stop losing permissions they were granted.
-- Nothing else moves; the rollout flag is still off.
-- =============================================================================

drop function if exists public.iam_my_permissions();

create or replace function public.iam_my_permissions()
returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_object_agg(q.resource_path, q.actions)
       from (
         select ep.resource_path, jsonb_object_agg(ep.action, ep.scope) as actions
           from iam.effective_permissions ep
          where ep.profile_id = (select auth.uid())
          group by ep.resource_path
       ) q),
    '{}'::jsonb)
$$;

comment on function public.iam_my_permissions() is
  'The caller''s compiled permissions as { resource_path: { action: scope } }. '
  'One jsonb row rather than a set: `setof` was truncated at PostgREST''s '
  '1000-row cap for any user holding wildcard grants, which silently handed '
  'administrators a partial permission map.';

revoke all on function public.iam_my_permissions() from public;
grant execute on function public.iam_my_permissions() to authenticated;


-- -----------------------------------------------------------------------------
-- Verification
--
-- The payload must contain every compiled row for the profile, counted from the
-- table rather than from the payload's own idea of completeness.
-- -----------------------------------------------------------------------------
do $$
declare
  v_profile uuid;
  v_email   text;
  v_rows    bigint;
  v_paths   bigint;
  v_payload bigint;
begin
  -- The heaviest user is the interesting one: it is the one that was truncated.
  select ep.profile_id, count(*)
    into v_profile, v_rows
    from iam.effective_permissions ep
   group by ep.profile_id
   order by count(*) desc
   limit 1;

  if v_profile is null then
    raise warning '0032: no compiled permissions to verify against';
    return;
  end if;

  select p.email into v_email from public.profiles p where p.id = v_profile;
  select count(distinct resource_path) into v_paths
    from iam.effective_permissions where profile_id = v_profile;

  -- Rebuild the payload for that profile and count the (path, action) pairs in
  -- it. Not through the RPC, which reads auth.uid() and would be null here.
  select coalesce(sum(jsonb_array_length(jsonb_path_query_array(actions, '$.keyvalue()'))), 0)
    into v_payload
    from (
      select jsonb_object_agg(ep.action, ep.scope) as actions
        from iam.effective_permissions ep
       where ep.profile_id = v_profile
       group by ep.resource_path
    ) q;

  if v_payload <> v_rows then
    raise exception
      'permission payload for % carries % of % compiled rows', v_email, v_payload, v_rows;
  end if;

  raise notice
    '0032: heaviest user % carries % permissions across % resources in one row '
    '(the old setof shape truncated at 1000)', v_email, v_rows, v_paths;

  if v_rows <= 1000 then
    raise warning
      '0032: the heaviest user holds only % rows, so this fixture would not have '
      'reproduced the truncation. The cap is still removed by construction.', v_rows;
  end if;
end $$;

notify pgrst, 'reload schema';
