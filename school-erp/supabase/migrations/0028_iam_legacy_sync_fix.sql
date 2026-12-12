-- =============================================================================
-- 0028_iam_legacy_sync_fix.sql — IAM phase I-2, correction to 0027
--
-- 0027's sync function staged its work in a temp table and cleared it with
--
--     delete from _implied;
--
-- Supabase runs `safeupdate` for the request role, which rejects any DELETE or
-- UPDATE without a WHERE clause. So every write to role_permissions from the
-- application failed with:
--
--     21000: DELETE requires a WHERE clause
--
-- The part worth writing down is not the missing WHERE. It is that 0027
-- verified itself and passed. Its reconcile loop and both assertions ran as the
-- migration owner, for whom safeupdate is not enabled — so the function worked
-- perfectly in the only context the migration could test it in, and failed in
-- the only context that matters. A self-verifying migration proves the SQL is
-- right; it cannot prove the SQL is right *for the role that will run it*.
--
-- Two things change here:
--   1. The temp table is gone. The implied set is a subquery, which removes the
--      DELETE, the temp-schema resolution question under `search_path = ''`, and
--      one class of surprise, all at once.
--   2. G6 gains a check that toggles a real permission through the client and
--      asserts the grant follows — the test that would have caught this.
--
-- BEHAVIOUR CHANGE: none, beyond making 0027 do what it claimed.
-- =============================================================================

create or replace function iam.sync_role_from_legacy(p_role_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_changed int := 0;
  v_n int;
begin
  -- Revoke what the legacy matrix no longer implies. Only rows this sync owns:
  -- a grant authored directly against the IAM model is not the legacy editor's
  -- to delete.
  delete from iam.role_grants g
   where g.role_id = p_role_id
     and g.origin in ('migrated', 'legacy_sync')
     and not exists (
       select 1
         from public.role_permissions rp
         join iam.resources r on r.legacy_page_key = rp.page_key
         cross join lateral (values
           ('view',    rp.can_view),
           ('create',  rp.can_edit),
           ('edit',    rp.can_edit),
           ('delete',  rp.can_edit),
           ('approve', rp.can_approve),
           ('reject',  rp.can_approve),
           ('export',  rp.can_export),
           ('print',   rp.can_print)
         ) as x(action, granted)
        where rp.role_id = p_role_id
          and rp.can_view
          and x.granted
          and r.path    = g.resource_path
          and x.action  = g.action);
  get diagnostics v_n = row_count;
  v_changed := v_n;

  -- Grant what it newly implies. Scope is inherited from what this role already
  -- holds on the same resource, so a role narrowed to `assigned` stays narrowed
  -- when another action is ticked; `all` only for a genuinely new resource,
  -- matching 0018.
  insert into iam.role_grants
    (school_id, role_id, resource_path, action, effect, scope, origin, reason)
  select
    (select ro.school_id from public.roles ro where ro.id = p_role_id),
    p_role_id, i.resource_path, i.action, 'allow',
    coalesce(
      (select g2.scope from iam.role_grants g2
        where g2.role_id = p_role_id and g2.resource_path = i.resource_path
        order by g2.created_at limit 1),
      'all'),
    'legacy_sync',
    'Expanded from role_permissions.' || i.source_column || ' by the legacy sync trigger'
  from (
    select distinct r.path as resource_path, x.action, x.source_column
      from public.role_permissions rp
      join iam.resources r on r.legacy_page_key = rp.page_key
      cross join lateral (values
        ('view',    'can_view',    rp.can_view),
        ('create',  'can_edit',    rp.can_edit),
        ('edit',    'can_edit',    rp.can_edit),
        ('delete',  'can_edit',    rp.can_edit),
        ('approve', 'can_approve', rp.can_approve),
        ('reject',  'can_approve', rp.can_approve),
        ('export',  'can_export',  rp.can_export),
        ('print',   'can_print',   rp.can_print)
      ) as x(action, source_column, granted)
     where rp.role_id = p_role_id
       and rp.can_view
       and x.granted
  ) i
  where not exists (
    select 1 from iam.role_grants g
     where g.role_id = p_role_id
       and g.resource_path = i.resource_path
       and g.action = i.action)
  on conflict (role_id, resource_path, action) do nothing;
  get diagnostics v_n = row_count;

  return v_changed + v_n;
end $$;

comment on function iam.sync_role_from_legacy(uuid) is
  'Re-expands one role from public.role_permissions into iam.role_grants using '
  '0018''s rules. No temp table: safeupdate rejects an unqualified DELETE for '
  'the request role, and that failure is invisible to a migration, which runs '
  'as owner. Never rewrites the scope of an existing grant.';


-- -----------------------------------------------------------------------------
-- Reconcile again, now that the function works.
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  v_total int := 0;
begin
  for r in select distinct role_id from public.role_permissions loop
    v_total := v_total + iam.sync_role_from_legacy(r.role_id);
  end loop;
  raise notice '0028: reconciled % grant(s)', v_total;
end $$;


-- -----------------------------------------------------------------------------
-- Verification
-- -----------------------------------------------------------------------------

-- The implied set and the stored set must match exactly, both directions.
do $$
declare
  v_missing bigint;
  v_extra   bigint;
begin
  with implied as (
    select rp.role_id, r.path as resource_path, x.action
      from public.role_permissions rp
      join iam.resources r on r.legacy_page_key = rp.page_key
      cross join lateral (values
        ('view', rp.can_view), ('create', rp.can_edit), ('edit', rp.can_edit),
        ('delete', rp.can_edit), ('approve', rp.can_approve),
        ('reject', rp.can_approve), ('export', rp.can_export),
        ('print', rp.can_print)
      ) as x(action, granted)
     where rp.can_view and x.granted
  )
  select
    (select count(*) from implied i
      where not exists (select 1 from iam.role_grants g
                         where g.role_id = i.role_id
                           and g.resource_path = i.resource_path
                           and g.action = i.action)),
    (select count(*) from iam.role_grants g
      where g.origin in ('migrated', 'legacy_sync')
        and not exists (select 1 from implied i
                         where i.role_id = g.role_id
                           and i.resource_path = g.resource_path
                           and i.action = g.action))
  into v_missing, v_extra;

  if v_missing > 0 or v_extra > 0 then
    raise exception
      'legacy sync disagrees with role_permissions: % missing, % orphaned',
      v_missing, v_extra;
  end if;
end $$;

-- The function must contain no unqualified DELETE. Cheap, specific, and aimed
-- squarely at the bug that got here — a WHERE-less DELETE reintroduced by a
-- later edit would otherwise fail only in production, only for real users.
do $$
declare v_src text;
begin
  select pg_get_functiondef(p.oid) into v_src
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'iam' and p.proname = 'sync_role_from_legacy';

  if v_src ~* 'delete\s+from\s+[a-z_."]+\s*;' then
    raise exception
      'iam.sync_role_from_legacy contains a DELETE with no WHERE clause. '
      'safeupdate rejects it for the request role, and no migration will notice.';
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
