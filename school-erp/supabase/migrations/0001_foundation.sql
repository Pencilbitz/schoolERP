-- =============================================================================
-- 0001 — FOUNDATION: tenants, profiles, roles, permissions, RLS helpers.
--
-- Multi-tenancy contract for the whole ERP:
--   * every tenant table carries school_id
--   * every tenant table has RLS enabled
--   * reads/writes are gated by app.current_school_id() AND a page permission
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create extension if not exists "pgcrypto";
create extension if not exists btree_gist;

-- -----------------------------------------------------------------------------
-- Tenants
-- -----------------------------------------------------------------------------
create table if not exists public.schools (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  code          text not null unique,
  address       text,
  phone         text,
  email         text,
  board         text,
  logo_url      text,
  academic_year text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table public.schools is 'Tenant root. Every other tenant table references schools.id via school_id.';

-- -----------------------------------------------------------------------------
-- Roles & per-page permissions (defined before profiles so the FK resolves)
-- -----------------------------------------------------------------------------
create table if not exists public.roles (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  description text,
  is_system  boolean not null default false,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.role_permissions (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  role_id    uuid not null references public.roles(id) on delete cascade,
  page_key   text not null,
  can_view   boolean not null default false,
  can_edit   boolean not null default false,
  created_at timestamptz not null default now(),
  unique (role_id, page_key)
);

-- -----------------------------------------------------------------------------
-- Profiles — one row per auth user, carries the tenant binding
-- -----------------------------------------------------------------------------
create table if not exists public.profiles (
  id         uuid primary key references auth.users(id) on delete cascade,
  school_id  uuid references public.schools(id) on delete set null,
  role_id    uuid references public.roles(id) on delete set null,
  full_name  text,
  email      text,
  phone      text,
  avatar_url text,
  -- coarse role: super_admin | admin | staff | teacher | parent | student
  role       text not null default 'staff',
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_school on public.profiles(school_id);

-- Mirror new auth users into profiles.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
    coalesce(new.raw_user_meta_data ->> 'role', 'admin')
  )
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- -----------------------------------------------------------------------------
-- Tenancy helper functions
--
-- All are SECURITY DEFINER + STABLE so they can be referenced inside RLS
-- policies without recursing into the policies of the tables they read.
-- Call them as `(select public.current_school_id())` in policies so Postgres
-- evaluates them once per statement (InitPlan) instead of once per row.
-- -----------------------------------------------------------------------------
create or replace function public.current_school_id()
returns uuid language sql stable security definer set search_path = public as $$
  select school_id from public.profiles where id = auth.uid()
$$;

create or replace function public.current_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role from public.profiles where id = auth.uid()) = 'super_admin', false)
$$;

create or replace function public.is_school_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(
    (select role from public.profiles where id = auth.uid()) in ('admin', 'super_admin'),
    false)
$$;

-- Page-level authorization used by every tenant policy.
--   admins / super admins bypass;
--   everyone else needs an explicit grant on their role.
create or replace function public.can_access(p_page_key text, p_need_edit boolean default false)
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
        and (not p_need_edit or rp.can_edit)
    )
  end
$$;

grant execute on function public.current_school_id()          to authenticated;
grant execute on function public.current_role()               to authenticated;
grant execute on function public.is_super_admin()             to authenticated;
grant execute on function public.is_school_admin()            to authenticated;
grant execute on function public.can_access(text, boolean)    to authenticated;

-- Standard tenant policy generator. Applies the 4 CRUD policies to a table,
-- scoped to the caller's school and gated on a permission page key.
create or replace function public.apply_tenant_rls(p_table text, p_page_key text)
returns void language plpgsql as $$
begin
  execute format('alter table public.%I enable row level security', p_table);

  execute format('drop policy if exists %I on public.%I', p_table || '_select', p_table);
  execute format(
    'create policy %I on public.%I for select to authenticated
       using (school_id = (select public.current_school_id())
              and (select public.can_access(%L, false)))',
    p_table || '_select', p_table, p_page_key);

  execute format('drop policy if exists %I on public.%I', p_table || '_insert', p_table);
  execute format(
    'create policy %I on public.%I for insert to authenticated
       with check (school_id = (select public.current_school_id())
                   and (select public.can_access(%L, true)))',
    p_table || '_insert', p_table, p_page_key);

  execute format('drop policy if exists %I on public.%I', p_table || '_update', p_table);
  execute format(
    'create policy %I on public.%I for update to authenticated
       using (school_id = (select public.current_school_id())
              and (select public.can_access(%L, true)))
       with check (school_id = (select public.current_school_id())
                   and (select public.can_access(%L, true)))',
    p_table || '_update', p_table, p_page_key, p_page_key);

  execute format('drop policy if exists %I on public.%I', p_table || '_delete', p_table);
  execute format(
    'create policy %I on public.%I for delete to authenticated
       using (school_id = (select public.current_school_id())
              and (select public.can_access(%L, true)))',
    p_table || '_delete', p_table, p_page_key);
