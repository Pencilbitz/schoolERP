-- =============================================================================
-- 0190 - PARENT SHOP (Phase 11, store)
--
-- The school shop parents buy from: uniforms, books, stationery. It adds as
-- little as it can, because almost everything it needs is already here.
--
-- What it REUSES rather than re-declaring:
--
--   * `inventory_items` is the product master. There is no `store_products`
--     table and there must not be one — an item is created once, in Inventory,
--     and every module uses that list. A separate shop catalogue would be a
--     second master for the same concept.
--   * `inventory_stores` is the fulfilling store, and `inventory_current_stock`
--     already answers "is there any left".
--   * `inventory_sales_orders` / `_items` (0083) is the order. It already has
--     `customer_id -> profiles`, a status flow and per-line pricing; a parent's
--     order is the same object a counter sale is, raised through a different
--     door.
--   * `classes` decides who may see an item, so a Grade 1 uniform is offered to
--     Grade 1 — the class master from 0015, not a copy.
--
-- What is genuinely new is two things: a published PRICE and audience for an
-- item (inventory holds cost, not what a parent pays), and the parent's own
-- read/write access to their orders.
--
-- NOT APPLIED YET — written 2026-08-28 against a database this session could
-- not reach (`supabase db query --linked` wants `supabase login`). Nothing here
-- has run. Apply it before trusting a word of it, and note the app-side page
-- key is deliberately NOT wired yet: G5 compares TypeScript against the
-- database in both directions, so declaring `store` in `permissions.ts` while
-- this migration is unapplied turns a green guard red.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. What is for sale, at what price, to whom
-- ---------------------------------------------------------------------------
create table if not exists public.store_catalogue (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  item_id       uuid not null references public.inventory_items(id) on delete cascade,
  -- The store the sale is fulfilled from and whose stock decrements. Held per
  -- listing rather than chosen at checkout: a parent cannot be asked which
  -- warehouse their shirt comes out of.
  store_id      uuid not null references public.inventory_stores(id) on delete restrict,

  -- What the parent pays. Cost lives on `inventory_item_stores.opening_rate`,
  -- per item AND store — selling at cost because the two got confused is the
  -- kind of mistake only found at the end of a term. (`inventory_items` has no
  -- rate column at all; 0189 was written believing it did.)
  sale_price    numeric(10,2) not null check (sale_price >= 0),
  tax_rate_id   uuid references public.inventory_tax_rates(id) on delete set null,

  is_published  boolean not null default false,
  -- An optional window, so uniform sales can open in March and close in May
  -- without anybody remembering to unpublish them.
  available_from date,
  available_to   date,

  -- A cap per order, for the school that has forty shirts and three hundred
  -- families. Null means no cap.
  max_qty_per_order int check (max_qty_per_order is null or max_qty_per_order > 0),

  description   text,
  image_url     text,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (school_id, item_id, store_id),
  check (available_to is null or available_from is null or available_to >= available_from)
);

comment on table public.store_catalogue is
  'An inventory item published to the parent shop, with the price a parent pays '
  'and the window it is offered in. The item itself lives in inventory_items; '
  'this table never duplicates it.';

create index if not exists idx_store_catalogue_school on public.store_catalogue(school_id);
create index if not exists idx_store_catalogue_item on public.store_catalogue(item_id);

-- Who may see a listing. NO rows for a listing means "everybody" — the common
-- case (a notebook) costs nothing to express, and the narrow case (a Grade 1
-- uniform) is the one that has to be stated.
create table if not exists public.store_catalogue_classes (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  catalogue_id uuid not null references public.store_catalogue(id) on delete cascade,
  class_id     uuid not null references public.classes(id) on delete cascade,
  unique (catalogue_id, class_id)
);

comment on table public.store_catalogue_classes is
  'Restricts a listing to particular classes. No rows means every class sees it.';

create index if not exists idx_store_catalogue_classes_cat
  on public.store_catalogue_classes(catalogue_id);

-- ---------------------------------------------------------------------------
-- 2. The order, extended rather than replaced
-- ---------------------------------------------------------------------------
-- Additive and nullable, so every existing counter sale and every screen that
-- reads them is unaffected.
alter table public.inventory_sales_orders
  add column if not exists channel text not null default 'counter'
    check (channel in ('counter', 'online')),
  -- Which child the order is for. A parent with two children buying one shirt
  -- each needs the school to know whose is whose; a counter sale to a visitor
  -- has no student at all, hence nullable.
  add column if not exists student_id uuid references public.students(id) on delete set null,
  add column if not exists placed_at timestamptz,
  add column if not exists paid_at timestamptz;

comment on column public.inventory_sales_orders.channel is
  'counter = rung up in school by staff; online = placed by a parent in the shop.';

create index if not exists idx_inventory_sales_orders_customer
  on public.inventory_sales_orders(customer_id);

