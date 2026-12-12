-- Inventory Adjustments Header and Lines

CREATE TABLE IF NOT EXISTS public.inventory_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  adjustment_number text NOT NULL,
  store_id uuid NOT NULL REFERENCES public.inventory_stores(id) ON DELETE RESTRICT,
  adjustment_type text NOT NULL,
  reason text NOT NULL,
  adjustment_date date NOT NULL DEFAULT current_date,
  status text NOT NULL DEFAULT 'applied',
  notes text,
  reference_number text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(school_id, adjustment_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_adjustment_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
  adjustment_id uuid NOT NULL REFERENCES public.inventory_adjustments(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
  previous_quantity numeric NOT NULL,
  adjustment_quantity numeric NOT NULL,
  new_quantity numeric NOT NULL,
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(adjustment_id, item_id)
);

CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_school ON public.inventory_adjustments(school_id);
CREATE INDEX IF NOT EXISTS idx_inventory_adjustments_store ON public.inventory_adjustments(store_id);
CREATE INDEX IF NOT EXISTS idx_inventory_adjustment_items_adj ON public.inventory_adjustment_items(adjustment_id);

ALTER TABLE public.inventory_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_adjustment_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Enable read for users in same org" ON public.inventory_adjustments FOR SELECT USING (school_id = public.current_school_id());
CREATE POLICY "Enable all for users in same org" ON public.inventory_adjustments FOR ALL USING (school_id = public.current_school_id());

CREATE POLICY "Enable read for users in same org" ON public.inventory_adjustment_items FOR SELECT USING (school_id = public.current_school_id());
CREATE POLICY "Enable all for users in same org" ON public.inventory_adjustment_items FOR ALL USING (school_id = public.current_school_id());


-- Create RPC for atomic submission
CREATE OR REPLACE FUNCTION public.inventory_submit_adjustment(
  p_store_id uuid,
  p_type text,
  p_reason text,
  p_date date,
  p_notes text,
  p_reference text,
  p_items jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_school_id uuid := public.current_school_id();
  v_adjustment_id uuid;
  v_adjustment_number text;
  v_item jsonb;
  v_item_id uuid;
  v_adj_qty numeric;
  v_reason text;
  v_current_qty numeric;
  v_allow_negative boolean;
BEGIN
  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'No active school in session';
  END IF;

  IF jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'At least one item must be adjusted';
  END IF;

  -- Generate adjustment number (using an epoch-based or sequence-based strategy). 
  -- Assuming ADJ- prefix since public.next_inventory_transfer_no might not cover adjustments, let's just generate a simple one.
  -- Alternatively use a sequence if it exists. We'll use ADJ-EPOCH for simplicity if sequence is not there.
  v_adjustment_number := 'ADJ-' || (extract(epoch from now())::bigint)::text || '-' || floor(random() * 1000)::text;

  INSERT INTO public.inventory_adjustments (
    school_id, adjustment_number, store_id, adjustment_type, reason,
    adjustment_date, status, notes, reference_number, created_by
  ) VALUES (
    v_school_id, v_adjustment_number, p_store_id, p_type, p_reason,
    p_date, 'applied', p_notes, p_reference, auth.uid()
  ) RETURNING id INTO v_adjustment_id;

  -- Process items
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_item_id := (v_item ->> 'item_id')::uuid;
    v_adj_qty := (v_item ->> 'quantity')::numeric;
    v_reason := v_item ->> 'reason';

    IF v_adj_qty = 0 THEN
      RAISE EXCEPTION 'Adjustment quantity cannot be zero for item %', v_item_id;
    END IF;

    -- Calculate current stock from ledger + opening
    SELECT coalesce(sum(t.quantity), 0) INTO v_current_qty
      FROM public.inventory_stock_transactions t
     WHERE t.item_id = v_item_id AND t.store_id = p_store_id;

    SELECT ist.opening_qty + v_current_qty, s.allow_negative_stock
      INTO v_current_qty, v_allow_negative
      FROM public.inventory_item_stores ist
      JOIN public.inventory_stores s ON s.id = p_store_id
     WHERE ist.item_id = v_item_id AND ist.store_id = p_store_id AND ist.is_active;

    IF v_current_qty IS NULL THEN
      RAISE EXCEPTION 'Item % is not mapped to the selected store', v_item_id;
    END IF;

    IF NOT v_allow_negative AND v_current_qty + v_adj_qty < 0 THEN
      RAISE EXCEPTION 'This would take stock negative for item %: % currently, % requested', v_item_id, v_current_qty, v_adj_qty;
    END IF;

    -- Insert line item
    INSERT INTO public.inventory_adjustment_items (
      school_id, adjustment_id, item_id, previous_quantity, adjustment_quantity, new_quantity, reason
    ) VALUES (
      v_school_id, v_adjustment_id, v_item_id, v_current_qty, v_adj_qty, v_current_qty + v_adj_qty, coalesce(v_reason, p_reason)
    );

    -- Insert stock ledger entry
    INSERT INTO public.inventory_stock_transactions (
      school_id, item_id, store_id, transaction_type, quantity, reason, reference_id, created_by
    ) VALUES (
      v_school_id, v_item_id, p_store_id, 'adjustment', v_adj_qty, 'Adjustment ' || v_adjustment_number, v_adjustment_id, auth.uid()
    );
  END LOOP;

  RETURN v_adjustment_id;
END;
$$;
