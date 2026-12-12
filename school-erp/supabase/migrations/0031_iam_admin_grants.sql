-- =============================================================================
-- 0031_iam_admin_grants.sql — IAM phase I-2: the school-admin bypass goes away
--
-- §21.11 of 04-permission-engine.md: "the existing isAdminRole() bypass is
-- removed in I-2. Until then it is documented as an intentional temporary hole,
-- not forgotten."
--
-- iam.can() currently short-circuits on profiles.role in ('admin',
-- 'super_admin'), exactly as can_access() does. That was correct for I-1 — it
-- made the cutover bit-identical — but it means the tenant's most powerful
-- users are the ones the permission engine never actually evaluates. Every
-- guard, every scope, every deny is untested against the accounts that can do
-- the most damage, and "the administrator can see everything" stops being a
-- grant anyone can review and becomes a hard-coded string comparison.
--
-- Removing it is not a one-line change, because the bypass is currently load
-- bearing. The demo tenant's Administrator role holds:
--
--     16 pages · view 16 · edit 16 · approve 0 · export 0 · print 0
--
-- Sixteen of twenty-one pages, and not a single approve, export or print grant.
-- Drop the short-circuit without seeding first and every administrator loses
-- five pages outright and the ability to approve, export or print anything —
-- on the day the rollout flag is flipped, silently, with no error to attribute
-- it to. So: grant first, then remove.
--
-- WHAT REMAINS. `super_admin` keeps its short-circuit, and that is deliberate
-- rather than an oversight. §21.10 is explicit that a platform operator is not
-- a wildcard in the tenant engine and reaches tenant data only through audited
-- impersonation (ADR-I12) — but impersonation is I-4 work and does not exist
-- yet. Removing the platform bypass today would lock the console plane out of
-- every tenant with nothing to replace it. It is narrowed, renamed to say what
-- it actually is, and scheduled.
--
-- BEHAVIOUR CHANGE: none. The rollout flag is off for every tenant, so
-- iam.can() is not consulted by any policy yet. This changes what the IAM
-- engine WOULD answer, and G5 proves it now answers the same thing the legacy
-- engine does — which is the whole point of doing it while the flag is off.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Grant the administrators what the bypass was giving them
--
-- One grant per (admin role × depth-0 resource × action). The compile expands
-- each across its subtree and drops actions the resource does not declare, so
-- twelve actions on eight roots becomes precisely the set each node allows.
--
-- Scope `school`, not `all`: an administrator's authority stops at their
-- tenant. `all` is the platform plane and no tenant role should hold it.
--
-- origin `system` matters. The legacy sync (0027-0029) only ever deletes rows
-- it owns — origin `migrated` or `legacy_sync` — so these survive a role edit,
-- which is what stops an administrator from accidentally revoking their own
-- access by unticking a checkbox.
-- -----------------------------------------------------------------------------
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, r.path, a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.resources r
cross join iam.actions a
where r.depth = 0
on conflict (role_id, resource_path, action) do nothing;

-- An administrator with no role has nothing to attach the grants to, and would
-- lose everything the moment the bypass goes. A warning rather than an
-- exception: it is a data problem in the tenant, not a fault in this migration,
-- and failing the deploy would not fix it.
do $$
declare
  v_orphans text[];
begin
  select coalesce(array_agg(p.email order by p.email), '{}')
    into v_orphans
    from public.profiles p
   where p.role = 'admin' and p.role_id is null;

  if array_length(v_orphans, 1) > 0 then
    raise warning
      'administrator account(s) with no role, which will hold NO permissions once '
      'the rollout flag is flipped: %', array_to_string(v_orphans, ', ');
  end if;
end $$;


-- -----------------------------------------------------------------------------
-- 2. Narrow the short-circuit to what it now is
-- -----------------------------------------------------------------------------
create or replace function iam.is_platform_operator()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select role from public.profiles where id = (select auth.uid())) = 'super_admin',
    false)
$$;

comment on function iam.is_platform_operator() is
  'The last short-circuit in the engine. §21.10 says a platform operator is not '
  'a wildcard in the tenant model and should reach tenant data only through '
  'audited impersonation (ADR-I12) — which is I-4 work. Until it exists, '
  'removing this would lock the console plane out of every tenant with nothing '
  'to replace it. Scheduled for removal with impersonation, not before.';

grant execute on function iam.is_platform_operator() to authenticated;

-- Kept as a deprecated alias so nothing referencing it breaks mid-phase. It no
-- longer covers school administrators — that is the change.
create or replace function iam.is_admin_bypass()
returns boolean language sql stable security definer set search_path = '' as $$
  select iam.is_platform_operator()
$$;

comment on function iam.is_admin_bypass() is
  'DEPRECATED alias for iam.is_platform_operator(). School administrators are '
  'no longer covered: they hold real grants as of 0031. Removed in I-4.';

create or replace function iam.can(p_path text, p_action text default 'view')
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when iam.is_platform_operator() then true
    else exists (
      select 1 from iam.effective_permissions ep
      where ep.profile_id    = (select auth.uid())
        and ep.resource_path = p_path
        and ep.action        = p_action
    )
  end
$$;

