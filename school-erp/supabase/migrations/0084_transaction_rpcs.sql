-- =============================================================================
-- 0084 — INVENTORY MODULE: Transaction RPCs
-- =============================================================================

-- Processes an issue, moving its status to 'processed' and atomically
-- inserting the negative stock transactions for its items.
create or replace function public.inventory_process_issue(p_issue_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school_id uuid;
  v_store_id uuid;
  v_status text;
begin
  select school_id, store_id, status 
  into v_school_id, v_store_id, v_status
  from public.inventory_issues
  where id = p_issue_id;

  if not found then
    raise exception 'Issue not found';
  end if;

  if v_status != 'approved' and v_status != 'pending' then
    raise exception 'Issue must be pending or approved to process';
  end if;

  -- 1. Insert into inventory_stock_transactions for each item
  insert into public.inventory_stock_transactions (
    id, school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_at
  )
  select
    gen_random_uuid(),
    school_id,
    item_id,
    v_store_id,
    'adjustment', -- we use adjustment/transfer_out, let's use 'adjustment' with negative qty for issues
    -quantity,
    'Issued: ' || p_issue_id::text,
    p_issue_id,
    now()
  from public.inventory_issue_items
  where issue_id = p_issue_id;

  -- 2. Update issue status
  update public.inventory_issues
  set status = 'processed', updated_at = now()
  where id = p_issue_id;
end;
$$;

-- Processes a return, returning items to stock.
create or replace function public.inventory_process_return(p_return_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school_id uuid;
  v_store_id uuid;
  v_status text;
begin
  select school_id, store_id, status 
  into v_school_id, v_store_id, v_status
  from public.inventory_returns
  where id = p_return_id;

  if not found then
    raise exception 'Return not found';
  end if;

  if v_status != 'approved' and v_status != 'pending' then
    raise exception 'Return must be pending or approved to process';
  end if;

  insert into public.inventory_stock_transactions (
    id, school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_at
  )
  select
    gen_random_uuid(),
    school_id,
    item_id,
    v_store_id,
    'adjustment',
    quantity, -- positive quantity for return
    'Return: ' || p_return_id::text,
    p_return_id,
    now()
  from public.inventory_return_items
  where return_id = p_return_id;

  update public.inventory_returns
  set status = 'processed', updated_at = now()
  where id = p_return_id;
end;
$$;

-- Process a sales order, deducting items.
create or replace function public.inventory_process_sales_order(p_order_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school_id uuid;
  v_store_id uuid;
  v_status text;
begin
  select school_id, store_id, status 
  into v_school_id, v_store_id, v_status
  from public.inventory_sales_orders
  where id = p_order_id;

  if not found then
    raise exception 'Order not found';
  end if;

  if v_status != 'approved' and v_status != 'pending' then
    raise exception 'Order must be pending or approved to process';
  end if;

  insert into public.inventory_stock_transactions (
    id, school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_at
  )
  select
    gen_random_uuid(),
    school_id,
    item_id,
    v_store_id,
    'adjustment',
    -quantity,
    'Sales Order: ' || p_order_id::text,
    p_order_id,
    now()
  from public.inventory_sales_order_items
  where order_id = p_order_id;

  update public.inventory_sales_orders
  set status = 'processed', updated_at = now()
  where id = p_order_id;
end;
$$;
