-- =============================================================================
-- 0018 — IAM SPINE, PART 2: the single grant table, and the migration into it.
--
-- Phase I-1 of docs/architecture/iam/18-data-model-and-delivery.md.
--
-- This migration converts the page × action matrix into grant rows. It changes
-- NO behaviour: `can_access()` and `can_do()` still read `role_permissions`,
-- which is left untouched and authoritative. `iam.role_grants` is written and
-- kept in step, and 0019's shadow mode proves the two agree before anything
-- switches over.
--
-- ── Deviation from the delivery plan, stated on purpose ─────────────────────
-- §18.4 has this migration move `public.roles` into the `iam` schema behind a
-- compatibility view. That move is DEFERRED to I-2. Moving the table means a
-- `security_invoker` view standing in for a table that eight RLS policies, two
-- foreign keys and every PostgREST call already reference — real risk, for no
-- I-1 benefit, since nothing in this phase reads roles from `iam`. I-2 does the
-- role catalogue work anyway and is the right place to carry the move.
-- What I-1 actually needs from roles is a stable `code`, which is added here.
--
-- ── How the old matrix maps onto grants ─────────────────────────────────────
--   can_view    → view
--   can_edit    → create, edit, delete    (today `can_access(page, true)` gates
--                                          all three; splitting them is I-2's
--                                          job, not a silent change here)
--   can_approve → approve, reject         (the old model had no reject; the UI
--                                          rejects through the approve grant)
--   can_export  → export
--   can_print   → print
--   import · share · configure · invoke   → not granted; no equivalent existed
--
-- Every grant lands with scope `all`, because that is the truth about the
-- system today: there is no row-level scope, and a teacher with the students
-- page sees every student in the school. Encoding that faithfully is the point
-- — I-2 narrows it, and the narrowing is then a visible, reviewable diff rather
-- than a behaviour that was quietly assumed.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- roles: a stable code.
--
-- `name` is user-editable, so it cannot be what a template or a seed references.
-- Backfilled by slugifying the existing name; unique per tenant.
-- -----------------------------------------------------------------------------
alter table public.roles add column if not exists code text;

update public.roles
set code = regexp_replace(lower(trim(name)), '[^a-z0-9]+', '_', 'g')
where code is null;

-- Names are unique per tenant already, but slugification can collide
-- ("Front Desk" and "Front-Desk"). Disambiguate rather than fail.
with dupes as (
  select id, code,
         row_number() over (partition by school_id, code order by created_at, id) as rn
  from public.roles
)
update public.roles r
set code = d.code || '_' || d.rn
from dupes d
where r.id = d.id and d.rn > 1;

alter table public.roles alter column code set not null;

create unique index if not exists uq_roles_school_code
  on public.roles (school_id, code);

comment on column public.roles.code is
  'Stable key. Unlike `name` this is not user-editable, so role templates, '
  'seeds and grants can reference it across tenants.';

-- -----------------------------------------------------------------------------
-- iam.role_grants — the single grant table.
--
-- One row shape carries what the brief lists as eight separate features:
--   subject  = role_id            (user_grants and delegations arrive in I-2/I-4)
--   resource = resource_path      (menu, page, section, field, button, report…)
--   action   = one of the 12
--   scope    = which rows
--   effect   = allow | deny       (deny beats allow — ADR-I3)
--   validity = valid_from/valid_to
-- -----------------------------------------------------------------------------
create table if not exists iam.role_grants (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  role_id       uuid not null references public.roles(id) on delete cascade,
  resource_path text not null references iam.resources(path) on update cascade,
  action        text not null references iam.actions(action),
  effect        text not null default 'allow' check (effect in ('allow','deny')),
  scope         text not null default 'own' references iam.scopes(scope),

  valid_from    timestamptz,
  valid_to      timestamptz,

  -- Provenance. `origin` distinguishes a grant a human ticked from one this
  -- migration derived, which is what makes the I-2 review tractable: you can
  -- ask "what did we inherit?" separately from "what did someone choose?".
  origin        text not null default 'manual'
                  check (origin in ('manual','migrated','template','system')),
  reason        text,

  created_at    timestamptz not null default now(),
  created_by    uuid references public.profiles(id),
  updated_at    timestamptz not null default now(),
  updated_by    uuid references public.profiles(id),

  constraint role_grants_validity check (valid_to is null or valid_from is null
                                         or valid_to > valid_from)
);

-- One (role, resource, action) pair holds one verdict. A role that both allows
-- and denies the same thing is a contradiction, not a policy; the deny/allow
-- interaction that matters is *between* subjects (role vs user grant vs
-- delegation), which I-2 introduces.
create unique index if not exists uq_role_grants_triple
  on iam.role_grants (role_id, resource_path, action);

