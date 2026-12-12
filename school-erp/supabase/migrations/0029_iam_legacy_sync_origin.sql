-- =============================================================================
-- 0029_iam_legacy_sync_origin.sql — IAM phase I-2, correction to 0027/0028
--
-- The sync writes grants with `origin = 'legacy_sync'`; 0018's check constraint
-- allows only manual | migrated | template | system. So every role edit failed:
--
--     23514: new row for relation "role_grants"
--            violates check constraint "role_grants_origin_check"
--
-- THE PATTERN, which is the real subject of this migration: 0027 and 0028 both
-- verified themselves and both passed, while the trigger was broken the whole
-- time. Their reconcile loops iterate every role and call the sync — but the
-- implied grants were ALREADY present from 0018, so the INSERT inserted zero
-- rows every time. A constraint that only fires on insert cannot be violated by
-- an insert that never happens. Both migrations exercised the no-op path,
-- declared success, and shipped a trigger that fails on the first real edit.
--
-- Twice in a row, the same shape: a migration proving something about the state
-- it can see rather than about the transition it is supposed to enable. Two
-- fixes, one for each half of that:
--
--   * The origin vocabulary gains `legacy_sync`, and the provenance is worth
--     keeping distinct — "expanded at migration time" and "expanded by the live
--     trigger" answer different questions when a grant is disputed.
--   * This migration verifies by ROUND TRIP: it toggles a real permission,
--     asserts a grant appeared, toggles it back, asserts it vanished. That
--     exercises the insert and the delete instead of the state.
--
-- G6 gains the same round trip through the client, which is the half a
-- migration cannot test at all — safeupdate applies to the request role and not
-- to the migration owner, which is exactly how 0027's WHERE-less DELETE reached
-- production.
--
-- BEHAVIOUR CHANGE: none, beyond making the sync work.
-- =============================================================================

alter table iam.role_grants drop constraint if exists role_grants_origin_check;
alter table iam.role_grants add constraint role_grants_origin_check
  check (origin in ('manual', 'migrated', 'legacy_sync', 'template', 'system'));

comment on column iam.role_grants.origin is
  'Provenance. manual = a human ticked it against the IAM model · migrated = '
  '0018''s one-time expansion · legacy_sync = written by the trigger that keeps '
  'role_permissions and role_grants in step while the old editor is still the '
  'authoring surface · template = from a role template · system = built in.';


-- -----------------------------------------------------------------------------
-- Reconcile: now the inserts can actually land.
-- -----------------------------------------------------------------------------
do $$
declare
  r record;
  v_total int := 0;
begin
  for r in select distinct role_id from public.role_permissions loop
    v_total := v_total + iam.sync_role_from_legacy(r.role_id);
  end loop;
  raise notice '0029: reconciled % grant(s)', v_total;
end $$;


-- -----------------------------------------------------------------------------
-- Verification by round trip
--
-- Toggle a real permission on, assert the grant appears, toggle it back, assert
-- it disappears. This is the assertion 0027 and 0028 should have made: it tests
-- the transition rather than the resting state, so a constraint, a trigger that
-- does not fire, or an expansion rule that drifted all fail here.
-- -----------------------------------------------------------------------------
do $$
declare
  v_role   uuid;
  v_page   text;
  v_was    boolean;
  v_base   int;
  v_on     int;
  v_off    int;
begin
  -- A role that can view some page but not export it. If the fixture has none,
  -- say so rather than passing silently.
  select rp.role_id, rp.page_key, rp.can_export
    into v_role, v_page, v_was
    from public.role_permissions rp
    join iam.resources r on r.legacy_page_key = rp.page_key
   where rp.can_view and not rp.can_export
   order by rp.role_id, rp.page_key
   limit 1;

  if v_role is null then
    raise warning '0029: no (can_view, not can_export) row to round-trip against; sync is unproven here';
    return;
  end if;

  select count(*) into v_base from iam.role_grants where role_id = v_role;

  update public.role_permissions set can_export = true
   where role_id = v_role and page_key = v_page;
  select count(*) into v_on from iam.role_grants where role_id = v_role;

  update public.role_permissions set can_export = v_was
   where role_id = v_role and page_key = v_page;
  select count(*) into v_off from iam.role_grants where role_id = v_role;

  if v_on <= v_base then
    raise exception
      'legacy sync did not create a grant when one was ticked: % grants before, % after',
      v_base, v_on;
  end if;

  if v_off <> v_base then
    raise exception
      'legacy sync did not revoke on untick: % grants at rest, % after reverting',
      v_base, v_off;
  end if;

  raise notice '0029 round trip on role %/%: % -> % -> %, symmetric',
    v_role, v_page, v_base, v_on, v_off;
end $$;


-- The implied set and the stored set still match exactly, both directions.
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
    raise exception 'legacy sync disagrees with role_permissions: % missing, % orphaned',
      v_missing, v_extra;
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