end $$;

-- Keep updated_at honest.
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists trg_schools_touch on public.schools;
create trigger trg_schools_touch before update on public.schools
  for each row execute function public.touch_updated_at();

drop trigger if exists trg_profiles_touch on public.profiles;
create trigger trg_profiles_touch before update on public.profiles
  for each row execute function public.touch_updated_at();

-- -----------------------------------------------------------------------------
-- RLS: schools & profiles (bootstrap tables — hand-written, not generated)
-- -----------------------------------------------------------------------------
alter table public.schools  enable row level security;
alter table public.profiles enable row level security;

drop policy if exists schools_read on public.schools;
create policy schools_read on public.schools for select to authenticated
  using (id = (select public.current_school_id()) or (select public.is_super_admin()));

drop policy if exists schools_insert on public.schools;
create policy schools_insert on public.schools for insert to authenticated
  with check (auth.uid() is not null);

drop policy if exists schools_update on public.schools;
create policy schools_update on public.schools for update to authenticated
  using (
    (id = (select public.current_school_id()) and (select public.is_school_admin()))
    or (select public.is_super_admin())
  );

drop policy if exists schools_delete on public.schools;
create policy schools_delete on public.schools for delete to authenticated
  using ((select public.is_super_admin()));

drop policy if exists profiles_read on public.profiles;
create policy profiles_read on public.profiles for select to authenticated
  using (
    id = auth.uid()
    or school_id = (select public.current_school_id())
    or (select public.is_super_admin())
  );

drop policy if exists profiles_insert on public.profiles;
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid() or (select public.is_school_admin()));

drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (
    id = auth.uid()
    or (school_id = (select public.current_school_id()) and (select public.is_school_admin()))
    or (select public.is_super_admin())
  );

select public.apply_tenant_rls('roles', 'roles');
select public.apply_tenant_rls('role_permissions', 'roles');

create index if not exists idx_roles_school     on public.roles(school_id);
create index if not exists idx_role_perms_role  on public.role_permissions(role_id);
create index if not exists idx_role_perms_lookup on public.role_permissions(role_id, page_key);

-- -----------------------------------------------------------------------------
-- Public login lookup — resolves a school code to its branding before sign-in.
-- SECURITY DEFINER so anon can read only these safe columns of active schools.
-- -----------------------------------------------------------------------------
drop function if exists public.school_by_code(text);
create or replace function public.school_by_code(p_code text)
returns table (
  id uuid, name text, code text, logo_url text,
  address text, phone text, email text, board text
)
language sql stable security definer set search_path = public as $$
  select s.id, s.name, s.code, s.logo_url, s.address, s.phone, s.email, s.board
  from public.schools s
  where upper(s.code) = upper(trim(p_code))
    and s.is_active
$$;
grant execute on function public.school_by_code(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Storage buckets
-- -----------------------------------------------------------------------------
insert into storage.buckets (id, name, public)
values ('logos', 'logos', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('admission-docs', 'admission-docs', true)
on conflict (id) do nothing;

insert into storage.buckets (id, name, public)
values ('staff-docs', 'staff-docs', true)
on conflict (id) do nothing;

do $$
declare b text;
begin
  foreach b in array array['logos', 'admission-docs', 'staff-docs'] loop
    execute format('drop policy if exists %I on storage.objects', b || '_read');
    execute format(
      'create policy %I on storage.objects for select using (bucket_id = %L)',
      b || '_read', b);

    execute format('drop policy if exists %I on storage.objects', b || '_insert');
    execute format(
      'create policy %I on storage.objects for insert to authenticated with check (bucket_id = %L)',
      b || '_insert', b);

    execute format('drop policy if exists %I on storage.objects', b || '_update');
    execute format(
      'create policy %I on storage.objects for update to authenticated using (bucket_id = %L)',
      b || '_update', b);

    execute format('drop policy if exists %I on storage.objects', b || '_delete');
    execute format(
      'create policy %I on storage.objects for delete to authenticated using (bucket_id = %L)',
      b || '_delete', b);
  end loop;
end $$;

notify pgrst, 'reload schema';
