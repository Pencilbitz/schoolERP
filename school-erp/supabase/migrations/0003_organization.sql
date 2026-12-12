-- =============================================================================
-- 0003 — ORGANIZATION: departments, designations, custom field definitions.
-- =============================================================================

create table if not exists public.departments (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  name       text not null,
  created_at timestamptz not null default now(),
  unique (school_id, name)
);

create table if not exists public.designations (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,
  name          text not null,
  created_at    timestamptz not null default now(),
  unique (department_id, name)
);

-- -----------------------------------------------------------------------------
-- Custom fields: schools extend the student / staff / admission forms without
-- a migration. Values live in the owning row's `custom_fields` JSONB, keyed by
-- field_key.
-- -----------------------------------------------------------------------------
create table if not exists public.custom_field_definitions (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  entity_type text not null check (entity_type in ('student', 'staff', 'admission')),
  field_key   text not null,
  label       text not null,
  field_type  text not null
    check (field_type in ('text', 'multiline', 'number', 'date', 'dropdown', 'boolean')),
  options     jsonb not null default '[]'::jsonb,
  is_required boolean not null default false,
  sort_order  int not null default 0,
  is_active   boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (school_id, entity_type, field_key)
);

-- A dropdown must define its options.
alter table public.custom_field_definitions
  drop constraint if exists custom_field_definitions_options_check;
alter table public.custom_field_definitions
  add constraint custom_field_definitions_options_check
  check (field_type <> 'dropdown' or jsonb_array_length(options) > 0);

-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('departments',              'departments');
select public.apply_tenant_rls('designations',             'departments');
select public.apply_tenant_rls('custom_field_definitions', 'settings');

create index if not exists idx_departments_school on public.departments(school_id);
create index if not exists idx_designations_dept  on public.designations(department_id);
create index if not exists idx_cfd_school_entity
  on public.custom_field_definitions(school_id, entity_type, sort_order);

notify pgrst, 'reload schema';
