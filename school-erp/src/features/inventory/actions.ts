'use server';

import { revalidatePath } from 'next/cache';

import { createCrudActions } from '@/lib/actions/crud';
import {
  describeError,
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  refusal,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import {
  adjustmentSchema,
  categorySchema,
  createItemWithDetailsSchema,
  itemSchema,
  itemStoreSchema,
  kitSchema,
  openingStockSchema,
  purchaseRequestDecisionSchema,
  purchaseRequestSchema,
  recipeSchema,
  storeSchema,
  subCategorySchema,
  assetLocationSchema,
} from '@/features/inventory/schema';
import { INVENTORY_PATHS } from '@/features/inventory/paths';

/**
 * Day 1 masters go through `createCrudActions`, which stamps `school_id` from
 * the session and turns a unique violation into a sentence. Opening Stock gets
 * a hand-written action because it only ever edits an existing mapping row —
 * it has no create/delete of its own.
 */

const categories = createCrudActions({
  table: 'inventory_categories',
  page: 'inventory',
  schema: categorySchema,
  revalidate: INVENTORY_PATHS,
  label: 'category',
});
export const createCategory = categories.create;
export const updateCategory = categories.update;
export const deleteCategory = categories.remove;

const subCategories = createCrudActions({
  table: 'inventory_sub_categories',
  page: 'inventory',
  schema: subCategorySchema,
  revalidate: INVENTORY_PATHS,
  label: 'sub-category',
});
export const createSubCategory = subCategories.create;
export const updateSubCategory = subCategories.update;
export const deleteSubCategory = subCategories.remove;

const items = createCrudActions({
  table: 'inventory_items',
  page: 'inventory',
  schema: itemSchema,
  revalidate: INVENTORY_PATHS,
  label: 'item',
});
export const createItem = items.create;
export const updateItem = items.update;
export const deleteItem = items.remove;

export async function toggleItemStatus(id: string, is_active: boolean): Promise<ActionResult<void>> {
  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();
  const { error } = await supabase
    .from('inventory_items')
    .update({ is_active })
    .eq('id', id)
    .eq('school_id', schoolId);

  if (error) return failed(error, { action: 'toggleItemStatus' });
  INVENTORY_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function toggleItemOnline(id: string, show_online: boolean): Promise<ActionResult<void>> {
  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();
  const { error } = await supabase
    .from('inventory_items')
    .update({ show_online })
    .eq('id', id)
    .eq('school_id', schoolId);

  if (error) return failed(error, { action: 'toggleItemOnline' });
  INVENTORY_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function createItemWithDetails(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = createItemWithDetailsSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { item, variants = [], tags = [] } = parsed.data;

  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  // 1. Insert item
  const { data: itemData, error: itemError } = await supabase
    .from('inventory_items')
    .insert({ ...item, school_id: schoolId })
    .select('id')
    .single();

  if (itemError) return failed(itemError, { action: 'createItemWithDetails' });
  const itemId = itemData.id;

  // 2. Insert tags
  if (tags.length > 0) {
    const tagInserts = tags.map((t) => ({
      item_id: itemId,
      school_id: schoolId,
      tag: t.tag,
    }));
    const { error: tagError } = await supabase.from('inventory_item_tags').insert(tagInserts);
    if (tagError) console.error('Failed to insert tags:', tagError); // Non-fatal for now
  }

  // 3. Insert variants
  if (variants.length > 0) {
    const variantInserts = variants.map((v) => ({
      ...v,
      item_id: itemId,
      school_id: schoolId,
    }));
    const { error: variantError } = await supabase.from('inventory_item_variants').insert(variantInserts);
    if (variantError) console.error('Failed to insert variants:', variantError);
  }

  INVENTORY_PATHS.forEach((path) => revalidatePath(path));
  return ok({ id: itemId });
}


const stores = createCrudActions({
  table: 'inventory_stores',
  page: 'inventory',
  schema: storeSchema,
  revalidate: INVENTORY_PATHS,
  label: 'store',
});
export const createStore = stores.create;
export const updateStore = stores.update;
export const deleteStore = stores.remove;

const itemStores = createCrudActions({
  table: 'inventory_item_stores',
  page: 'inventory',
  schema: itemStoreSchema,
  revalidate: INVENTORY_PATHS,
  label: 'item–store mapping',
});
export const createItemStore = itemStores.create;
export const updateItemStore = itemStores.update;
export const deleteItemStore = itemStores.remove;

/* -------------------------------------------------------------------------- */
/* Opening stock                                                              */
/* -------------------------------------------------------------------------- */

/** Edits qty/rate/batch/expiry on a mapping that already exists. */
export async function updateOpeningStock(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = openingStockSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('inventory_item_stores')
      .update(parsed.data)
      .eq('id', id);

    if (error) return failed(error, { action: 'updateOpeningStock' });

    for (const path of INVENTORY_PATHS) revalidatePath(path);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateOpeningStock' });
  }
}

/* -------------------------------------------------------------------------- */
/* Kits                                                                       */
/*                                                                             */
/* Header plus a line-item table, so neither fits createCrudActions: saving   */
/* means writing the kit row and then replacing its components. Delete-all-   */
/* then-insert is safe here — unlike fee schedule instalments, nothing else   */
/* ever references a kit_items/recipe_ingredients row by id.                  */
/* -------------------------------------------------------------------------- */

export async function saveKit(id: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = kitSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { items: lines, ...record } = parsed.data;

  try {
    const session = await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const written = id
      ? await supabase.from('inventory_kits').update(record).eq('id', id).select('id').single()
      : await supabase
          .from('inventory_kits')
          .insert({ ...record, school_id: session.schoolId })
          .select('id')
          .single();

    if (written.error) return fail(written.error.code === '23505' ? 'That kit code already exists.' : describeError(written.error));
    const kitId = written.data.id;

    const cleared = await supabase.from('inventory_kit_items').delete().eq('kit_id', kitId);
    if (cleared.error) return failed(cleared.error, { action: 'saveKit' });

    const { error: insertError } = await supabase.from('inventory_kit_items').insert(
      lines.map((line) => ({ ...line, kit_id: kitId, school_id: session.schoolId })),
    );
    if (insertError) return failed(insertError, { action: 'saveKit' });

    return ok({ id: kitId });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveKit' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

export async function deleteKit(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('inventory_kits').delete().eq('id', id);
    if (error) {
      return refusal(error,
        error.code === '23503' ? 'This kit is still in use and cannot be deleted.' : describeError(error),
        { action: 'deleteKit' },
      );
    }
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteKit' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

/* -------------------------------------------------------------------------- */
/* Recipes                                                                     */
/* -------------------------------------------------------------------------- */

export async function saveRecipe(id: string | null, input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = recipeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { ingredients: lines, ...record } = parsed.data;

  try {
    const session = await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const written = id
      ? await supabase.from('inventory_recipes').update(record).eq('id', id).select('id').single()
      : await supabase
          .from('inventory_recipes')
          .insert({ ...record, school_id: session.schoolId })
          .select('id')
          .single();

    if (written.error) return fail(written.error.code === '23505' ? 'That recipe code already exists.' : describeError(written.error));
    const recipeId = written.data.id;

    const cleared = await supabase.from('inventory_recipe_ingredients').delete().eq('recipe_id', recipeId);
    if (cleared.error) return failed(cleared.error, { action: 'saveRecipe' });

    const { error: insertError } = await supabase.from('inventory_recipe_ingredients').insert(
      lines.map((line) => ({ ...line, recipe_id: recipeId, school_id: session.schoolId })),
    );
    if (insertError) return failed(insertError, { action: 'saveRecipe' });

    return ok({ id: recipeId });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'saveRecipe' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

export async function deleteRecipe(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('inventory_recipes').delete().eq('id', id);
    if (error) {
      return refusal(error,
        error.code === '23503' ? 'This recipe is still in use and cannot be deleted.' : describeError(error),
        { action: 'deleteRecipe' },
      );
    }
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteRecipe' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

/* -------------------------------------------------------------------------- */
/* Stock ledger — Inventory Adjustments                                      */
/*                                                                             */
/* Goes through a database function (0074) rather than a table insert: an     */
/* adjustment checks the running total against `allow_negative_stock` before  */
/* writing one, which is not a thing a client-side insert can do atomically.  */
/* `opening_qty` on `inventory_item_stores` is never touched here — current   */
/* stock is opening plus the ledger, always (see `inventory_current_stock`).  */
/*                                                                             */
/* Item Transfer's own multi-item workflow lives in                          */
/* `item-transfer-actions.ts`, on top of the same ledger via 0078's           */
/* `inventory_transition_item_transfer`.                                     */
/* -------------------------------------------------------------------------- */

export async function adjustStock(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = adjustmentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('inventory_submit_adjustment', {
      p_store_id: parsed.data.store_id,
      p_type: parsed.data.adjustment_type,
      p_reason: parsed.data.reason,
      p_date: parsed.data.adjustment_date,
      p_notes: parsed.data.notes || null,
      p_reference: parsed.data.reference_number || null,
      p_items: parsed.data.items,
    });

    if (error) return failed(error, { action: 'adjustStock' });

    await warnAboutLowStock(
      supabase,
      parsed.data.store_id,
      parsed.data.items.map((line) => line.item_id),
    );

    return ok({ id: data });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'adjustStock' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

/**
 * Tell the storekeeper when an item has just fallen through its floor.
 *
 * ── Why it is checked AFTER the movement and only for what moved ──────────
 * "Below the reorder level" is a property of the stock as it now stands, which
 * only the view knows — the adjustment carries a delta, not a balance. And an
 * item nobody touched cannot have crossed anything, so re-checking the whole
 * store on every issue would be a full scan to re-announce the same three
 * items every day.
 *
 * ── Why this can still repeat ─────────────────────────────────────────────
 * An item that stays below its floor is announced again the next time it
 * moves. That is deliberate: the alternative is remembering that we have
 * already said it, and a school that ordered nothing for a fortnight would
 * hear about the shortage exactly once, in a message nobody acted on. The
 * frequency is bounded by movements, not by a timer.
 */
async function warnAboutLowStock(
  supabase: Awaited<ReturnType<typeof createClient>>,
  storeId: string,
  itemIds: string[],
): Promise<void> {
  if (itemIds.length === 0) return;

  const { data: rows } = await supabase
    .from('vw_inventory_stock_status')
    .select('item_id, item_name, current_stock, minimum_stock')
    .eq('store_id', storeId)
    .in('item_id', itemIds);

  for (const row of rows ?? []) {
    const floor = Number(row.minimum_stock) || 0;
    if (floor <= 0) continue;
    if (Number(row.current_stock) > floor) continue;

    notifyAlert('inventory.low_stock', {
      entity: { type: 'inventory_items', id: row.item_id },
      link: '/inventory/stock',
      vars: {
        item_name: row.item_name,
        quantity: String(row.current_stock),
        reorder_level: String(floor),
      },
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Purchase Request                                                           */
/*                                                                             */
/* A department asking for items — no vendor, no PO, no stock movement. Only  */
/* create and decide exist: a submitted request is not edited, and there is   */
/* no separate "approver" role yet, so deciding is gated on the same          */
/* `inventory` edit grant as everything else here. Narrowing that to a real   */
/* approver role is future work, not a gap this action should paper over with */
/* a fake check.                                                              */
/* -------------------------------------------------------------------------- */

export async function createPurchaseRequest(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = purchaseRequestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  const { items: lines, ...record } = parsed.data;

  try {
    const session = await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const written = await supabase
      .from('inventory_purchase_requests')
      .insert({ ...record, school_id: session.schoolId, requested_by: session.userId })
      .select('id')
      .single();

    if (written.error) {
      return refusal(written.error,
        written.error.code === '23505' ? 'That request code already exists.' : describeError(written.error),
        { action: 'createPurchaseRequest' },
      );
    }
    const requestId = written.data.id;

    const { error: insertError } = await supabase.from('inventory_purchase_request_items').insert(
      lines.map((line) => ({ ...line, request_id: requestId, school_id: session.schoolId })),
    );
    if (insertError) return failed(insertError, { action: 'createPurchaseRequest' });

    return ok({ id: requestId });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createPurchaseRequest' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

export async function decidePurchaseRequest(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = purchaseRequestDecisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('inventory_purchase_requests')
      .update({
        status: parsed.data.status,
        decision_notes: parsed.data.decision_notes || null,
        decided_by: session.userId,
        decided_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('status', 'pending');

    if (error) return failed(error, { action: 'decidePurchaseRequest' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'decidePurchaseRequest' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

export async function deletePurchaseRequest(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('inventory_purchase_requests')
      .delete()
      .eq('id', id)
      .eq('status', 'pending');

    if (error) return failed(error, { action: 'deletePurchaseRequest' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deletePurchaseRequest' });
  } finally {
    for (const path of INVENTORY_PATHS) revalidatePath(path);
  }
}

/* -------------------------------------------------------------------------- */
/* Asset Locations                                                            */
/* -------------------------------------------------------------------------- */

const assetLocations = createCrudActions({
  table: 'asset_locations',
  page: 'inventory',
  schema: assetLocationSchema,
  revalidate: INVENTORY_PATHS,
  label: 'location',
});
export const createAssetLocation = assetLocations.create;
export const updateAssetLocation = assetLocations.update;
export const deleteAssetLocation = assetLocations.remove;
