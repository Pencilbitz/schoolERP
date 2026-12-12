-- =============================================================================
-- 0019 — IAM SPINE, PART 3: assignments, compiled permissions, iam.can().
--
-- Phase I-1 of docs/architecture/iam/18-data-model-and-delivery.md.
--
-- Still no behaviour change: nothing calls `iam.can()` yet except shadow mode,
-- which logs disagreements and uses the OLD answer. `can_access()` and
-- `can_do()` remain the only gates.
--
-- ── Why compile at all (ADR-I6) ─────────────────────────────────────────────
-- Resolving a deny-aware, subtree-inheriting, scope-bearing grant set costs a
-- join over the resource tree per check. RLS policies run that check PER ROW.
-- On a 2,000-row student list that is 2,000 tree walks. So the resolution runs
-- once, on write, into `iam.effective_permissions`, and every read is a primary
-- key lookup. The cost is staleness, bounded by recompiling synchronously on
-- every write path that could change an answer.
--
-- Synchronous, not queued, deliberately. §18.4 warns that a wrong trigger set
-- either leaves permissions stale (silent, dangerous) or locks the tenant on
-- every role edit (loud, survivable). I-1 takes the loud failure. The queue
-- moves in once the contract test has been green for a phase.
--
-- ── Resolution order, and one correction to ADR-I3 ──────────────────────────
--   1. deny by default
--   2. collect every grant from every role the user holds, valid now
--   3. expand each grant over the subtree it covers
--   4. most specific path wins        (a grant on students.list beats one on students)
--   5. at equal specificity, deny beats allow
--   6. among remaining allows, the WIDEST scope wins
--
-- Step 6 inverts what ADR-I3 says ("narrowest scope wins on ties"). Narrowest
-- is wrong: roles are additive, so giving someone an extra role would REDUCE
-- what they can see. A head of department who also holds the teacher role would
-- drop from `department` scope to `assigned` and lose sight of their own team.
-- Restriction is what `deny` is for — it already has precedence at step 5, so
-- narrowing on ties is both redundant and harmful. ADR-I3 should be amended;
-- flagged rather than silently followed.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- profiles.permission_version (ADR-I9).
--
-- Bumped on every recompile. I-4 puts it in the JWT and has middleware force a
-- silent refresh on mismatch, which is what turns "permission revoked" from a
-- thing that takes effect at next login into a thing that takes effect in
-- seconds. Added now so the column exists before anything depends on it.
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column if not exists permission_version integer not null default 1;

-- -----------------------------------------------------------------------------
-- iam.role_assignments — many-to-many, replacing the single profiles.role_id.
--
-- In I-1 this is a mirror: the app still writes `profiles.role_id`, and a
-- trigger keeps the assignment in step. I-2 makes assignments authoritative and
-- I-4 drops the column. Two role systems is a defect (risk R8); it is carried
-- for two phases so the cutover is reversible, and no longer.
-- -----------------------------------------------------------------------------
create table if not exists iam.role_assignments (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  profile_id   uuid not null references public.profiles(id) on delete cascade,
  role_id      uuid not null references public.roles(id) on delete cascade,

  valid_from   timestamptz,
  valid_to     timestamptz,

  -- Set when this assignment exists only because someone delegated it (I-2).
  delegated_by uuid references public.profiles(id),
  reason       text,

  origin       text not null default 'manual'
                 check (origin in ('manual','mirrored','template','system')),

  created_at   timestamptz not null default now(),
  created_by   uuid references public.profiles(id),
  updated_at   timestamptz not null default now(),

  constraint role_assignments_validity
    check (valid_to is null or valid_from is null or valid_to > valid_from)
);

create unique index if not exists uq_role_assignments_pair
  on iam.role_assignments (profile_id, role_id);
create index if not exists idx_role_assignments_role   on iam.role_assignments (role_id);
create index if not exists idx_role_assignments_school on iam.role_assignments (school_id);

drop trigger if exists trg_role_assignments_touch on iam.role_assignments;
create trigger trg_role_assignments_touch before update on iam.role_assignments
  for each row execute function iam.set_updated_at();

-- -----------------------------------------------------------------------------
-- iam.effective_permissions — the compiled snapshot.
--
-- Only allows are stored: denies are applied during compilation and then have
-- nothing left to say. `source` records how the row was derived so the "why can
-- this person do that?" screen (M4) has an answer that is not a re-derivation.
-- -----------------------------------------------------------------------------
create table if not exists iam.effective_permissions (
  profile_id    uuid not null references public.profiles(id) on delete cascade,
  resource_path text not null,
  action        text not null,
  scope         text not null,
  school_id     uuid,
  source        jsonb not null default '{}'::jsonb,
  compiled_at   timestamptz not null default now(),
  primary key (profile_id, resource_path, action)
);

create index if not exists idx_effperm_school on iam.effective_permissions (school_id);
create index if not exists idx_effperm_res    on iam.effective_permissions (resource_path, action);

comment on table iam.effective_permissions is
  'Compiled per-user permission snapshot (ADR-I6). Rebuilt synchronously by '
  'iam.compile_user() whenever a grant, assignment or role changes. Never '
  'written by hand — it is derived state.';