create index if not exists idx_role_grants_school on iam.role_grants (school_id);
create index if not exists idx_role_grants_role   on iam.role_grants (role_id);
create index if not exists idx_role_grants_res    on iam.role_grants (resource_path, action);
create index if not exists idx_role_grants_deny   on iam.role_grants (role_id)
  where effect = 'deny';

drop trigger if exists trg_role_grants_touch on iam.role_grants;
create trigger trg_role_grants_touch before update on iam.role_grants
  for each row execute function iam.set_updated_at();

comment on table iam.role_grants is
  'grant = (subject, resource, action, scope, effect, validity). The one row '
  'shape that replaces menu/page/field/button/widget/report/API permission '
  'tables. See docs/architecture/iam/04-permission-engine.md.';

-- -----------------------------------------------------------------------------
-- Guard: every page key in use must have a resource node.
--
-- Runs BEFORE the expansion. A missing node would silently drop a role's grant
-- on that page — a permission that vanishes is the worst possible outcome of a
-- permission migration, and it would not be noticed until a user was denied.
-- -----------------------------------------------------------------------------
do $$
declare v_missing text;
begin
  select string_agg(distinct rp.page_key, ', ') into v_missing
  from public.role_permissions rp
  where not exists (
    select 1 from iam.resources r where r.legacy_page_key = rp.page_key
  );

  if v_missing is not null then
    raise exception
      'role_permissions references page keys with no resource node: %. '
      'Add them to the 0017 seed before migrating grants.', v_missing;
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- The expansion.
--
-- Re-runnable: `origin = 'migrated'` rows are rebuilt from scratch, manual ones
-- are left alone. That matters because this migration will be re-run against
-- tenants created after it first shipped.
-- -----------------------------------------------------------------------------
delete from iam.role_grants where origin = 'migrated';

insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select
  rp.school_id,
  rp.role_id,
  r.path,
  x.action,
  'allow',
  'all',              -- the honest translation: no row-level scope exists today
  'migrated',
  'Expanded from role_permissions.' || x.source_column || ' by migration 0018'
from public.role_permissions rp
join iam.resources r on r.legacy_page_key = rp.page_key
cross join lateral (
  values
    ('view',      'can_view',    rp.can_view),
    ('create',    'can_edit',    rp.can_edit),
    ('edit',      'can_edit',    rp.can_edit),
    ('delete',    'can_edit',    rp.can_edit),
    ('approve',   'can_approve', rp.can_approve),
    ('reject',    'can_approve', rp.can_approve),
    ('export',    'can_export',  rp.can_export),
    ('print',     'can_print',   rp.can_print)
) as x(action, source_column, granted)
where rp.can_view          -- every action requires view, exactly as `can()` does
  and x.granted
on conflict (role_id, resource_path, action) do nothing;

-- -----------------------------------------------------------------------------
-- Verify the expansion reproduced the source exactly.
--
-- Counts what the old matrix says should exist and compares. A mismatch fails
-- the migration rather than leaving a half-migrated permission system behind.
-- -----------------------------------------------------------------------------
do $$
declare
  v_expected bigint;
  v_actual   bigint;
begin
  select count(*) into v_expected
  from public.role_permissions rp
  join iam.resources r on r.legacy_page_key = rp.page_key
  cross join lateral (values
    (rp.can_view), (rp.can_edit), (rp.can_edit), (rp.can_edit),
    (rp.can_approve), (rp.can_approve), (rp.can_export), (rp.can_print)
  ) as x(granted)
  where rp.can_view and x.granted;

  select count(*) into v_actual
  from iam.role_grants where origin = 'migrated';

  if v_expected <> v_actual then
    raise exception
      'Grant expansion mismatch: expected % rows from role_permissions, wrote %.',
      v_expected, v_actual;
  end if;

  raise notice '0018: expanded % role_permissions rows into % grants',
    (select count(*) from public.role_permissions where can_view), v_actual;
end $$;

-- -----------------------------------------------------------------------------
-- RLS.
--
-- Mirrors the shape 0016 established for `role_permissions`: reading your OWN
-- role's grants needs no permission, or `getSession()` could never discover
-- what you may do. Reading anyone else's, and writing any of them, needs the
-- `roles` grant.
-- -----------------------------------------------------------------------------
alter table iam.role_grants enable row level security;

drop policy if exists role_grants_select on iam.role_grants;
create policy role_grants_select on iam.role_grants
  for select to authenticated
  using (
    school_id = (select iam.current_school_id())
    and (
      role_id = (select public.current_role_id())
      or (select public.can_access('roles', false))
    )
  );

drop policy if exists role_grants_write on iam.role_grants;
create policy role_grants_write on iam.role_grants
  for all to authenticated
  using (
    school_id = (select iam.current_school_id())
    and (select public.can_access('roles', true))
  )
  with check (
    school_id = (select iam.current_school_id())
    and (select public.can_access('roles', true))
  );

grant select, insert, update, delete on iam.role_grants to authenticated;

notify pgrst, 'reload schema';
