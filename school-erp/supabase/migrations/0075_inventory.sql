-- =============================================================================
-- 0075 — INVENTORY MODULE: Day 1 foundation tables.
--
-- Categories, sub-categories, items, stores, store-category links and
-- item-store mappings (including opening stock).
--
-- Every table carries school_id and is gated by the 'inventory' page key
-- through the standard apply_tenant_rls helper.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. inventory_categories
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_categories (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  code           text not null,
  name           text not null,
  category_type  text not null default 'consumable'
                   check (category_type in ('consumable', 'non_consumable', 'fixed_asset', 'perishable')),
  description    text,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_categories is
  'Top-level grouping for inventory items — consumable, non-consumable, fixed asset or perishable.';

create index if not exists idx_inventory_categories_school
  on public.inventory_categories(school_id);

drop trigger if exists trg_inventory_categories_touch on public.inventory_categories;
create trigger trg_inventory_categories_touch before update on public.inventory_categories
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_categories', 'inventory');

-- ---------------------------------------------------------------------------
-- 2. inventory_sub_categories
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_sub_categories (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  category_id         uuid not null references public.inventory_categories(id) on delete cascade,
  code                text not null,
  name                text not null,
  default_reorder_level int,
  default_reorder_qty   int,
  is_active           boolean not null default true,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_sub_categories is
  'Second-level grouping under a category. Carries default reorder thresholds.';

create index if not exists idx_inventory_sub_categories_school
  on public.inventory_sub_categories(school_id);
create index if not exists idx_inventory_sub_categories_category
  on public.inventory_sub_categories(category_id);

drop trigger if exists trg_inventory_sub_categories_touch on public.inventory_sub_categories;
create trigger trg_inventory_sub_categories_touch before update on public.inventory_sub_categories
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_sub_categories', 'inventory');

-- ---------------------------------------------------------------------------
-- 3. inventory_items
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_items (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  category_id       uuid not null references public.inventory_categories(id) on delete restrict,
  sub_category_id   uuid references public.inventory_sub_categories(id) on delete set null,
  code              text not null,
  name              text not null,
  uom               text not null default 'Pcs',
  secondary_uom     text,
  conversion_factor numeric,
  hsn_sac           text,
  tax_percent       numeric not null default 0,
  item_type         text not null default 'general'
                      check (item_type in ('general', 'asset', 'service')),
  reorder_level     int,
  reorder_qty       int,
  min_stock         int,
  max_stock         int,
  purchase_rate     numeric,
  barcode           text,
  is_perishable     boolean not null default false,
  shelf_life_days   int,
  image_url         text,
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_items is
  'The item master — every stockable, trackable thing a school buys or issues.';

create index if not exists idx_inventory_items_school
  on public.inventory_items(school_id);
create index if not exists idx_inventory_items_category
  on public.inventory_items(category_id);
create index if not exists idx_inventory_items_sub_category
  on public.inventory_items(sub_category_id);

drop trigger if exists trg_inventory_items_touch on public.inventory_items;
create trigger trg_inventory_items_touch before update on public.inventory_items
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_items', 'inventory');

-- ---------------------------------------------------------------------------
-- 4. inventory_stores
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_stores (
  id                   uuid primary key default gen_random_uuid(),
  school_id            uuid not null references public.schools(id) on delete cascade,
  code                 text not null,
  name                 text not null,
  store_type           text not null default 'central'
                         check (store_type in ('central', 'departmental', 'kitchen', 'asset_store')),
  location             text,
  incharge_staff_id    uuid references public.staff(id) on delete set null,
  allow_negative_stock boolean not null default false,
  is_active            boolean not null default true,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_stores is
  'Physical or logical stock-keeping locations — central, departmental, kitchen, asset.';

create index if not exists idx_inventory_stores_school
  on public.inventory_stores(school_id);

drop trigger if exists trg_inventory_stores_touch on public.inventory_stores;
create trigger trg_inventory_stores_touch before update on public.inventory_stores
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_stores', 'inventory');

-- ---------------------------------------------------------------------------
-- 5. inventory_store_categories  (which categories a store handles)
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_store_categories (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  store_id     uuid not null references public.inventory_stores(id) on delete cascade,
  category_id  uuid not null references public.inventory_categories(id) on delete cascade,
  created_at   timestamptz not null default now(),
  unique (store_id, category_id)
);

comment on table public.inventory_store_categories is
  'Links a store to the categories it handles. A store with no rows handles everything.';

create index if not exists idx_inventory_store_categories_store
  on public.inventory_store_categories(store_id);

select public.apply_tenant_rls('inventory_store_categories', 'inventory');

-- ---------------------------------------------------------------------------
-- 6. inventory_item_stores  (mapping + opening stock)
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_item_stores (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  item_id        uuid not null references public.inventory_items(id) on delete cascade,
  store_id       uuid not null references public.inventory_stores(id) on delete cascade,
  opening_qty    numeric not null default 0,
  opening_rate   numeric not null default 0,
  opening_value  numeric not null generated always as (opening_qty * opening_rate) stored,
  reorder_level  int,
  reorder_qty    int,
  batch_no       text,
  expiry_date    date,
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (item_id, store_id)
);

comment on table public.inventory_item_stores is
  'Maps an item to a store and holds its opening stock, rate and store-specific reorder settings.';

create index if not exists idx_inventory_item_stores_item
  on public.inventory_item_stores(item_id);
create index if not exists idx_inventory_item_stores_store
  on public.inventory_item_stores(store_id);

drop trigger if exists trg_inventory_item_stores_touch on public.inventory_item_stores;
create trigger trg_inventory_item_stores_touch before update on public.inventory_item_stores
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_item_stores', 'inventory');
