'use server';

import { revalidatePath } from 'next/cache';

import { INVENTORY_PATHS } from '@/features/inventory/paths';
import {
  itemTransferSchema,
  itemTransferTransitionSchema,
  type ItemTransferLineInput,
} from '@/features/inventory/schema';
import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * Item Transfer's own actions, separate from the rest of `features/inventory/
 * actions.ts` — this feature is five actions built around one multi-line RPC
 * pattern (0078), distinct enough from the single-table CRUD and header+lines
 * saves already in that file to earn its own home.
 *
 * Every mutation here re-checks `inventory:edit` and goes through a database
 * function, never a direct table write — the RPC is what makes "add at least
 * one item", "source ≠ destination" and (at Complete) "enough stock at the
 * source" hold no matter what the client sent.
 */

function refresh() {
  for (const path of INVENTORY_PATHS) revalidatePath(path);
}

function toRpcItems(items: ItemTransferLineInput[]) {
  return items.map((line) => ({
    item_id: line.item_id,
    quantity: line.quantity,
    unit: line.unit || null,
    batch_number: line.batch_number || null,
    expiry_date: line.expiry_date || null,
    notes: line.notes || null,
  }));
}

export async function createItemTransfer(
  input: unknown,
  submit: boolean,
): Promise<ActionResult<{ id: string }>> {
  const parsed = itemTransferSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();
    const { items, ...record } = parsed.data;

    const { data, error } = await supabase.rpc('inventory_create_item_transfer', {
      p_from_store_id: record.from_store_id,
      p_to_store_id: record.to_store_id,
      p_transfer_date: record.transfer_date,
      p_priority: record.priority,
      p_notes: record.notes || null,
      p_status: submit ? 'pending' : 'draft',
      p_items: toRpcItems(items),
    });

    if (error) return failed(error, { action: 'createItemTransfer' });
    return ok({ id: data as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'createItemTransfer' });
  } finally {
    refresh();
  }
}

export async function updateItemTransferDraft(
  id: string,
  input: unknown,
  submit: boolean,
): Promise<ActionResult<null>> {
  const parsed = itemTransferSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();
    const { items, ...record } = parsed.data;

    const { error } = await supabase.rpc('inventory_update_item_transfer_draft', {
      p_id: id,
      p_from_store_id: record.from_store_id,
      p_to_store_id: record.to_store_id,
      p_transfer_date: record.transfer_date,
      p_priority: record.priority,
      p_notes: record.notes || null,
      p_status: submit ? 'pending' : 'draft',
      p_items: toRpcItems(items),
    });

    if (error) return failed(error, { action: 'updateItemTransferDraft' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'updateItemTransferDraft' });
  } finally {
    refresh();
  }
}

export async function deleteItemTransferDraft(id: string): Promise<ActionResult<null>> {
  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('inventory_transfers')
      .delete()
      .eq('id', id)
      .eq('status', 'draft');

    if (error) return failed(error, { action: 'deleteItemTransferDraft' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'deleteItemTransferDraft' });
  } finally {
    refresh();
  }
}

export async function transitionItemTransfer(id: string, input: unknown): Promise<ActionResult<null>> {
  const parsed = itemTransferTransitionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('inventory_transition_item_transfer', {
      p_id: id,
      p_action: parsed.data.action,
      p_reason: parsed.data.reason || null,
    });

    if (error) return failed(error, { action: 'transitionItemTransfer' });
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'transitionItemTransfer' });
  } finally {
    refresh();
  }
}

/**
 * Reads the source transfer's stores/priority/notes/lines and hands them to
 * the same create RPC a fresh transfer would use — a new id, a new
 * transfer_number, always a draft, never touching inventory.
 */
export async function duplicateItemTransfer(id: string): Promise<ActionResult<{ id: string }>> {
  try {
    await requirePage('inventory', 'edit');
    const supabase = await createClient();

    const { data: source, error: sourceError } = await supabase
      .from('inventory_transfers')
      .select('from_store_id, to_store_id, priority, notes')
      .eq('id', id)
      .single();
    if (sourceError || !source) return fail('The original transfer could not be found.');

    const { data: lines, error: linesError } = await supabase
      .from('inventory_transfer_items')
      .select('item_id, quantity, unit, batch_number, expiry_date, notes')
      .eq('transfer_id', id);
    if (linesError) return failed(linesError, { action: 'duplicateItemTransfer' });
    if (!lines || lines.length === 0) return fail('The original transfer has no items to copy.');

    const { data, error } = await supabase.rpc('inventory_create_item_transfer', {
      p_from_store_id: source.from_store_id,
      p_to_store_id: source.to_store_id,
      p_transfer_date: new Date().toISOString().slice(0, 10),
      p_priority: source.priority,
      p_notes: source.notes,
      p_status: 'draft',
      p_items: lines,
    });

    if (error) return failed(error, { action: 'duplicateItemTransfer' });
    return ok({ id: data as string });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'duplicateItemTransfer' });
  } finally {
    refresh();
  }
}
