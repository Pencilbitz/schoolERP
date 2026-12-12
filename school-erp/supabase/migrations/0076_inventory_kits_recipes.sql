-- =============================================================================
-- 0076 — INVENTORY MODULE: Kit Master and Recipe Master (Day 2).
--
-- Kits: reusable bundles of items issued together (an admission kit, a lab
-- kit). Recipes: ingredient lists for kitchen/mess or lab production, with
-- yield and preparation instructions.
--
-- Neither table stores a cost. A kit or recipe's cost is
-- sum(component.quantity * item.purchase_rate), computed at read time from the
-- item master — storing a snapshot would go quietly stale the moment a
-- purchase rate changed, which is worse than recomputing a handful of rows.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. inventory_kits
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_kits (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  code           text not null,
  name           text not null,
  description    text,
  assembly_type  text not null default 'de_kit'
                   check (assembly_type in ('de_kit', 'pre_assembled')),
  is_active      boolean not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_kits is
  'A reusable bundle of items issued together — an admission kit, a lab kit.';
comment on column public.inventory_kits.assembly_type is
  'de_kit: components are drawn from stock at issue time. pre_assembled: the kit itself is stocked and issued as one unit.';

create index if not exists idx_inventory_kits_school
  on public.inventory_kits(school_id);

drop trigger if exists trg_inventory_kits_touch on public.inventory_kits;
create trigger trg_inventory_kits_touch before update on public.inventory_kits
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_kits', 'inventory');

-- ---------------------------------------------------------------------------
-- 2. inventory_kit_items  (components)
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_kit_items (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  kit_id      uuid not null references public.inventory_kits(id) on delete cascade,
  item_id     uuid not null references public.inventory_items(id) on delete restrict,
  quantity    numeric not null default 1 check (quantity > 0),
  created_at  timestamptz not null default now(),
  unique (kit_id, item_id)
);

comment on table public.inventory_kit_items is
  'The components of a kit and how many of each. Cost is derived from inventory_items.purchase_rate, not stored here.';

create index if not exists idx_inventory_kit_items_kit
  on public.inventory_kit_items(kit_id);
create index if not exists idx_inventory_kit_items_item
  on public.inventory_kit_items(item_id);

select public.apply_tenant_rls('inventory_kit_items', 'inventory');

-- ---------------------------------------------------------------------------
-- 3. inventory_recipes
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_recipes (
  id                       uuid primary key default gen_random_uuid(),
  school_id                uuid not null references public.schools(id) on delete cascade,
  category_id              uuid references public.inventory_categories(id) on delete set null,
  code                     text not null,
  name                     text not null,
  yield_qty                numeric not null default 1 check (yield_qty > 0),
  yield_uom                text not null default 'Pcs',
  preparation_instructions text,
  is_active                boolean not null default true,
  created_at               timestamptz not null default now(),
  updated_at               timestamptz not null default now(),
  unique (school_id, code)
);

comment on table public.inventory_recipes is
  'An ingredient list for kitchen/mess or lab production, with yield and preparation instructions.';

create index if not exists idx_inventory_recipes_school
  on public.inventory_recipes(school_id);
create index if not exists idx_inventory_recipes_category
  on public.inventory_recipes(category_id);

drop trigger if exists trg_inventory_recipes_touch on public.inventory_recipes;
create trigger trg_inventory_recipes_touch before update on public.inventory_recipes
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('inventory_recipes', 'inventory');

-- ---------------------------------------------------------------------------
-- 4. inventory_recipe_ingredients
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_recipe_ingredients (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  recipe_id   uuid not null references public.inventory_recipes(id) on delete cascade,
  item_id     uuid not null references public.inventory_items(id) on delete restrict,
  quantity    numeric not null default 1 check (quantity > 0),
  created_at  timestamptz not null default now(),
  unique (recipe_id, item_id)
);

comment on table public.inventory_recipe_ingredients is
  'The ingredients of a recipe and how much of each one yield_qty consumes.';

create index if not exists idx_inventory_recipe_ingredients_recipe
  on public.inventory_recipe_ingredients(recipe_id);
create index if not exists idx_inventory_recipe_ingredients_item
  on public.inventory_recipe_ingredients(item_id);

select public.apply_tenant_rls('inventory_recipe_ingredients', 'inventory');
