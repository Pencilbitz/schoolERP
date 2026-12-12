-- 0086_purchasing_rpcs.sql
-- RPCs for atomic inventory operations in purchasing

-- Function to process a Goods Receipt Note (GRN): atomically records the
-- stock movement for every accepted line and updates PO received quantities.
--
-- Writes through the real stock model (0074): inventory_item_stores +
-- inventory_stock_transactions ('grn_in'), the same tables
-- inventory_transfer_stock/inventory_adjust_stock/inventory_transition_item_transfer
-- use. The original version of this function inserted into
-- public.inventory_stock/public.inventory_transactions, neither of which
-- exists anywhere in the schema — that version could not even be created
-- (check_function_bodies validates table references at CREATE FUNCTION time),
-- so the migration set could not apply past this file. SECURITY INVOKER
-- (not DEFINER) so RLS on the underlying tables still gates the caller, same
-- as every other RPC in this module.
CREATE OR REPLACE FUNCTION public.inventory_process_grn(
    p_grn_id uuid
)
RETURNS void
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
    v_grn RECORD;
    v_item RECORD;
BEGIN
    -- 1. Fetch and lock GRN
    SELECT * INTO v_grn
    FROM public.inventory_purchase_grns
    WHERE id = p_grn_id AND status = 'draft'
    FOR UPDATE;

    IF v_grn.id IS NULL THEN
        RAISE EXCEPTION 'GRN not found or not in draft status';
    END IF;

    -- 2. Process each GRN item
    FOR v_item IN
        SELECT gi.*, poi.ordered_quantity, poi.received_quantity
        FROM public.inventory_purchase_grn_items gi
        LEFT JOIN public.inventory_purchase_order_items poi ON gi.purchase_order_item_id = poi.id
        WHERE gi.grn_id = v_grn.id
    LOOP
        -- a. Record the stock movement for the accepted quantity
        IF v_item.accepted_quantity > 0 THEN
            -- First delivery of this item to this store: give it a mapping so
            -- it appears in Item-Store Mapping / Opening Stock, not only the
            -- ledger (same pattern inventory_receive_grn/inventory_transfer_stock use).
            INSERT INTO public.inventory_item_stores (school_id, item_id, store_id, opening_qty, opening_rate)
            VALUES (v_grn.school_id, v_item.item_id, v_grn.store_id, 0, v_item.unit_price)
            ON CONFLICT (item_id, store_id) DO NOTHING;

            INSERT INTO public.inventory_stock_transactions
              (school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by)
            VALUES
              (v_grn.school_id, v_item.item_id, v_grn.store_id, 'grn_in', v_item.accepted_quantity,
               'GRN ' || v_grn.grn_number, v_grn.id, auth.uid());

            -- The rate actually paid becomes the item's reference purchase rate.
            UPDATE public.inventory_items SET purchase_rate = v_item.unit_price WHERE id = v_item.item_id;
        END IF;

        -- b. Update PO Item received quantity
        IF v_item.purchase_order_item_id IS NOT NULL THEN
            UPDATE public.inventory_purchase_order_items
            SET received_quantity = received_quantity + v_item.accepted_quantity
            WHERE id = v_item.purchase_order_item_id;
        END IF;
    END LOOP;

    -- 3. Mark GRN as processed
    UPDATE public.inventory_purchase_grns
    SET status = 'processed', updated_at = now()
    WHERE id = v_grn.id;

    -- 4. Update PO status if all items are fully received
    -- (simplified check: if no items have received < ordered, mark completed)
    IF v_grn.purchase_order_id IS NOT NULL THEN
        IF NOT EXISTS (
            SELECT 1 FROM public.inventory_purchase_order_items
            WHERE purchase_order_id = v_grn.purchase_order_id
            AND received_quantity < ordered_quantity
        ) THEN
            UPDATE public.inventory_purchase_orders
            SET status = 'completed', updated_at = now()
            WHERE id = v_grn.purchase_order_id;
        END IF;
    END IF;

END;
$$;

REVOKE ALL ON FUNCTION public.inventory_process_grn(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.inventory_process_grn(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
