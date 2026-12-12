'use server';

import { revalidatePath } from 'next/cache';

import { customBarcodeSchema } from '@/features/inventory/schema';
import { INVENTORY_PATHS } from '@/features/inventory/paths';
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

/**
 * Generate Barcode's actions. Both mutations go through a database function
 * (0080) rather than a table update: bulk generation needs to allocate a
 * value per item atomically and report partial failure, and the custom path
 * needs the real unique constraint to be the thing that decides "does this
 * value already exist" — a client-side check alone cannot make that promise.
 */

function refresh() {
  for (const path of INVENTORY_PATHS) revalidatePath(path);
}

export interface BarcodeGenerationOutcome {
  item_id: string;
  code?: string;
  barcode?: string;
  error?: string;
}

export interface BarcodeGenerationResult {
  generated: BarcodeGenerationOutcome[];
  skipped: BarcodeGenerationOutcome[];
  failed: BarcodeGenerationOutcome[];
}

export async function generateItemBarcodes(
  itemIds: string[],
  force: boolean,
): Promise<ActionResult<BarcodeGenerationResult>> {
  if (itemIds.length === 0) return fail('Select at least one item.');

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('inventory_generate_item_barcodes', {
      p_item_ids: itemIds,
      p_force: force,
    });

    if (error) return failed(error, { action: 'generateItemBarcodes' });
    return ok(data as BarcodeGenerationResult);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'generateItemBarcodes' });
  } finally {
    refresh();
  }
}

export async function setCustomItemBarcode(input: unknown): Promise<ActionResult<null>> {
  const parsed = customBarcodeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('inventory_set_item_barcode', {
      p_item_id: parsed.data.item_id,
      p_barcode_value: parsed.data.barcode_value,
      p_reason: null,
    });

    if (error) {
      return refusal(error,
        error.code === '23505' ? 'That barcode value is already in use.' : describeError(error),
        { action: 'setCustomItemBarcode' },
      );
    }
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'setCustomItemBarcode' });
  } finally {
    refresh();
  }
}