create or replace function iam.scope_of(p_path text, p_action text default 'view')
returns text language sql stable security definer set search_path = '' as $$
  select case
    when iam.is_platform_operator() then 'all'
    else (
      select ep.scope from iam.effective_permissions ep
      where ep.profile_id    = (select auth.uid())
        and ep.resource_path = p_path
        and ep.action        = p_action
    )
  end
$$;


-- -----------------------------------------------------------------------------
-- 3. Teach the contract matrix what it is actually asserting
--
-- G5 check 3 exists to prove ONE thing: that 0018's expansion of
-- role_permissions is faithful. It compared the legacy matrix against every
-- grant a role holds, which was the same set until this migration — and would
-- now report 420 disagreements for the honest reason that administrators hold
-- grants the legacy matrix never described.
--
-- Restricting `iam_says` to the rows the expansion owns keeps the check
-- meaningful and stops it from mistaking a deliberate addition for drift.
-- -----------------------------------------------------------------------------
create or replace function public.iam_contract_matrix()
returns table (
  school_id   uuid,
  role_id     uuid,
  role_name   text,
  page_key    text,
  action      text,
  legacy_says boolean,
  iam_says    boolean
)
language sql stable security definer set search_path = '' as $$
  with pages as (
    select r.legacy_page_key as page_key, r.path
    from iam.resources r
    where r.legacy_page_key is not null
  ),
  acts(action, legacy_col) as (values
    ('view','can_view'), ('edit','can_edit'), ('approve','can_approve'),
    ('export','can_export'), ('print','can_print')
  )
  select
    ro.school_id,
    ro.id,
    ro.name,
    p.page_key,
    a.action,
    coalesce(
      rp.can_view and case a.action
        when 'view'    then true
        when 'edit'    then rp.can_edit
        when 'approve' then rp.can_approve
        when 'export'  then rp.can_export
        when 'print'   then rp.can_print
        else false
      end, false),
    exists (
      select 1 from iam.role_grants g
      where g.role_id = ro.id
        and g.resource_path = p.path
        and g.action = a.action
        and g.effect = 'allow'
        -- Only what the legacy expansion owns. `system` grants (0031's admin
        -- wildcards) and `manual` ones are deliberate additions, not drift.
        and g.origin in ('migrated', 'legacy_sync')
    )
  from public.roles ro
  cross join pages p
  cross join acts a
  left join public.role_permissions rp
    on rp.role_id = ro.id and rp.page_key = p.page_key
$$;

revoke execute on function public.iam_contract_matrix() from authenticated, anon;
grant execute on function public.iam_contract_matrix() to service_role;


-- -----------------------------------------------------------------------------
-- 4. Recompile, then prove the administrators did not lose anything
-- -----------------------------------------------------------------------------
select iam.compile_all();

-- 4a. The expansion is still faithful.
do $$
declare v_bad bigint; v_rows bigint;
begin
  select count(*) filter (where legacy_says is distinct from iam_says), count(*)
    into v_bad, v_rows
    from public.iam_contract_matrix();
  if v_bad > 0 then
    raise exception 'contract mismatch: % of % tuples disagree', v_bad, v_rows;
  end if;
  raise notice '0031: % contract tuples agree', v_rows;
end $$;

-- 4b. THE assertion of this migration. For every administrator and every
-- (legacy page, legacy action) the old engine would have allowed — which is all
-- of them, since can_access() returns true for admins unconditionally — the
-- compiled model must now say yes on its own, with no short-circuit.
--
-- This is checked against iam.effective_permissions rather than through
-- iam.can(), because iam.can() would answer from the platform short-circuit for
-- a super_admin and prove nothing.
do $$
declare
  v_missing text[];
begin
  select coalesce(array_agg(distinct p.email || ' ' || r.path || '.' || a.action
                            order by p.email || ' ' || r.path || '.' || a.action), '{}')
    into v_missing
    from public.profiles p
    cross join iam.resources r
    cross join (values ('view'),('edit'),('approve'),('export'),('print')) as a(action)
   where p.role = 'admin'
     and p.role_id is not null
     and r.legacy_page_key is not null
     and not exists (
       select 1 from iam.effective_permissions ep
        where ep.profile_id = p.id
          and ep.resource_path = r.path
          and ep.action = a.action);

  if array_length(v_missing, 1) > 0 then
    raise exception
      'removing the admin short-circuit would strip these (admin, resource, action) '
      'combinations: %', array_to_string(v_missing[1:20], ', ');
  end if;
end $$;

-- 4c. No tenant role may hold platform scope.
do $$
declare v_bad int;
begin
  select count(*) into v_bad
    from iam.role_grants g
   where g.origin = 'system' and g.scope = 'all';
  if v_bad > 0 then
    raise exception '% system grant(s) hold scope `all`; a tenant role stops at `school`', v_bad;
  end if;
end $$;

-- 4d. Still off.
do $$
declare v_on int;
begin
  select count(*) into v_on from iam.rls_rollout where enabled;
  if v_on > 0 then
    raise exception 'I-2 must deploy with every tenant on the legacy path; % enabled', v_on;
  end if;
end $$;

notify pgrst, 'reload schema';
