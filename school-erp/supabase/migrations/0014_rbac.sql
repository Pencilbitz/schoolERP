-- =============================================================================
-- 0014 — RBAC DEPTH: permission classes and permission groups.
--
-- Phase 0 backfill. 0001 shipped view/edit, which cannot express the three
-- grants a school actually argues about:
--   * approve — sign off an admission, a concession, a refund
--   * export  — pull a class list or fee ledger out of the system
--   * print   — generate a TC, a receipt, an ID card
--
-- A clerk who may edit an enquiry is not therefore allowed to export the whole
-- student database. These are separate columns, not implied by can_edit.
--
-- `can_access(page, need_edit)` from 0001 keeps working untouched — every
-- existing policy calls it — and `can_do(page, action)` extends it.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.role_permissions add column if not exists can_approve boolean not null default false;
alter table public.role_permissions add column if not exists can_export  boolean not null default false;
alter table public.role_permissions add column if not exists can_print   boolean not null default false;

comment on column public.role_permissions.can_approve is
  'Sign-off authority. Never implied by can_edit.';

-- -----------------------------------------------------------------------------
-- can_do — the general form. `can_access()` is the view/edit special case.
-- -----------------------------------------------------------------------------
create or replace function public.can_do(p_page_key text, p_action text default 'view')
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when public.is_school_admin() then true
    else exists (
      select 1
      from public.role_permissions rp
      join public.profiles p on p.role_id = rp.role_id
      where p.id = auth.uid()
        and rp.page_key = p_page_key
        and rp.can_view
        and case p_action
          when 'view'    then true
          when 'edit'    then rp.can_edit
          when 'approve' then rp.can_approve
          when 'export'  then rp.can_export
          when 'print'   then rp.can_print
          else false
        end
    )
  end
$$;

grant execute on function public.can_do(text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- Permission groups — reusable bundles ("Front Desk", "Exam Cell") that can be
-- applied to a role in one action instead of ticking forty checkboxes.
--
-- A group is a template: applying it copies its grants onto the role. The role
-- stays the authority, so editing a group later does not silently re-open
-- access on roles that were derived from it.
-- -----------------------------------------------------------------------------
create table if not exists public.permission_groups (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  description text,
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.permission_group_items (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  group_id    uuid not null references public.permission_groups(id) on delete cascade,
  page_key    text not null,
  can_view    boolean not null default false,
  can_edit    boolean not null default false,
  can_approve boolean not null default false,
  can_export  boolean not null default false,
  can_print   boolean not null default false,
  unique (group_id, page_key)
);

create index if not exists idx_permission_group_items_group
  on public.permission_group_items(group_id);

drop trigger if exists trg_permission_groups_touch on public.permission_groups;
create trigger trg_permission_groups_touch before update on public.permission_groups
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('permission_groups', 'roles');
select public.apply_tenant_rls('permission_group_items', 'roles');

-- -----------------------------------------------------------------------------
-- apply_permission_group — copy a group's grants onto a role.
--
-- Additive by default: existing grants on pages the group does not mention are
-- left alone. Pass p_replace to wipe the role first, which is what "reset this
-- role to the Front Desk template" means.
-- -----------------------------------------------------------------------------
create or replace function public.apply_permission_group(
  p_role_id  uuid,
  p_group_id uuid,
  p_replace  boolean default false
)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_count     integer;
begin
  if v_school_id is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('roles', true) then
    raise exception 'Not permitted to change roles';
  end if;

  if not exists (
    select 1 from public.roles where id = p_role_id and school_id = v_school_id
  ) then
    raise exception 'Role not found';
  end if;
  if not exists (
    select 1 from public.permission_groups where id = p_group_id and school_id = v_school_id
  ) then
    raise exception 'Permission group not found';
  end if;

  if p_replace then
    delete from public.role_permissions where role_id = p_role_id;
  end if;

  insert into public.role_permissions (
    school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
  )
  select
    v_school_id, p_role_id, i.page_key,
    i.can_view, i.can_edit, i.can_approve, i.can_export, i.can_print
  from public.permission_group_items i
  where i.group_id = p_group_id
  on conflict (role_id, page_key) do update set
    can_view    = excluded.can_view,
    can_edit    = excluded.can_edit,
    can_approve = excluded.can_approve,
    can_export  = excluded.can_export,
    can_print   = excluded.can_print;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.apply_permission_group(uuid, uuid, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- Existing system (Administrator) roles get the new classes on every page they
-- already hold, plus the pages introduced by this phase. Without this an
-- administrator would silently lose the ability to export or print.
-- -----------------------------------------------------------------------------
update public.role_permissions rp
set can_approve = true, can_export = true, can_print = true
from public.roles r
where r.id = rp.role_id and r.is_system;

insert into public.role_permissions (
  school_id, role_id, page_key, can_view, can_edit, can_approve, can_export, can_print
)
select r.school_id, r.id, k, true, true, true, true, true
from public.roles r
cross join unnest(array['audit_logs', 'integrations', 'subscription']) as k
where r.is_system
on conflict (role_id, page_key) do nothing;

notify pgrst, 'reload schema';
