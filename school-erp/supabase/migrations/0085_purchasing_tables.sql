-- 0085_purchasing_tables.sql
-- Creates the foundational tables for the Purchase Workflow Module

-- 1. Suppliers
CREATE TABLE IF NOT EXISTS public.inventory_suppliers (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    name text NOT NULL,
    contact_person text,
    email text,
    phone text,
    address text,
    tax_number text,
    status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- 2. Purchase Requirements
CREATE TABLE IF NOT EXISTS public.inventory_purchase_requirements (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    store_id uuid NOT NULL REFERENCES public.inventory_stores(id) ON DELETE RESTRICT,
    requirement_number text NOT NULL,
    requester_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    expected_date date,
    reason text,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'rejected', 'fulfilled', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, requirement_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_purchase_requirement_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    requirement_id uuid NOT NULL REFERENCES public.inventory_purchase_requirements(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
    quantity numeric NOT NULL CHECK (quantity > 0),
    notes text,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Quotations
CREATE TABLE IF NOT EXISTS public.inventory_quotations (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    requirement_id uuid REFERENCES public.inventory_purchase_requirements(id) ON DELETE SET NULL,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE RESTRICT,
    quotation_number text NOT NULL,
    valid_until date,
    subtotal numeric DEFAULT 0,
    tax numeric DEFAULT 0,
    discount numeric DEFAULT 0,
    total numeric DEFAULT 0,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'requested', 'received', 'selected', 'rejected')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, quotation_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_quotation_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    quotation_id uuid NOT NULL REFERENCES public.inventory_quotations(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
    quantity numeric NOT NULL CHECK (quantity > 0),
    unit_price numeric NOT NULL DEFAULT 0,
    tax_rate numeric DEFAULT 0,
    discount_amount numeric DEFAULT 0,
    total_price numeric NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 4. Purchase Orders
CREATE TABLE IF NOT EXISTS public.inventory_purchase_orders (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    store_id uuid NOT NULL REFERENCES public.inventory_stores(id) ON DELETE RESTRICT,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE RESTRICT,
    quotation_id uuid REFERENCES public.inventory_quotations(id) ON DELETE SET NULL,
    requirement_id uuid REFERENCES public.inventory_purchase_requirements(id) ON DELETE SET NULL,
    order_number text NOT NULL,
    expected_delivery_date date,
    payment_terms text,
    delivery_terms text,
    notes text,
    subtotal numeric DEFAULT 0,
    tax numeric DEFAULT 0,
    discount numeric DEFAULT 0,
    total numeric DEFAULT 0,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_approval', 'approved', 'in_progress', 'completed', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, order_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_purchase_order_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    purchase_order_id uuid NOT NULL REFERENCES public.inventory_purchase_orders(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
    ordered_quantity numeric NOT NULL CHECK (ordered_quantity > 0),
    received_quantity numeric NOT NULL DEFAULT 0,
    unit_price numeric NOT NULL DEFAULT 0,
    tax_rate numeric DEFAULT 0,
    discount_amount numeric DEFAULT 0,
    total_price numeric NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 4b. Columns folded in from the retired 0077 (financials/audit fields that
-- migration added on top of the old 0076 PO shape — 0076's shape is gone, but
-- these are still useful on this one).
ALTER TABLE public.inventory_purchase_orders
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'INR',
  ADD COLUMN IF NOT EXISTS shipping numeric DEFAULT 0,
  ADD COLUMN IF NOT EXISTS reference_number text,
  ADD COLUMN IF NOT EXISTS created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- 5. Goods Receipt Notes (GRN)
CREATE TABLE IF NOT EXISTS public.inventory_purchase_grns (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    store_id uuid NOT NULL REFERENCES public.inventory_stores(id) ON DELETE RESTRICT,
    purchase_order_id uuid NOT NULL REFERENCES public.inventory_purchase_orders(id) ON DELETE RESTRICT,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE RESTRICT,
    grn_number text NOT NULL,
    received_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    supplier_challan_number text,
    notes text,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'processed', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, grn_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_purchase_grn_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    grn_id uuid NOT NULL REFERENCES public.inventory_purchase_grns(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
    purchase_order_item_id uuid REFERENCES public.inventory_purchase_order_items(id) ON DELETE SET NULL,
    received_quantity numeric NOT NULL CHECK (received_quantity > 0),
    accepted_quantity numeric NOT NULL CHECK (accepted_quantity >= 0),
    rejected_quantity numeric NOT NULL DEFAULT 0 CHECK (rejected_quantity >= 0),
    unit_price numeric NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 6. Purchase Bills
CREATE TABLE IF NOT EXISTS public.inventory_purchase_bills (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    purchase_order_id uuid REFERENCES public.inventory_purchase_orders(id) ON DELETE RESTRICT,
    grn_id uuid REFERENCES public.inventory_purchase_grns(id) ON DELETE RESTRICT,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE RESTRICT,
    bill_number text NOT NULL,
    supplier_invoice_number text,
    bill_date date NOT NULL,
    due_date date,
    subtotal numeric DEFAULT 0,
    tax numeric DEFAULT 0,
    discount numeric DEFAULT 0,
    additional_charges numeric DEFAULT 0,
    total numeric DEFAULT 0,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'pending_payment', 'partially_paid', 'paid', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, bill_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_purchase_bill_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    bill_id uuid NOT NULL REFERENCES public.inventory_purchase_bills(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
    quantity numeric NOT NULL CHECK (quantity > 0),
    unit_price numeric NOT NULL DEFAULT 0,
    tax_rate numeric DEFAULT 0,
    discount_amount numeric DEFAULT 0,
    total_price numeric NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- 7. Purchase Returns
CREATE TABLE IF NOT EXISTS public.inventory_purchase_returns (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    store_id uuid NOT NULL REFERENCES public.inventory_stores(id) ON DELETE RESTRICT,
    purchase_order_id uuid REFERENCES public.inventory_purchase_orders(id) ON DELETE RESTRICT,
    grn_id uuid REFERENCES public.inventory_purchase_grns(id) ON DELETE RESTRICT,
    supplier_id uuid NOT NULL REFERENCES public.inventory_suppliers(id) ON DELETE RESTRICT,
    return_number text NOT NULL,
    reason text,
    returned_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
    status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'processed', 'cancelled')),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(school_id, return_number)
);

CREATE TABLE IF NOT EXISTS public.inventory_purchase_return_items (
    id uuid DEFAULT gen_random_uuid() PRIMARY KEY,
    return_id uuid NOT NULL REFERENCES public.inventory_purchase_returns(id) ON DELETE CASCADE,
    item_id uuid NOT NULL REFERENCES public.inventory_items(id) ON DELETE RESTRICT,
    grn_item_id uuid REFERENCES public.inventory_purchase_grn_items(id) ON DELETE SET NULL,
    returned_quantity numeric NOT NULL CHECK (returned_quantity > 0),
    unit_price numeric NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- View: Unified Purchase Workflow
CREATE OR REPLACE VIEW public.vw_purchase_workflow AS
SELECT 
    po.id as purchase_order_id,
    po.order_number,
    po.school_id,
    po.store_id,
    s.name as store_name,
    po.supplier_id,
    sup.name as supplier_name,
    po.requirement_id,
    req.requirement_number,
    po.quotation_id,
    quot.quotation_number,
    po.subtotal,
    po.tax,
    po.discount,
    po.total,
    po.status as po_status,
    po.created_at,
    -- Aggregated documents for this PO
    (
        SELECT jsonb_agg(jsonb_build_object('id', grn.id, 'number', grn.grn_number, 'status', grn.status))
        FROM public.inventory_purchase_grns grn
        WHERE grn.purchase_order_id = po.id
    ) as grns,
    (
        SELECT jsonb_agg(jsonb_build_object('id', bill.id, 'number', bill.bill_number, 'status', bill.status))
        FROM public.inventory_purchase_bills bill
        WHERE bill.purchase_order_id = po.id
    ) as bills,
    (
        SELECT jsonb_agg(jsonb_build_object('id', ret.id, 'number', ret.return_number, 'status', ret.status))
        FROM public.inventory_purchase_returns ret
        WHERE ret.purchase_order_id = po.id
    ) as returns,
    -- Workflow Stage Calculation
    CASE
        WHEN po.status = 'cancelled' THEN 'cancelled'
        WHEN po.status = 'completed' THEN 'completed'
        WHEN EXISTS (
            SELECT 1 FROM public.inventory_purchase_bills b WHERE b.purchase_order_id = po.id AND b.status = 'pending_payment'
        ) THEN 'bill_pending'
        WHEN EXISTS (
            SELECT 1 FROM public.inventory_purchase_grns g WHERE g.purchase_order_id = po.id AND g.status = 'processed'
        ) THEN 'goods_received'
        WHEN po.status = 'in_progress' THEN 'in_progress'
        WHEN po.status = 'approved' THEN 'approved'
        ELSE 'draft'
    END as workflow_stage
FROM public.inventory_purchase_orders po
LEFT JOIN public.inventory_stores s ON po.store_id = s.id
LEFT JOIN public.inventory_suppliers sup ON po.supplier_id = sup.id
LEFT JOIN public.inventory_purchase_requirements req ON po.requirement_id = req.id
LEFT JOIN public.inventory_quotations quot ON po.quotation_id = quot.id;

-- RLS
ALTER TABLE public.inventory_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_requirements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_requirement_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_quotations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_quotation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_grns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_grn_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_bill_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_returns ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchase_return_items ENABLE ROW LEVEL SECURITY;

-- Note: RLS policies here would match existing inventory_stores access
-- We assume basic school_id isolation for brevity.

CREATE POLICY "Users can access their school suppliers" ON public.inventory_suppliers
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access their school requirements" ON public.inventory_purchase_requirements
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access items of requirements they can access" ON public.inventory_purchase_requirement_items
    FOR ALL USING (requirement_id IN (SELECT id FROM public.inventory_purchase_requirements WHERE school_id = (auth.jwt() ->> 'school_id')::uuid));

CREATE POLICY "Users can access their school quotations" ON public.inventory_quotations
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access items of quotations they can access" ON public.inventory_quotation_items
    FOR ALL USING (quotation_id IN (SELECT id FROM public.inventory_quotations WHERE school_id = (auth.jwt() ->> 'school_id')::uuid));

CREATE POLICY "Users can access their school purchase orders" ON public.inventory_purchase_orders
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access items of POs they can access" ON public.inventory_purchase_order_items
    FOR ALL USING (purchase_order_id IN (SELECT id FROM public.inventory_purchase_orders WHERE school_id = (auth.jwt() ->> 'school_id')::uuid));

CREATE POLICY "Users can access their school GRNs" ON public.inventory_purchase_grns
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access items of GRNs they can access" ON public.inventory_purchase_grn_items
    FOR ALL USING (grn_id IN (SELECT id FROM public.inventory_purchase_grns WHERE school_id = (auth.jwt() ->> 'school_id')::uuid));

CREATE POLICY "Users can access their school bills" ON public.inventory_purchase_bills
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access items of bills they can access" ON public.inventory_purchase_bill_items
    FOR ALL USING (bill_id IN (SELECT id FROM public.inventory_purchase_bills WHERE school_id = (auth.jwt() ->> 'school_id')::uuid));

CREATE POLICY "Users can access their school returns" ON public.inventory_purchase_returns
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE POLICY "Users can access items of returns they can access" ON public.inventory_purchase_return_items
    FOR ALL USING (return_id IN (SELECT id FROM public.inventory_purchase_returns WHERE school_id = (auth.jwt() ->> 'school_id')::uuid));

-- ---------------------------------------------------------------------------
-- 8. Purchase order numbering + atomic create RPC.
--
-- 0085/0086 defined the purchasing tables but never an RPC to create a PO —
-- 0077's inventory_create_purchase_order targeted the now-retired 0076 shape.
-- This is that RPC's replacement, against this file's table shape, mirroring
-- inventory_transfer_sequences/inventory_create_item_transfer (0078): one
-- counter row per school per year, and one function call inserts the header
-- and every line together.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.inventory_po_sequences (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    school_id uuid NOT NULL REFERENCES public.schools(id) ON DELETE CASCADE,
    year_label text NOT NULL,
    next_number int NOT NULL DEFAULT 1 CHECK (next_number >= 1),
    updated_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (school_id, year_label)
);

ALTER TABLE public.inventory_po_sequences ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can access their school PO sequence" ON public.inventory_po_sequences
    FOR ALL USING (school_id = (auth.jwt() ->> 'school_id')::uuid);

CREATE OR REPLACE FUNCTION public.next_inventory_po_number(p_school_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_year text := to_char(current_date, 'YYYY');
  v_next int;
BEGIN
  INSERT INTO public.inventory_po_sequences (school_id, year_label, next_number)
  VALUES (p_school_id, v_year, 2)
  ON CONFLICT (school_id, year_label)
  DO UPDATE SET next_number = inventory_po_sequences.next_number + 1, updated_at = now()
  RETURNING next_number - 1 INTO v_next;

  RETURN 'PO-' || v_year || '-' || lpad(v_next::text, 5, '0');
END $$;

REVOKE ALL ON FUNCTION public.next_inventory_po_number(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.next_inventory_po_number(uuid) TO authenticated;

CREATE OR REPLACE FUNCTION public.inventory_create_purchase_order(
  p_store_id uuid,
  p_supplier_id uuid,
  p_quotation_id uuid,
  p_requirement_id uuid,
  p_expected_delivery_date date,
  p_payment_terms text,
  p_delivery_terms text,
  p_reference_number text,
  p_currency text,
  p_notes text,
  p_items jsonb
) RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER SET search_path = public AS $$
DECLARE
  v_school_id uuid := public.current_school_id();
  v_po_id uuid;
  v_number text;
  v_item jsonb;
  v_qty numeric;
  v_price numeric;
  v_tax_rate numeric;
  v_discount numeric;
  v_pre_tax numeric;
  v_line_total numeric;
  v_subtotal numeric := 0;
  v_tax_total numeric := 0;
  v_discount_total numeric := 0;
BEGIN
  IF v_school_id IS NULL THEN
    RAISE EXCEPTION 'No active school in session';
  END IF;
  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Purchase order must have at least one line item';
  END IF;

  v_number := public.next_inventory_po_number(v_school_id);

  INSERT INTO public.inventory_purchase_orders (
    school_id, store_id, supplier_id, quotation_id, requirement_id, order_number,
    expected_delivery_date, payment_terms, delivery_terms, reference_number, currency, notes, created_by
  ) VALUES (
    v_school_id, p_store_id, p_supplier_id, p_quotation_id, p_requirement_id, v_number,
    p_expected_delivery_date, p_payment_terms, p_delivery_terms, p_reference_number,
    coalesce(p_currency, 'INR'), p_notes, auth.uid()
  ) RETURNING id INTO v_po_id;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_qty := (v_item ->> 'ordered_quantity')::numeric;
    v_price := (v_item ->> 'unit_price')::numeric;
    v_tax_rate := coalesce((v_item ->> 'tax_rate')::numeric, 0);
    v_discount := coalesce((v_item ->> 'discount_amount')::numeric, 0);

    IF v_qty <= 0 THEN
      RAISE EXCEPTION 'Quantity must be positive';
    END IF;

    v_pre_tax := (v_qty * v_price) - v_discount;
    v_line_total := v_pre_tax + (v_pre_tax * v_tax_rate / 100);

    INSERT INTO public.inventory_purchase_order_items (
      purchase_order_id, item_id, ordered_quantity, unit_price, tax_rate, discount_amount, total_price
    ) VALUES (
      v_po_id, (v_item ->> 'item_id')::uuid, v_qty, v_price, v_tax_rate, v_discount, v_line_total
    );

    v_subtotal := v_subtotal + (v_qty * v_price);
    v_discount_total := v_discount_total + v_discount;
    v_tax_total := v_tax_total + (v_line_total - v_pre_tax);
  END LOOP;

  UPDATE public.inventory_purchase_orders
     SET subtotal = v_subtotal,
         discount = v_discount_total,
         tax = v_tax_total,
         total = v_subtotal - v_discount_total + v_tax_total
   WHERE id = v_po_id;

  RETURN v_po_id;
END $$;

REVOKE ALL ON FUNCTION public.inventory_create_purchase_order(uuid, uuid, uuid, uuid, date, text, text, text, text, text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.inventory_create_purchase_order(uuid, uuid, uuid, uuid, date, text, text, text, text, text, jsonb) TO authenticated;

notify pgrst, 'reload schema';
