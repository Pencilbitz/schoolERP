-- 0101_fix_purchasing_rls_and_po_rpc.sql
--
-- 0085_purchasing_tables.sql hand-rolled its own RLS policies keyed on
-- `(auth.jwt() ->> 'school_id')::uuid` instead of the standard
-- `apply_tenant_rls()` helper (0001_foundation.sql) every other tenant table
-- in this schema uses. Nothing in this app ever puts a `school_id` custom
-- claim into the JWT — tenancy is resolved via `current_school_id()`, which
-- reads `profiles.school_id` for the signed-in user (see 0001, lines
-- 107-110). `auth.jwt() ->> 'school_id'` is therefore always NULL, so
-- `school_id = NULL` never matches and every one of these policies denies
-- all access, for every school, on every operation. This is the reason the
-- entire supplier/purchasing workflow (inventory_suppliers,
-- inventory_purchase_orders, inventory_purchase_grns, ...) reads/writes
-- nothing regardless of any application-level fix: RLS blocks the request
-- before it gets that far. Replace with the standard helper for tables that
-- carry `school_id` directly, and a `current_school_id()`-based subquery
-- (matching the shape 0085 already used) for line-item tables that don't.

-- Tables with their own `school_id` column: apply the standard 4-policy set.
select public.apply_tenant_rls('inventory_suppliers', 'inventory');
select public.apply_tenant_rls('inventory_purchase_requirements', 'inventory');
select public.apply_tenant_rls('inventory_quotations', 'inventory');
select public.apply_tenant_rls('inventory_purchase_orders', 'inventory');
select public.apply_tenant_rls('inventory_purchase_grns', 'inventory');
select public.apply_tenant_rls('inventory_purchase_bills', 'inventory');
select public.apply_tenant_rls('inventory_purchase_returns', 'inventory');
select public.apply_tenant_rls('inventory_po_sequences', 'inventory');

-- Line-item tables carry no `school_id` of their own — scope through the
-- parent header, same structure 0085 used, just fixed to use
-- current_school_id() instead of the dead JWT claim.
drop policy if exists "Users can access items of requirements they can access" on public.inventory_purchase_requirement_items;
create policy "inventory_purchase_requirement_items_all" on public.inventory_purchase_requirement_items
  for all to authenticated
  using (requirement_id in (
    select id from public.inventory_purchase_requirements where school_id = (select public.current_school_id())
  ))
  with check (requirement_id in (
    select id from public.inventory_purchase_requirements where school_id = (select public.current_school_id())
  ));

drop policy if exists "Users can access items of quotations they can access" on public.inventory_quotation_items;
create policy "inventory_quotation_items_all" on public.inventory_quotation_items
  for all to authenticated
  using (quotation_id in (
    select id from public.inventory_quotations where school_id = (select public.current_school_id())
  ))
  with check (quotation_id in (
    select id from public.inventory_quotations where school_id = (select public.current_school_id())
  ));

drop policy if exists "Users can access items of POs they can access" on public.inventory_purchase_order_items;
create policy "inventory_purchase_order_items_all" on public.inventory_purchase_order_items
  for all to authenticated
  using (purchase_order_id in (
    select id from public.inventory_purchase_orders where school_id = (select public.current_school_id())
  ))
  with check (purchase_order_id in (
    select id from public.inventory_purchase_orders where school_id = (select public.current_school_id())
  ));

drop policy if exists "Users can access items of GRNs they can access" on public.inventory_purchase_grn_items;
create policy "inventory_purchase_grn_items_all" on public.inventory_purchase_grn_items
  for all to authenticated
  using (grn_id in (
    select id from public.inventory_purchase_grns where school_id = (select public.current_school_id())
  ))
  with check (grn_id in (
    select id from public.inventory_purchase_grns where school_id = (select public.current_school_id())
  ));

drop policy if exists "Users can access items of bills they can access" on public.inventory_purchase_bill_items;
create policy "inventory_purchase_bill_items_all" on public.inventory_purchase_bill_items
  for all to authenticated
  using (bill_id in (
    select id from public.inventory_purchase_bills where school_id = (select public.current_school_id())
  ))
  with check (bill_id in (
    select id from public.inventory_purchase_bills where school_id = (select public.current_school_id())
  ));

drop policy if exists "Users can access items of returns they can access" on public.inventory_purchase_return_items;
create policy "inventory_purchase_return_items_all" on public.inventory_purchase_return_items
  for all to authenticated
  using (return_id in (
    select id from public.inventory_purchase_returns where school_id = (select public.current_school_id())
  ))
  with check (return_id in (
    select id from public.inventory_purchase_returns where school_id = (select public.current_school_id())
  ));

-- ---------------------------------------------------------------------------
-- inventory_create_purchase_order (0085) never accepted a shipping charge,
-- so the amount the New Purchase Order form shows and lets a user enter in
-- its "Shipping" field was silently dropped — never sent to the RPC, never
-- persisted, and never included in the stored `total`. Add it as a trailing
-- optional parameter (keeps every existing caller working unchanged) and
-- fold it into the total the same way the rest of the function computes it.
-- ---------------------------------------------------------------------------
-- CREATE OR REPLACE keys on the parameter list, so adding a trailing
-- parameter would create a second overload rather than replace the
-- original — drop the 11-arg version explicitly so only one remains.
DROP FUNCTION IF EXISTS public.inventory_create_purchase_order(uuid, uuid, uuid, uuid, date, text, text, text, text, text, jsonb);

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
  p_items jsonb,
  p_shipping numeric DEFAULT 0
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
         shipping = coalesce(p_shipping, 0),
         total = v_subtotal - v_discount_total + v_tax_total + coalesce(p_shipping, 0)
   WHERE id = v_po_id;

  RETURN v_po_id;
END $$;

REVOKE ALL ON FUNCTION public.inventory_create_purchase_order(uuid, uuid, uuid, uuid, date, text, text, text, text, text, jsonb, numeric) FROM public;
GRANT EXECUTE ON FUNCTION public.inventory_create_purchase_order(uuid, uuid, uuid, uuid, date, text, text, text, text, text, jsonb, numeric) TO authenticated;

notify pgrst, 'reload schema';
