-- =============================================================================
-- 0030_iam_compile_concurrency.sql — IAM phase I-2, correction to 0019
--
-- iam.compile_user() deletes a profile's compiled permissions and re-inserts
-- them, with nothing serialising the two halves:
--
--     delete from iam.effective_permissions where profile_id = $1;
--     ...
--     insert into iam.effective_permissions ...
--
-- Two transactions recompiling the same profile at once both pass the delete —
-- the second one's DELETE waits on the first's row locks, then re-scans and
-- finds nothing, because the first transaction's INSERTed rows are not in its
-- snapshot — and then both INSERT:
--
--     23505: duplicate key value violates unique constraint
--            "effective_permissions_pkey"
--
-- G6 hit it while restoring two grants in parallel. It is not a test artifact.
-- The same collision happens when two administrators save two different roles
-- that one user holds, and when a single save touches several resources — which
-- is every save the permission matrix will make. It is also intermittent, so it
-- would have been dismissed as a fluke at least once before anyone caught it.
--
-- Two fixes, deliberately overlapping:
--
--   1. A transaction-scoped advisory lock keyed on the profile. Concurrent
--      compiles of the SAME user serialise; compiles of different users stay
--      fully parallel, which matters because compile_role() fans out across
--      every holder of a role.
--   2. `on conflict do update` on the insert. The lock makes this unreachable;
--      it is here because the failure mode without it is a raised exception in
--      a trigger, which aborts the administrator's entire save. A permission
--      compiler should converge, not throw.
--
-- compile_role() also gains a deterministic ordering. Two concurrent role edits
-- that share members would otherwise take the same locks in different orders,
-- which is a deadlock rather than a duplicate key — a rarer failure and a much
-- more confusing one.
--
-- BEHAVIOUR CHANGE: none. Same compiled output, same triggers, same flag state.
-- =============================================================================

create or replace function iam.compile_user(p_profile_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school_id uuid;
  v_count     integer;
begin
  -- Serialise concurrent compiles of this one profile. Transaction-scoped, so
  -- it releases on commit or rollback with no unlock path to forget.
  perform pg_advisory_xact_lock(pg_catalog.hashtextextended(p_profile_id::text, 0));

  select school_id into v_school_id from public.profiles where id = p_profile_id;

  delete from iam.effective_permissions where profile_id = p_profile_id;

  with my_roles as (
    select ra.role_id
    from iam.role_assignments ra
    where ra.profile_id = p_profile_id
      and (ra.valid_from is null or ra.valid_from <= now())
      and (ra.valid_to   is null or ra.valid_to   >  now())
  ),
  granted as (
    select rg.resource_path, rg.action, rg.effect, rg.scope, rg.role_id
    from iam.role_grants rg
    join my_roles m on m.role_id = rg.role_id
    where (rg.valid_from is null or rg.valid_from <= now())
      and (rg.valid_to   is null or rg.valid_to   >  now())
  ),
  matched as (
    select
      r.path,
      g.action,
      g.effect,
      g.scope,
      g.role_id,
      (length(g.resource_path) - length(replace(g.resource_path, '.', ''))) as grant_depth,
      s.breadth
    from granted g
    join iam.resources r
      on r.is_active
     and iam.path_covers(g.resource_path, r.path)
     and g.action = any (r.allowed_actions)
    join iam.scopes s on s.scope = g.scope
  ),
  ranked as (
    select distinct on (path, action)
      path, action, effect, scope, role_id, grant_depth
    from matched
    order by
      path, action,
      grant_depth desc,             -- 4. most specific path wins
      (effect = 'deny') desc,       -- 5. deny beats allow at equal specificity
      breadth asc                   -- 6. widest scope wins among allows
  )
  insert into iam.effective_permissions
    (profile_id, resource_path, action, scope, school_id, source)
  select
    p_profile_id, path, action, scope, v_school_id,
    jsonb_build_object('role_id', role_id, 'grant_depth', grant_depth)
  from ranked
  where effect = 'allow'
  on conflict (profile_id, resource_path, action) do update
    set scope       = excluded.scope,
        school_id   = excluded.school_id,
        source      = excluded.source,
        compiled_at = now();

  get diagnostics v_count = row_count;

  update public.profiles
  set permission_version = permission_version + 1
  where id = p_profile_id;

  return v_count;
end $$;

comment on function iam.compile_user(uuid) is
  'Recompiles one profile''s effective permissions. Takes a transaction-scoped '
  'advisory lock on the profile: without it, two concurrent recompiles of the '
  'same user both survive the delete and collide on the primary key, which is '
  'what a single matrix save touching several resources does.';


-- -----------------------------------------------------------------------------
-- Deterministic fan-out order.
--
-- Two role edits sharing members would otherwise acquire the same per-profile
-- locks in whatever order the scan returned, which turns a duplicate key into a
-- deadlock. Ordering by profile_id makes the lock sequence identical for every
-- caller.
-- -----------------------------------------------------------------------------
create or replace function iam.compile_role(p_role_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_profile uuid;
  v_users   integer := 0;
begin
  for v_profile in
    select ra.profile_id
      from iam.role_assignments ra
     where ra.role_id = p_role_id
     group by ra.profile_id
     order by ra.profile_id            -- lock ordering, not cosmetics
  loop
    perform iam.compile_user(v_profile);
    v_users := v_users + 1;
  end loop;
  return v_users;
end $$;


-- -----------------------------------------------------------------------------
-- Verification
-- -----------------------------------------------------------------------------

-- Compiling twice must produce the same result. Idempotence is what makes the
-- `on conflict` branch safe to rely on.
do $$
declare
  v_profile uuid;
  v_first int;
  v_second int;
  v_rows int;
begin
  select id into v_profile from public.profiles
   where role_id is not null order by id limit 1;

  if v_profile is null then
    raise warning '0030: no profile with a role; compile idempotence unproven';
    return;
  end if;

  v_first  := iam.compile_user(v_profile);
  v_second := iam.compile_user(v_profile);
  select count(*) into v_rows from iam.effective_permissions where profile_id = v_profile;

  if v_first <> v_second or v_rows <> v_second then
    raise exception
      'compile_user is not idempotent: first %, second %, rows now %',
      v_first, v_second, v_rows;
  end if;

  raise notice '0030: compile_user idempotent at % row(s)', v_rows;
end $$;

-- The lock must actually be in the function. A later edit that drops it
-- reintroduces an intermittent failure that only appears under concurrency,
-- which is the hardest kind to attribute.
do $$
declare v_src text;
begin
  select pg_get_functiondef(p.oid) into v_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'iam' and p.proname = 'compile_user';

  if v_src not like '%pg_advisory_xact_lock%' then
    raise exception 'iam.compile_user has no advisory lock; concurrent recompiles will collide';
  end if;
end $$;

-- Still off.
do $$
declare v_on int;
begin
  select count(*) into v_on from iam.rls_rollout where enabled;
  if v_on > 0 then
    raise exception 'I-2 must deploy with every tenant on the legacy path; % enabled', v_on;
  end if;
end $$;

notify pgrst, 'reload schema';