-- -----------------------------------------------------------------------------
-- The compiler.
-- -----------------------------------------------------------------------------
create or replace function iam.compile_user(p_profile_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school_id uuid;
  v_count     integer;
begin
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
  -- Expand every grant across the subtree it covers. A grant on
  -- `iam.employees` reaches `iam.employees.fields.salary`; a later deny on that
  -- leaf carves the hole back out at step 5.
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
  where effect = 'allow';

  get diagnostics v_count = row_count;

  update public.profiles
  set permission_version = permission_version + 1
  where id = p_profile_id;

  return v_count;
end $$;

-- Recompile everyone holding a role. Used by the grant triggers.
create or replace function iam.compile_role(p_role_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_profile uuid;
  v_users   integer := 0;
begin
  for v_profile in
    select profile_id from iam.role_assignments where role_id = p_role_id
  loop
    perform iam.compile_user(v_profile);
    v_users := v_users + 1;
  end loop;
  return v_users;
end $$;

create or replace function iam.compile_all()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_profile uuid;
  v_users   integer := 0;
begin
  for v_profile in select id from public.profiles loop
    perform iam.compile_user(v_profile);
    v_users := v_users + 1;
  end loop;
  return v_users;
end $$;

-- -----------------------------------------------------------------------------
-- The gates.
--
-- `iam.is_admin_bypass()` short-circuits exactly as `can_access()` does today.
-- That is what makes the shadow comparison come out clean; I-2 removes it and
-- gives School Admin a real `*` grant instead.
-- -----------------------------------------------------------------------------
create or replace function iam.can(p_path text, p_action text default 'view')
returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when iam.is_admin_bypass() then true
    else exists (
      select 1 from iam.effective_permissions ep
      where ep.profile_id    = (select auth.uid())
        and ep.resource_path = p_path
        and ep.action        = p_action
    )
  end
$$;

-- The scope the caller holds on a resource, or null if they hold nothing.
-- Read by the RLS predicates I-2 introduces.
create or replace function iam.scope_of(p_path text, p_action text default 'view')
returns text language sql stable security definer set search_path = '' as $$
  select case
    when iam.is_admin_bypass() then 'all'
    else (
      select ep.scope from iam.effective_permissions ep
      where ep.profile_id    = (select auth.uid())
        and ep.resource_path = p_path
        and ep.action        = p_action
    )
  end
$$;

grant execute on function iam.can(text, text)      to authenticated;
grant execute on function iam.scope_of(text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Public wrappers.
--
-- The `iam` schema is deliberately NOT exposed over the Data API — exposing it
-- would turn every identity table into a REST endpoint for the sake of two
-- calls. These two functions are the entire surface the application needs.
-- -----------------------------------------------------------------------------
create or replace function public.iam_can(p_path text, p_action text default 'view')
returns boolean language sql stable security definer set search_path = '' as $$
  select iam.can(p_path, p_action)
$$;

create or replace function public.iam_my_permissions()
returns table (resource_path text, action text, scope text)
language sql stable security definer set search_path = '' as $$
  select ep.resource_path, ep.action, ep.scope
  from iam.effective_permissions ep
  where ep.profile_id = (select auth.uid())
  order by ep.resource_path, ep.action
$$;

grant execute on function public.iam_can(text, text)    to authenticated;
grant execute on function public.iam_my_permissions()   to authenticated;

-- -----------------------------------------------------------------------------
-- Keeping assignments in step with profiles.role_id (I-1 only).
-- -----------------------------------------------------------------------------
create or replace function iam.sync_assignment_from_profile()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  -- Drop mirrored assignments that no longer match the profile's role.
  delete from iam.role_assignments
  where profile_id = new.id
    and origin = 'mirrored'
    and (new.role_id is null or role_id <> new.role_id);

  if new.role_id is not null then
    insert into iam.role_assignments
      (school_id, profile_id, role_id, origin, reason)
    values
      (new.school_id, new.id, new.role_id, 'mirrored',
       'Mirrored from profiles.role_id by migration 0019')
    on conflict (profile_id, role_id) do nothing;
  end if;

  perform iam.compile_user(new.id);
  return new;
end $$;

drop trigger if exists trg_profiles_sync_assignment on public.profiles;
create trigger trg_profiles_sync_assignment
  after insert or update of role_id, school_id on public.profiles
  for each row execute function iam.sync_assignment_from_profile();

-- -----------------------------------------------------------------------------
-- Recompile triggers.
--
-- Statement-level with transition tables, not row-level. The roles editor
-- writes every grant for a role in one statement; a row-level trigger would
-- recompile every member of that role once per checkbox — O(rows × members)
-- where O(members) will do.
-- -----------------------------------------------------------------------------
create or replace function iam.recompile_from_grants()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_role uuid;
begin
  for v_role in
    select role_id from changed_rows group by role_id
  loop
    perform iam.compile_role(v_role);
  end loop;
  return null;
end $$;

drop trigger if exists trg_role_grants_compile_ins on iam.role_grants;
create trigger trg_role_grants_compile_ins
  after insert on iam.role_grants
  referencing new table as changed_rows
  for each statement execute function iam.recompile_from_grants();

drop trigger if exists trg_role_grants_compile_upd on iam.role_grants;
create trigger trg_role_grants_compile_upd
  after update on iam.role_grants
  referencing new table as changed_rows
  for each statement execute function iam.recompile_from_grants();

drop trigger if exists trg_role_grants_compile_del on iam.role_grants;
create trigger trg_role_grants_compile_del
  after delete on iam.role_grants
  referencing old table as changed_rows
  for each statement execute function iam.recompile_from_grants();

create or replace function iam.recompile_from_assignments()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_profile uuid;
begin
  for v_profile in
    select profile_id from changed_rows group by profile_id
  loop
    perform iam.compile_user(v_profile);
  end loop;
  return null;
end $$;

drop trigger if exists trg_role_assignments_compile_ins on iam.role_assignments;
create trigger trg_role_assignments_compile_ins
  after insert on iam.role_assignments
  referencing new table as changed_rows
  for each statement execute function iam.recompile_from_assignments();

drop trigger if exists trg_role_assignments_compile_upd on iam.role_assignments;
create trigger trg_role_assignments_compile_upd
  after update on iam.role_assignments
  referencing new table as changed_rows
  for each statement execute function iam.recompile_from_assignments();

drop trigger if exists trg_role_assignments_compile_del on iam.role_assignments;
create trigger trg_role_assignments_compile_del
  after delete on iam.role_assignments
  referencing old table as changed_rows
  for each statement execute function iam.recompile_from_assignments();

-- -----------------------------------------------------------------------------
-- Backfill: mirror every existing profiles.role_id, then compile everyone.
-- -----------------------------------------------------------------------------
insert into iam.role_assignments (school_id, profile_id, role_id, origin, reason)
select p.school_id, p.id, p.role_id, 'mirrored',
       'Mirrored from profiles.role_id by migration 0019'
from public.profiles p
where p.role_id is not null
  and p.school_id is not null
on conflict (profile_id, role_id) do nothing;

select iam.compile_all();

-- -----------------------------------------------------------------------------
-- RLS.
-- -----------------------------------------------------------------------------
alter table iam.role_assignments      enable row level security;
alter table iam.effective_permissions enable row level security;

drop policy if exists role_assignments_select on iam.role_assignments;
create policy role_assignments_select on iam.role_assignments
  for select to authenticated
  using (
    school_id = (select iam.current_school_id())
    and (profile_id = (select auth.uid())
         or (select public.can_access('roles', false)))
  );

drop policy if exists role_assignments_write on iam.role_assignments;
create policy role_assignments_write on iam.role_assignments
  for all to authenticated
  using (school_id = (select iam.current_school_id())
         and (select public.can_access('roles', true)))
  with check (school_id = (select iam.current_school_id())
              and (select public.can_access('roles', true)));

-- You may always read your own compiled permissions — otherwise the session
-- could never discover what you may do (the bug 0016 fixed for role_permissions).
-- Reading anyone else's needs the roles grant.
drop policy if exists effective_permissions_select on iam.effective_permissions;
create policy effective_permissions_select on iam.effective_permissions
  for select to authenticated
  using (
    profile_id = (select auth.uid())
    or (school_id = (select iam.current_school_id())
        and (select public.can_access('roles', false)))
  );

-- Derived state: no write policy exists, so no write is permitted. The compiler
-- is security definer and bypasses this.
grant select on iam.effective_permissions to authenticated;
grant select, insert, update, delete on iam.role_assignments to authenticated;

-- -----------------------------------------------------------------------------
-- G5 contract support.
--
-- Returns, for every (role, legacy page, legacy action) the old matrix knows
-- about, what each engine answers. The contract test asserts the two columns
-- are equal on every row. Service role only — it reads across tenants.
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
    -- What can_do() would answer for a member of this role.
    coalesce(
      rp.can_view and case a.action
        when 'view'    then true
        when 'edit'    then rp.can_edit
        when 'approve' then rp.can_approve
        when 'export'  then rp.can_export
        when 'print'   then rp.can_print
        else false
      end, false),
    -- What the compiled model holds for that same role.
    exists (
      select 1 from iam.role_grants g
      where g.role_id = ro.id
        and g.resource_path = p.path
        and g.action = a.action
        and g.effect = 'allow'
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
-- Prove it now, at migration time, rather than waiting for CI.
-- -----------------------------------------------------------------------------
do $$
declare
  v_bad   bigint;
  v_rows  bigint;
  v_perms bigint;
begin
  select count(*) into v_bad
  from public.iam_contract_matrix()
  where legacy_says is distinct from iam_says;

  select count(*) into v_rows  from public.iam_contract_matrix();
  select count(*) into v_perms from iam.effective_permissions;

  if v_bad > 0 then
    raise exception
      'Contract mismatch: % of % (role, page, action) tuples disagree between '
      'can_do() and the compiled grants.', v_bad, v_rows;
  end if;

  raise notice
    '0019: % tuples agree; % compiled permission rows across % users.',
    v_rows, v_perms, (select count(*) from public.profiles);
end $$;

notify pgrst, 'reload schema';
