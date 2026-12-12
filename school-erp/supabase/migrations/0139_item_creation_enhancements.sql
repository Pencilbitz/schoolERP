-- 0097_item_creation_enhancements.sql

-- 1. inventory_grades
create table if not exists public.inventory_grades (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  status      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (school_id, name)
);

create trigger trg_inventory_grades_touch before update on public.inventory_grades
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_grades', 'inventory');

-- 2. inventory_tax_rates
create table if not exists public.inventory_tax_rates (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  name        text not null,
  percentage  numeric not null,
  status      boolean not null default true,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (school_id, name)
);

create trigger trg_inventory_tax_rates_touch before update on public.inventory_tax_rates
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_tax_rates', 'inventory');

-- 3. Modify inventory_items
alter table public.inventory_items 
add column if not exists asset_type text check (asset_type in ('saleable', 'fixed', 'consumable')),
add column if not exists grade_id uuid references public.inventory_grades(id) on delete set null,
add column if not exists selling_price numeric,
add column if not exists tax_applicable boolean not null default false,
add column if not exists tax_rate_id uuid references public.inventory_tax_rates(id) on delete set null,
add column if not exists autonumber_enabled boolean not null default false,
add column if not exists autonumber_prefix text,
add column if not exists autonumber_variable text,
add column if not exists autonumber_suffix text,
add column if not exists allow_zero_stock_transaction boolean not null default false;

-- 4. inventory_item_variants
create table if not exists public.inventory_item_variants (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  item_id         uuid not null references public.inventory_items(id) on delete cascade,
  variant_name    text not null,
  sku             text not null,
  attribute_name  text not null,
  attribute_value text not null,
  price           numeric not null,
  stock           int not null default 0,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (school_id, sku)
);

create trigger trg_inventory_item_variants_touch before update on public.inventory_item_variants
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_item_variants', 'inventory');

-- 5. inventory_item_tags
create table if not exists public.inventory_item_tags (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  item_id     uuid not null references public.inventory_items(id) on delete cascade,
  tag         text not null,
  created_at  timestamptz not null default now(),
  unique (item_id, tag)
);

select public.apply_tenant_rls('inventory_item_tags', 'inventory');
