-- =============================================================================
-- 0083 — INVENTORY MODULE: Sales Orders, Issues, Returns.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Sales Orders
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_sales_orders (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  store_id     uuid not null references public.inventory_stores(id) on delete cascade,
  customer_id  uuid references public.profiles(id) on delete set null,
  order_number text not null,
  status       text not null check (status in ('draft', 'pending', 'approved', 'processed', 'completed', 'cancelled')),
  total_amount numeric(10,2) not null default 0,
  notes        text,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, order_number)
);

create table if not exists public.inventory_sales_order_items (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  order_id       uuid not null references public.inventory_sales_orders(id) on delete cascade,
  item_id        uuid not null references public.inventory_items(id) on delete restrict,
  quantity       numeric(10,2) not null check (quantity > 0),
  unit_price     numeric(10,2) not null default 0,
  total_price    numeric(10,2) not null default 0,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 2. Issues
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_issues (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  store_id     uuid not null references public.inventory_stores(id) on delete cascade,
  requester_id uuid references public.profiles(id) on delete set null,
  issue_number text not null,
  status       text not null check (status in ('draft', 'pending', 'approved', 'processed', 'completed', 'cancelled')),
  reason       text,
  notes        text,
  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  unique (school_id, issue_number)
);

create table if not exists public.inventory_issue_items (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  issue_id       uuid not null references public.inventory_issues(id) on delete cascade,
  item_id        uuid not null references public.inventory_items(id) on delete restrict,
  quantity       numeric(10,2) not null check (quantity > 0),
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 3. Returns
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_returns (
  id                        uuid primary key default gen_random_uuid(),
  school_id                 uuid not null references public.schools(id) on delete cascade,
  store_id                  uuid not null references public.inventory_stores(id) on delete cascade,
  original_transaction_id   uuid,
  original_transaction_type text,
  return_number             text not null,
  status                    text not null check (status in ('draft', 'pending', 'approved', 'processed', 'completed', 'cancelled')),
  reason                    text,
  total_amount              numeric(10,2) not null default 0,
  created_by                uuid references public.profiles(id) on delete set null,
  created_at                timestamptz not null default now(),
  updated_at                timestamptz not null default now(),
  unique (school_id, return_number)
);

create table if not exists public.inventory_return_items (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  return_id      uuid not null references public.inventory_returns(id) on delete cascade,
  item_id        uuid not null references public.inventory_items(id) on delete restrict,
  quantity       numeric(10,2) not null check (quantity > 0),
  unit_price     numeric(10,2) not null default 0,
  total_price    numeric(10,2) not null default 0,
  created_at     timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- 4. Unified View for My Transactions
-- ---------------------------------------------------------------------------
create or replace view public.vw_my_transactions as
select
  id as transaction_id,
  school_id,
  store_id,
  order_number as transaction_number,
  'sales_order' as transaction_type,
  customer_id as person_id,
  created_by,
  created_at,
  status,
  total_amount as amount
from public.inventory_sales_orders
union all
select
  id as transaction_id,
  school_id,
  store_id,
  issue_number as transaction_number,
  'issue' as transaction_type,
  requester_id as person_id,
  created_by,
  created_at,
  status,
  0 as amount
from public.inventory_issues
union all
select
  id as transaction_id,
  school_id,
  store_id,
  return_number as transaction_number,
  'return' as transaction_type,
  null as person_id,
  created_by,
  created_at,
  status,
  total_amount as amount
from public.inventory_returns;

-- ---------------------------------------------------------------------------
-- 5. RLS Policies
-- ---------------------------------------------------------------------------
select public.apply_tenant_rls('inventory_sales_orders', 'inventory');
select public.apply_tenant_rls('inventory_sales_order_items', 'inventory');
select public.apply_tenant_rls('inventory_issues', 'inventory');
select public.apply_tenant_rls('inventory_issue_items', 'inventory');
select public.apply_tenant_rls('inventory_returns', 'inventory');
select public.apply_tenant_rls('inventory_return_items', 'inventory');

grant select on public.vw_my_transactions to authenticated;