-- ---------------------------------------------------------------------------
-- 3. Tenant policies for staff, through the same generator as everything else
-- ---------------------------------------------------------------------------
-- These MUST come before the parent policies below. Re-running
-- apply_tenant_rls() drops and regenerates a table's policies, which silently
-- reverted hand-written ones twice already (0058/0061). If this table ever
-- needs regenerating, the parent policies at §4 have to be re-applied after.
select public.apply_tenant_rls('store_catalogue', 'store');
select public.apply_tenant_rls('store_catalogue_classes', 'store');

-- ---------------------------------------------------------------------------
-- 4. The parent's own doorway
-- ---------------------------------------------------------------------------
-- A parent holds no page grant at all, so the generated policies refuse them
-- everything. These four policies are the whole of what a parent may do, and
-- they are written narrowly on purpose.

-- Read a listing: published, inside its window, in their child's class, in
-- their own school. `students.class_id` is the scope column IAM's I-2 work
-- backfilled, so this asks the same question the rest of the app does.
drop policy if exists store_catalogue_parent_read on public.store_catalogue;
create policy store_catalogue_parent_read on public.store_catalogue
  for select to authenticated
  using (
    is_published
    and school_id = (select public.current_school_id())
    and (available_from is null or available_from <= current_date)
    and (available_to is null or available_to >= current_date)
    and (
      not exists (select 1 from public.store_catalogue_classes cc where cc.catalogue_id = id)
      or exists (
        select 1
        from public.store_catalogue_classes cc
        join public.students s on s.class_id = cc.class_id
        join public.guardians g on g.student_id = s.id
        where cc.catalogue_id = store_catalogue.id
          and g.profile_id = (select auth.uid())
      )
    )
  );

-- Raise their own order. `customer_id` must be the caller: without this a
-- parent could place an order in another parent's name.
drop policy if exists sales_orders_parent_insert on public.inventory_sales_orders;
create policy sales_orders_parent_insert on public.inventory_sales_orders
  for insert to authenticated
  with check (
    channel = 'online'
    and customer_id = (select auth.uid())
    and school_id = (select public.current_school_id())
    and status = 'pending'
  );

-- Read back only their own.
drop policy if exists sales_orders_parent_read on public.inventory_sales_orders;
create policy sales_orders_parent_read on public.inventory_sales_orders
  for select to authenticated
  using (customer_id = (select auth.uid()));

drop policy if exists sales_order_items_parent_read on public.inventory_sales_order_items;
create policy sales_order_items_parent_read on public.inventory_sales_order_items
  for select to authenticated
  using (
    exists (
      select 1 from public.inventory_sales_orders o
      where o.id = order_id and o.customer_id = (select auth.uid())
    )
  );

-- A parent may add lines only to their own order, and only while it is pending.
drop policy if exists sales_order_items_parent_insert on public.inventory_sales_order_items;
create policy sales_order_items_parent_insert on public.inventory_sales_order_items
  for insert to authenticated
  with check (
    exists (
      select 1 from public.inventory_sales_orders o
      where o.id = order_id
        and o.customer_id = (select auth.uid())
        and o.status = 'pending'
    )
  );

-- ---------------------------------------------------------------------------
-- 5. Verification
--
-- Deliberately modest. This block runs as the owner, for whom RLS never
-- applies, so it can prove the objects exist and the policies are attached —
-- it CANNOT prove a parent sees only their child's listings. That needs a
-- signed-in probe, and until one has run this migration's promises are
-- unproven. See the note at the top: none of this has been applied.
-- ---------------------------------------------------------------------------
do $$
declare
  missing text[] := '{}';
  t text;
  expected_policies text[] := array[
    'store_catalogue_parent_read',
    'sales_orders_parent_insert',
    'sales_orders_parent_read',
    'sales_order_items_parent_read',
    'sales_order_items_parent_insert'
  ];
  p text;
begin
  foreach t in array array['store_catalogue', 'store_catalogue_classes'] loop
    if to_regclass('public.' || t) is null then
      missing := missing || t;
    end if;
  end loop;
  if array_length(missing, 1) is not null then
    raise exception '0190: table(s) not created: %', array_to_string(missing, ', ');
  end if;

  foreach t in array array['channel', 'student_id', 'placed_at', 'paid_at'] loop
    if not exists (
      select 1 from information_schema.columns
      where table_schema = 'public' and table_name = 'inventory_sales_orders' and column_name = t
    ) then
      raise exception '0190: inventory_sales_orders.% was not added', t;
    end if;
  end loop;

  foreach p in array expected_policies loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and policyname = p) then
      raise exception '0190: policy % is missing — a parent would be refused their own shop', p;
    end if;
  end loop;

  -- The order of §3 and §4 matters enough to assert it: if apply_tenant_rls
  -- ran last it would have taken the parent policies with it.
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public' and tablename = 'store_catalogue'
      and policyname = 'store_catalogue_parent_read'
  ) then
    raise exception '0190: apply_tenant_rls appears to have reverted the parent policy';
  end if;
end $$;

notify pgrst, 'reload schema';
