-- =============================================================================
-- 0087 — INVENTORY MODULE: Sales Orders & Issues Enhancements
-- =============================================================================

-- Add requested fields to sales orders
ALTER TABLE public.inventory_sales_orders
  ADD COLUMN IF NOT EXISTS paid_amount numeric(10,2) not null default 0,
  ADD COLUMN IF NOT EXISTS payment_status text not null default 'unpaid' check (payment_status in ('unpaid', 'partial', 'paid', 'refunded')),
  ADD COLUMN IF NOT EXISTS delivery_status text not null default 'pending' check (delivery_status in ('ordered', 'pending', 'delivered', 'returned')),
  ADD COLUMN IF NOT EXISTS sales_type text not null default 'direct' check (sales_type in ('direct', 'online', 'offline'));

-- Create an RPC to process an issue and deduct stock atomically.
--
-- Writes through the real stock model (0074): inventory_item_stores +
-- inventory_stock_transactions ('issue', added to the ledger's CHECK
-- constraint by 0076), the same tables every other stock-moving RPC in this
-- module uses. The original version of this function read/wrote
-- public.inventory_stock, which does not exist anywhere in the schema (and
-- used column names, e.g. updated_by, that don't exist even in its own
-- earlier reference in 0086) — it could not have been created.
-- SECURITY INVOKER, not DEFINER, so RLS still gates the caller.
CREATE OR REPLACE FUNCTION public.inventory_process_issue(
  p_issue_id uuid
) RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_school_id uuid;
  v_store_id uuid;
  v_status text;
  v_item record;
  v_available numeric;
  v_allow_negative boolean;
BEGIN
  -- 1. Lock the issue to prevent race conditions
  SELECT school_id, store_id, status
  INTO v_school_id, v_store_id, v_status
  FROM public.inventory_issues
  WHERE id = p_issue_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Issue not found';
  END IF;

  IF v_status != 'draft' AND v_status != 'pending' THEN
    RAISE EXCEPTION 'Issue is already % and cannot be processed', v_status;
  END IF;

  -- 2. Process each item
  FOR v_item IN (
    SELECT item_id, quantity
    FROM public.inventory_issue_items
    WHERE issue_id = p_issue_id
  ) LOOP
    SELECT coalesce(sum(t.quantity), 0) INTO v_available
      FROM public.inventory_stock_transactions t
     WHERE t.item_id = v_item.item_id AND t.store_id = v_store_id;

    SELECT ist.opening_qty + v_available, s.allow_negative_stock
      INTO v_available, v_allow_negative
      FROM public.inventory_item_stores ist
      JOIN public.inventory_stores s ON s.id = v_store_id
     WHERE ist.item_id = v_item.item_id AND ist.store_id = v_store_id AND ist.is_active;

    IF v_available IS NULL THEN
      RAISE EXCEPTION 'One of the items is not mapped to this store';
    END IF;
    IF NOT v_allow_negative AND v_available < v_item.quantity THEN
      RAISE EXCEPTION 'Not enough stock for one of the items: % available, % requested', v_available, v_item.quantity;
    END IF;

    -- Record deduction transaction (signed delta, same convention as every
    -- other ledger write in this module).
    INSERT INTO public.inventory_stock_transactions (
      school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by
    ) VALUES (
      v_school_id, v_item.item_id, v_store_id, 'issue', -v_item.quantity,
      'Issue', p_issue_id, auth.uid()
    );
  END LOOP;

  -- 3. Update issue status
  UPDATE public.inventory_issues
  SET
    status = 'completed',
    updated_at = now()
  WHERE id = p_issue_id;

END;
$$;

REVOKE ALL ON FUNCTION public.inventory_process_issue(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.inventory_process_issue(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
