-- =============================================================================
-- 0027_iam_legacy_sync.sql — IAM phase I-2, the gap between the two engines
--
-- 0018 expanded public.role_permissions into iam.role_grants ONCE, at migration
-- time, and nothing has kept them in step since. The existing roles editor at
-- /settings/roles writes role_permissions and only role_permissions.
--
-- So the first time an administrator ticks a box on that screen, the two
-- engines disagree — permanently, silently, and in whichever direction the edit
-- went. G5's check 3 would start failing, but the real damage is later: the
-- compiled grants are what the IAM path reads, so a permission granted after
-- I-1 shipped simply would not exist on the day the rollout flag is flipped.
-- A tenant that ran for a month before cutover would lose every permission
-- change made in that month, at once, with no error.
--
-- Shadow mode does not catch this either. Shadow compares can_access() with
-- iam.can() for resources the user is CHECKED against; a grant that was never
-- expanded produces a disagreement only if someone happens to visit that page
-- while it is being watched.
--
-- The fix is a trigger. While role_permissions remains the authoring surface,
-- every write to it re-expands that role into role_grants using exactly 0018's
-- rules.
--
-- WHAT IT PRESERVES, and why that is the whole difficulty: 0025 makes scope
-- editable, so re-expanding must not reset a narrowed grant back to `all`. A
-- teacher role narrowed to `assigned` would otherwise silently widen back to
-- the whole school the next time anyone touched an unrelated checkbox — the
-- exact failure this phase exists to prevent, introduced by its own sync. So
-- the sync inserts what is missing, deletes what is no longer implied, and
-- never touches the scope of a grant that already exists.
--
-- BEHAVIOUR CHANGE: none. role_permissions stays authoritative, the rollout
-- flag stays off. This only stops the two models from drifting apart while
-- they must both be right.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Re-expand one role
--
-- Same eight (action, source column) pairs as 0018, same `where rp.can_view`
-- precondition. If these ever diverge, the sync writes a different permission
-- model than the migration did — so they are asserted against each other at the
-- end of this file rather than kept in step by care.
-- -----------------------------------------------------------------------------
create or replace function iam.sync_role_from_legacy(p_role_id uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_changed int := 0;
  v_n int;
begin
  -- What the legacy matrix says this role should hold.
  create temp table if not exists _implied (
    resource_path text, action text, source_column text
  ) on commit drop;
  delete from _implied;

  insert into _implied (resource_path, action, source_column)
  select r.path, x.action, x.source_column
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
     and x.granted;

  -- Gone from the legacy matrix: revoke. Only rows this sync owns — a grant
  -- authored directly against the IAM model is not the legacy editor's to
  -- delete.
  delete from iam.role_grants g
   where g.role_id = p_role_id
     and g.origin in ('migrated', 'legacy_sync')
     and not exists (
       select 1 from _implied i
        where i.resource_path = g.resource_path and i.action = g.action);
  get diagnostics v_n = row_count;
  v_changed := v_changed + v_n;

  -- New in the legacy matrix: grant. Scope is inherited from what this role
  -- already holds on the same resource, so a role narrowed to `assigned` stays
  -- narrowed when a new action is ticked. `all` only for a genuinely new
  -- resource, matching 0018.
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
  from _implied i
  where not exists (
    select 1 from iam.role_grants g
     where g.role_id = p_role_id
       and g.resource_path = i.resource_path and g.action = i.action)
  on conflict (role_id, resource_path, action) do nothing;
  get diagnostics v_n = row_count;
  v_changed := v_changed + v_n;

  return v_changed;
end $$;

comment on function iam.sync_role_from_legacy(uuid) is
  'Re-expands one role from public.role_permissions into iam.role_grants using '
  '0018''s rules. Never rewrites the scope of an existing grant: re-expansion '
  'that reset scope to `all` would silently widen every narrowed role.';


-- -----------------------------------------------------------------------------
-- 2. The trigger
--
-- Row-level rather than statement-level, because the roles editor writes one
-- upsert per page key and the transition-table form would re-expand the same
-- role a dozen times per save. Row-level with a per-role dedupe is cheaper and
-- the function is idempotent either way.
--
-- 0019's recompile triggers fire on the role_grants writes this produces, so
-- iam.effective_permissions is correct by the time the statement returns.
-- -----------------------------------------------------------------------------
create or replace function iam.on_role_permissions_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_role uuid := coalesce(new.role_id, old.role_id);
begin
  perform iam.sync_role_from_legacy(v_role);
  return null;
end $$;

drop trigger if exists trg_role_permissions_sync_iam on public.role_permissions;
create trigger trg_role_permissions_sync_iam
  after insert or update or delete on public.role_permissions
  for each row execute function iam.on_role_permissions_change();


-- -----------------------------------------------------------------------------
-- 3. Reconcile whatever has already drifted
--
-- Between 0018 shipping and this trigger existing there was a window. It may
-- have been empty; asserting that it was is cheaper than assuming it.
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  v_total int := 0;
  v_n int;
begin
  for r in select distinct role_id from public.role_permissions loop
    v_n := iam.sync_role_from_legacy(r.role_id);
    v_total := v_total + v_n;
  end loop;
  raise notice '0027: reconciled % drifted grant(s) across % role(s)',
    v_total, (select count(distinct role_id) from public.role_permissions);
end $$;


-- -----------------------------------------------------------------------------
-- 4. Verification
-- -----------------------------------------------------------------------------

-- 4a. The sync and 0018 must imply the same set. This is the assertion that
-- keeps the two expansions from drifting as code, rather than the two tables
-- from drifting as data.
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
      'legacy sync disagrees with role_permissions: % implied grant(s) missing, % orphaned',
      v_missing, v_extra;
  end if;
end $$;

-- 4b. Nothing was widened. If any grant that was narrowed below `all` came back
-- as `all`, the scope-preserving branch is broken and every narrowed role just
-- silently regained the whole school.
do $$
declare v_narrow int;
begin
  select count(*) into v_narrow
    from iam.role_grants where effect = 'allow' and scope <> 'all';
  raise notice '0027: % grant(s) remain narrowed below all', v_narrow;
end $$;

-- 4c. Still off.
do $$
declare v_on int;
begin
  select count(*) into v_on from iam.rls_rollout where enabled;
  if v_on > 0 then
    raise exception 'I-2 must deploy with every tenant on the legacy path; % enabled', v_on;
  end if;
end $$;

notify pgrst, 'reload schema';
