'use server';

import { createClient } from '@/lib/supabase/server';
import { requirePage } from '@/lib/auth/session';
import { revalidatePath } from 'next/cache';
import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { supplierSchema, supplierItemSchema } from './schema';
import { z } from 'zod';

const SUPPLIER_PATHS = [
  '/inventory/suppliers',
  '/purchases',
  '/purchases/payments',
  '/purchases/grn',
];

const supplierItemsSchema = z.array(supplierItemSchema);

export async function createSupplierWithDetails(data: unknown): Promise<ActionResult<{ id: string }>> {
  const { supplier: supplierInput, items: itemsInput } = (data ?? {}) as { supplier?: unknown; items?: unknown };

  const parseResult = supplierSchema.safeParse(supplierInput);
  if (!parseResult.success) return invalid(parseResult.error);

  const itemsResult = supplierItemsSchema.safeParse(itemsInput ?? []);
  if (!itemsResult.success) return invalid(itemsResult.error);

  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const supplierData = parseResult.data;

  // Unique supplier_code check — the DB constraint would also catch this,
  // but this gives a friendlier message than a raw 23505.
  const { count, error: countError } = await supabase
    .from('inventory_suppliers')
    .select('id', { count: 'exact', head: true })
    .eq('school_id', schoolId)
    .eq('supplier_code', supplierData.supplier_code);

  if (countError) return failed(countError, { action: 'createSupplierWithDetails' });
  if (count && count > 0) return fail('Supplier code already exists.');

  const { data: insertedSupplier, error: insertError } = await supabase
    .from('inventory_suppliers')
    .insert({ ...supplierData, school_id: schoolId })
    .select('id')
    .single();

  if (insertError) return failed(insertError, { action: 'createSupplierWithDetails' });
  const supplierId = insertedSupplier.id;

  if (itemsResult.data.length > 0) {
    const itemInserts = itemsResult.data.map((item) => ({
      supplier_id: supplierId,
      item_id: item.item_id,
      school_id: schoolId,
    }));

    const { error: itemsError } = await supabase.from('inventory_supplier_items').insert(itemInserts);
    if (itemsError) console.error('Failed to link items', itemsError);
  }

  SUPPLIER_PATHS.forEach((path) => revalidatePath(path));
  return ok({ id: supplierId });
}

export async function updateSupplierWithDetails(id: string, data: unknown): Promise<ActionResult<void>> {
  const { supplier: supplierInput, items: itemsInput } = (data ?? {}) as { supplier?: unknown; items?: unknown };

  const parseResult = supplierSchema.safeParse(supplierInput);
  if (!parseResult.success) return invalid(parseResult.error);

  const itemsResult = supplierItemsSchema.safeParse(itemsInput ?? []);
  if (!itemsResult.success) return invalid(itemsResult.error);

  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const supplierData = parseResult.data;
  const { id: _, ...updateData } = supplierData as any;

  const { count, error: countError } = await supabase
    .from('inventory_suppliers')
    .select('id', { count: 'exact', head: true })
    .eq('school_id', schoolId)
    .eq('supplier_code', supplierData.supplier_code)
    .neq('id', id);

  if (countError) return failed(countError, { action: 'updateSupplierWithDetails' });
  if (count && count > 0) return fail('Supplier code already exists.');

  const { error: updateError } = await supabase
    .from('inventory_suppliers')
    .update(updateData)
    .eq('id', id)
    .eq('school_id', schoolId);

  if (updateError) return failed(updateError, { action: 'updateSupplierWithDetails' });

  // Sync items — delete all and re-insert.
  const { error: clearError } = await supabase
    .from('inventory_supplier_items')
    .delete()
    .eq('supplier_id', id)
    .eq('school_id', schoolId);
  if (clearError) return failed(clearError, { action: 'updateSupplierWithDetails' });

  if (itemsResult.data.length > 0) {
    const itemInserts = itemsResult.data.map((item) => ({
      supplier_id: id,
      item_id: item.item_id,
      school_id: schoolId,
    }));
    const { error: itemsError } = await supabase.from('inventory_supplier_items').insert(itemInserts);
    if (itemsError) return failed(itemsError, { action: 'updateSupplierWithDetails' });
  }

  SUPPLIER_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function toggleSupplierStatus(id: string, status: boolean): Promise<ActionResult<void>> {
  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const { error } = await supabase
    .from('inventory_suppliers')
    .update({ status })
    .eq('id', id)
    .eq('school_id', schoolId);

  if (error) return failed(error, { action: 'toggleSupplierStatus' });
  SUPPLIER_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function deleteSupplier(id: string): Promise<ActionResult<void>> {
  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const { error } = await supabase
    .from('inventory_suppliers')
    .delete()
    .eq('id', id)
    .eq('school_id', schoolId);

  if (error) return failed(error, { action: 'deleteSupplier' });
  SUPPLIER_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}
