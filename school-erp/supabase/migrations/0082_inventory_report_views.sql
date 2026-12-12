-- =============================================================================
-- 0082 — INVENTORY MODULE: Report Views
-- Creates views to power the Inventory Reporting Engine.
-- =============================================================================

create or replace view public.vw_inventory_stock_status as
select
  s.school_id,
  s.item_id,
  i.code as item_code,
  i.name as item_name,
  i.category_id,
  c.name as category_name,
  s.store_id,
  st.name as store_name,
  iis.opening_qty as opening_stock,
  coalesce(t.purchased, 0) as purchased,
  coalesce(t.transferred_in, 0) as transferred_in,
  coalesce(t.transferred_out, 0) as transferred_out,
  coalesce(t.issued, 0) as issued,
  coalesce(t.adjusted, 0) as adjusted,
  s.quantity as current_stock,
  i.min_stock as minimum_stock,
  i.max_stock as maximum_stock,
  (s.quantity * s.opening_rate) as stock_value,
  case 
    when s.quantity <= 0 then 'out_of_stock'
    when i.min_stock is not null and s.quantity <= i.min_stock then 'low_stock'
    else 'in_stock'
  end as status
from
  public.inventory_current_stock s
  join public.inventory_items i on s.item_id = i.id
  join public.inventory_categories c on i.category_id = c.id
  join public.inventory_stores st on s.store_id = st.id
  join public.inventory_item_stores iis on s.item_id = iis.item_id and s.store_id = iis.store_id
  left join (
    select
      item_id,
      store_id,
      sum(case when transaction_type = 'grn_in' then quantity else 0 end) as purchased,
      sum(case when transaction_type = 'transfer_in' then quantity else 0 end) as transferred_in,
      sum(case when transaction_type = 'transfer_out' then abs(quantity) else 0 end) as transferred_out,
      0 as issued, -- Placeholder until issues module exists
      sum(case when transaction_type = 'adjustment' then quantity else 0 end) as adjusted
    from public.inventory_stock_transactions
    group by item_id, store_id
  ) t on s.item_id = t.item_id and s.store_id = t.store_id;

comment on view public.vw_inventory_stock_status is 
  'Aggregates stock transactions to provide a comprehensive view of stock status per item and store for reporting.';

-- ---------------------------------------------------------------------------
-- Self-verification
-- ---------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.vw_inventory_stock_status') is null then
    raise exception '0082: vw_inventory_stock_status view was not created';
  end if;
end $$;

notify pgrst, 'reload schema';
