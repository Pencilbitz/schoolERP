'use server';

import { revalidatePath } from 'next/cache';

import { failed, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { PurchaseOrderSchema } from './schema';

const PURCHASE_PATHS = ['/purchases', '/purchases/orders'];

/**
 * Raises a purchase order through `inventory_create_purchase_order` (0085)
 * rather than two inserts, so the order and its lines arrive together or not
 * at all.
 *
 * The number and the money are the function's business, not this action's: it
 * draws the PO number from the school's sequence and computes
 * subtotal/tax/discount/total from the lines it was handed. School comes from
 * `current_school_id()` inside the function, which is why nothing here looks a
 * profile up to pass one in.
 */
export async function createPurchaseOrder(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = PurchaseOrderSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const values = parsed.data;

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { data: poId, error } = await supabase.rpc('inventory_create_purchase_order', {
      p_store_id: values.store_id,
      p_supplier_id: values.supplier_id,
      p_quotation_id: values.quotation_id ?? null,
      p_requirement_id: values.requirement_id ?? null,
      p_expected_delivery_date: values.expected_delivery_date ?? null,
      p_payment_terms: values.payment_terms ?? null,
      p_delivery_terms: values.delivery_terms ?? null,
      p_reference_number: values.reference_number ?? null,
      p_currency: values.currency,
      p_notes: values.notes ?? null,
      p_items: values.items.map((item) => ({
        item_id: item.item_id,
        ordered_quantity: item.ordered_quantity,
        unit_price: item.unit_price,
        tax_rate: item.tax_rate,
        discount_amount: item.discount_amount,
      })),
    });

    if (error) return failed(error, { action: 'createPurchaseOrder' });
    return ok({ id: poId });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createPurchaseOrder' });
  } finally {
    for (const path of PURCHASE_PATHS) revalidatePath(path);
  }
}
