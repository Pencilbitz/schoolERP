-- =============================================================================
-- 0091 — Inventory joins the permission engine.
--
-- G5 (contract-permissions.mjs) has been failing on one page key since the
-- inventory module shipped, and the failure is real rather than cosmetic:
--
--     2. Legacy page → resource mapping
--        ✗ every page key is mapped on both sides (23 ts / 22 db)
--            only in ts: inventory
--     4. End-to-end per role
--        ✗ admin@demo.school  inventory.view: legacy=true ts=false   (×5 actions)
--
-- Inventory (0075/0076) was wired straight into the legacy `can()` path and
-- never went through the ADR-I7 migration, so `iam.resources` has no node for
-- it. `src/lib/auth/iam.ts` says so in a comment and points at this migration
-- as the fix.
--
-- ── Why this matters more than a red tick ──────────────────────────────────
-- The two engines are supposed to answer identically before the `rls_rollout`
-- flag is flipped, and the shadow log is supposed to be empty for seven days
-- before any tenant is cut over. A page the new engine has never heard of
-- answers "no" to everything. Flip the flag with this outstanding and every
-- user — administrators included — silently loses the entire inventory module
-- on a day nothing appears to have changed.
--
-- ── Why a depth-0 `page` and not a module with children ────────────────────
-- `dashboard` is the precedent: a top-level node that is itself a page, with
-- its own `legacy_page_key`. Inventory has one grant in `role_permissions`
-- covering nine screens (items, categories, stores, kits, recipes, opening
-- stock…), so a module node with nine children would invent a granularity the
-- legacy side cannot express and the roles editor cannot set. When inventory
-- is genuinely broken up, that is the migration that adds the children —
-- pretending now would be modelling a permission nobody can grant.
--
-- This also keeps `RESOURCE_FOR_PAGE.inventory = 'inventory'` correct as it
-- already stands, so no TypeScript changes and no second place to drift.
--
-- ── BEHAVIOUR CHANGE: none, today ──────────────────────────────────────────
-- The rollout flag is off for every tenant, so `iam.can()` is not consulted by
-- any policy. This changes what the IAM engine WOULD answer, and G5 is what
-- proves it now answers what the legacy engine already does — which is exactly
-- the point of doing it while the flag is still off.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The node                                                                */
/* -------------------------------------------------------------------------- */

-- Sorted between Fees (50) and Communication (60): inventory is an operations
-- module and belongs beside the other things a school counts.
-- `parent_path` and `depth` are generated from `path`, so they are absent here
-- rather than set to the null/0 a top-level node happens to have.
insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('inventory', 'Inventory', 'Store, items, kits and opening stock', 'page', 'inventory',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   55, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      allowed_actions = excluded.allowed_actions,
      is_active       = true;

/* -------------------------------------------------------------------------- */
/* 2. Expand what roles already hold                                          */
/* -------------------------------------------------------------------------- */

/**
 * 0018's expansion, scoped to this one page.
 *
 * Deliberately NOT a re-run of 0018 itself: that deletes every `migrated` row
 * and rebuilds the lot, and this repo has already lost a hand-corrected policy
 * once to a generator re-run (0016, caught by G5). Narrow beats re-run.
 */
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select
  rp.school_id, rp.role_id, r.path, x.action, 'allow', 'all', 'migrated',
  'Expanded from role_permissions.' || x.source_column || ' by migration 0091'
from public.role_permissions rp
join iam.resources r on r.legacy_page_key = rp.page_key
cross join lateral (
  values
    ('view',    'can_view',    rp.can_view),
    ('create',  'can_edit',    rp.can_edit),
    ('edit',    'can_edit',    rp.can_edit),
    ('delete',  'can_edit',    rp.can_edit),
    ('approve', 'can_approve', rp.can_approve),
    ('reject',  'can_approve', rp.can_approve),
    ('export',  'can_export',  rp.can_export),
    ('print',   'can_print',   rp.can_print)
) as x(action, source_column, granted)
where rp.page_key = 'inventory'
  and rp.can_view              -- every action requires view, exactly as can() does
  and x.granted
on conflict (role_id, resource_path, action) do nothing;

/* -------------------------------------------------------------------------- */
/* 3. And what the administrators' bypass was giving them                     */
/* -------------------------------------------------------------------------- */

/**
 * 0031's admin seeding, scoped to this one resource.
 *
 * Without it an administrator holds nothing on inventory the moment the
 * short-circuit goes — which is the precise shape of the G5 failure this
 * migration exists to clear. `origin = 'system'` so the legacy sync, which only
 * ever deletes rows it owns, cannot revoke it when somebody edits a role.
 */
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, 'inventory', a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.actions a
on conflict (role_id, resource_path, action) do nothing;

/* -------------------------------------------------------------------------- */
/* 4. Recompile                                                               */
/* -------------------------------------------------------------------------- */

-- Grants are the source; `iam.effective_permissions` is the snapshot every
-- read actually consults. A grant that is never compiled changes nothing.
select iam.compile_all();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_missing text;
  v_admins  int;
  v_ungranted int;
begin
  -- The node exists and carries the key the TS map points at.
  if not exists (
    select 1 from iam.resources
     where path = 'inventory' and legacy_page_key = 'inventory' and is_active
  ) then
    raise exception '0091: the inventory resource was not created';
  end if;

  -- Every legacy page key now has a home. This is G5 check 2, run here so the
  -- migration cannot claim success while the guard would still fail.
  select string_agg(distinct rp.page_key, ', ')
    into v_missing
    from public.role_permissions rp
    left join iam.resources r on r.legacy_page_key = rp.page_key
   where r.path is null;

  if v_missing is not null then
    raise exception '0091: page key(s) still unmapped to any resource: %', v_missing;
  end if;

  -- Every administrator role holds all twelve actions on inventory.
  select count(*) into v_admins
    from public.roles ro
    join public.profiles p on p.role_id = ro.id and p.role = 'admin';

  if v_admins > 0 then
    select count(*) into v_ungranted
      from public.roles ro
     where exists (
             select 1 from public.profiles p
              where p.role_id = ro.id and p.role = 'admin')
       and not exists (
             select 1 from iam.role_grants g
              where g.role_id = ro.id and g.resource_path = 'inventory');

    if v_ungranted > 0 then
      raise exception '0091: % administrator role(s) hold nothing on inventory', v_ungranted;
    end if;
  end if;

  -- A role that can see inventory in the legacy table can see it in the new
  -- engine. This is the disagreement G5 check 4 reports, asserted directly.
  if exists (
    select 1
      from public.role_permissions rp
     where rp.page_key = 'inventory' and rp.can_view
       and not exists (
         select 1 from iam.role_grants g
          where g.role_id = rp.role_id
            and g.resource_path = 'inventory'
            and g.action = 'view'
            and g.effect = 'allow')
  ) then
    raise exception '0091: a role can view inventory in the legacy table but not in IAM';
  end if;

  raise notice '0091: inventory is in the permission engine';
end $$;

notify pgrst, 'reload schema';
