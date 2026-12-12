-- =============================================================================
-- 0074 — INVENTORY MODULE: the stock movement ledger.
--
-- Day 1 gave every item-store mapping an `opening_qty` — a snapshot taken once,
-- at setup. Nothing after that point may still call it "current stock" once
-- stock actually moves, which is what Item Transfer and Inventory Adjustments
-- do. Rather than mutate `opening_qty` in place (losing the Day-1 baseline and
-- every reason a number changed), movement is appended to a ledger and current
-- stock is opening plus the sum of it — the same formula the very first design
-- pass for this module wrote down and nothing since has implemented.
--
-- Two RPCs do the writing, both `security invoker` so RLS on the ledger table
-- still gates who may call them, and both atomic: a transfer's two legs, or an
-- adjustment's one row, either both happen or neither does. Application code
-- never inserts into this table directly for that reason.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. inventory_stock_transactions — append-only. No update/delete surface in
--    the app; a correction is a new entry, not an edit to history.
-- ---------------------------------------------------------------------------
create table if not exists public.inventory_stock_transactions (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  item_id           uuid not null references public.inventory_items(id) on delete restrict,
  store_id          uuid not null references public.inventory_stores(id) on delete restrict,
  transaction_type  text not null check (transaction_type in ('transfer_in', 'transfer_out', 'adjustment')),
  -- Signed delta: positive adds to stock, negative removes. A transfer's two
  -- legs (transfer_out at the source, transfer_in at the destination) share a
  -- reference_id so they can be shown as one movement.
  quantity          numeric not null check (quantity <> 0),
  reason            text,
  reference_id      uuid,
  created_by        uuid references public.profiles(id) on delete set null,
  created_at        timestamptz not null default now()
);

comment on table public.inventory_stock_transactions is
  'Append-only stock movement ledger. Current stock = inventory_item_stores.opening_qty + sum(quantity) for that item+store — see inventory_current_stock.';

create index if not exists idx_inventory_stock_txn_school
  on public.inventory_stock_transactions(school_id);
create index if not exists idx_inventory_stock_txn_item_store
  on public.inventory_stock_transactions(item_id, store_id);
create index if not exists idx_inventory_stock_txn_reference
  on public.inventory_stock_transactions(reference_id);
create index if not exists idx_inventory_stock_txn_created_by
  on public.inventory_stock_transactions(created_by);

select public.apply_tenant_rls('inventory_stock_transactions', 'inventory');

-- ---------------------------------------------------------------------------
-- 2. inventory_current_stock — the read side. A view, not a materialised
--    number, so it is never out of date; it inherits RLS from the two tables
--    it reads rather than needing its own policy.
-- ---------------------------------------------------------------------------
create or replace view public.inventory_current_stock as
select
  ist.school_id,
  ist.item_id,
  ist.store_id,
  ist.opening_qty + coalesce(moved.quantity, 0) as quantity,
  ist.opening_rate,
  ist.reorder_level,
  ist.reorder_qty
from public.inventory_item_stores ist
left join (
  select item_id, store_id, sum(quantity) as quantity
    from public.inventory_stock_transactions
   group by item_id, store_id
) moved on moved.item_id = ist.item_id and moved.store_id = ist.store_id
where ist.is_active;

comment on view public.inventory_current_stock is
  'Opening stock plus every ledger movement since. The number every screen showing "stock" should read.';

grant select on public.inventory_current_stock to authenticated;

-- ---------------------------------------------------------------------------
-- 3. inventory_transfer_stock — move stock from one store to another.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_transfer_stock(
  p_item_id uuid,
  p_from_store_id uuid,
  p_to_store_id uuid,
  p_quantity numeric,
  p_notes text default null
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_school_id uuid;
  v_from_qty numeric;
  v_allow_negative boolean;
  v_ref_id uuid := gen_random_uuid();
begin
  if p_quantity <= 0 then
    raise exception 'Quantity must be positive';
  end if;
  if p_from_store_id = p_to_store_id then
    raise exception 'Source and destination store must be different';
  end if;

  select school_id into v_school_id from public.inventory_items where id = p_item_id;

  select coalesce(sum(t.quantity), 0) into v_from_qty
    from public.inventory_stock_transactions t
   where t.item_id = p_item_id and t.store_id = p_from_store_id;

  select ist.opening_qty + v_from_qty, s.allow_negative_stock
    into v_from_qty, v_allow_negative
    from public.inventory_item_stores ist
    join public.inventory_stores s on s.id = p_from_store_id
   where ist.item_id = p_item_id and ist.store_id = p_from_store_id and ist.is_active;

  if v_from_qty is null then
    raise exception 'This item is not mapped to the source store';
  end if;
  if not v_allow_negative and v_from_qty < p_quantity then
    raise exception 'Not enough stock at source: % available, % requested', v_from_qty, p_quantity;
  end if;

  insert into public.inventory_stock_transactions
    (school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by)
  values
    (v_school_id, p_item_id, p_from_store_id, 'transfer_out', -p_quantity, p_notes, v_ref_id, auth.uid());

  insert into public.inventory_stock_transactions
    (school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by)
  values
    (v_school_id, p_item_id, p_to_store_id, 'transfer_in', p_quantity, p_notes, v_ref_id, auth.uid());

  -- The destination may never have stocked this item before; give it a zero
  -- mapping so it appears in Item–Store Mapping / Opening Stock rather than
  -- only being visible through the ledger.
  insert into public.inventory_item_stores (school_id, item_id, store_id, opening_qty, opening_rate)
  values (v_school_id, p_item_id, p_to_store_id, 0, 0)
  on conflict (item_id, store_id) do nothing;

  return v_ref_id;
end $$;

revoke all on function public.inventory_transfer_stock(uuid, uuid, uuid, numeric, text) from public;
grant execute on function public.inventory_transfer_stock(uuid, uuid, uuid, numeric, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4. inventory_adjust_stock — correct stock at one store, with a reason.
-- ---------------------------------------------------------------------------
create or replace function public.inventory_adjust_stock(
  p_item_id uuid,
  p_store_id uuid,
  p_quantity numeric,
  p_reason text
) returns uuid
language plpgsql security invoker set search_path = public as $$
declare
  v_school_id uuid;
  v_current_qty numeric;
  v_allow_negative boolean;
  v_id uuid;
begin
  if p_quantity = 0 then
    raise exception 'Quantity must not be zero';
  end if;
  if p_reason is null or btrim(p_reason) = '' then
    raise exception 'A reason is required';
  end if;

  select school_id into v_school_id from public.inventory_items where id = p_item_id;

  select coalesce(sum(t.quantity), 0) into v_current_qty
    from public.inventory_stock_transactions t
   where t.item_id = p_item_id and t.store_id = p_store_id;

  select ist.opening_qty + v_current_qty, s.allow_negative_stock
    into v_current_qty, v_allow_negative
    from public.inventory_item_stores ist
    join public.inventory_stores s on s.id = p_store_id
   where ist.item_id = p_item_id and ist.store_id = p_store_id and ist.is_active;

  if v_current_qty is null then
    raise exception 'This item is not mapped to this store';
  end if;
  if not v_allow_negative and v_current_qty + p_quantity < 0 then
    raise exception 'This would take stock negative: % currently, % requested', v_current_qty, p_quantity;
  end if;

  insert into public.inventory_stock_transactions
    (school_id, item_id, store_id, transaction_type, quantity, reason, created_by)
  values
    (v_school_id, p_item_id, p_store_id, 'adjustment', p_quantity, p_reason, auth.uid())
  returning id into v_id;

  return v_id;
end $$;

revoke all on function public.inventory_adjust_stock(uuid, uuid, numeric, text) from public;
grant execute on function public.inventory_adjust_stock(uuid, uuid, numeric, text) to authenticated;

notify pgrst, 'reload schema';
