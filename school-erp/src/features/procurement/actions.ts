'use server';

import { createClient } from '@/lib/supabase/server';
import { requirePage } from '@/lib/auth/session';
import { revalidatePath } from 'next/cache';
import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import {
  purchaseConfigSchema,
  transactionDateSchema,
  approverSchema,
  autoNumberingSchema,
} from './schema';

const PROCUREMENT_PATHS = [
  '/procurement/settings',
  '/procurement/settings/purchase-configuration',
  '/procurement/settings/transaction-date',
  '/procurement/settings/auto-numbering',
  '/procurement/settings/approvers',
];

export async function savePurchaseConfig(data: unknown): Promise<ActionResult<void>> {
  const parsed = purchaseConfigSchema.safeParse(data);
  if (!parsed.success) return invalid(parsed.error);

  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const { error } = await supabase
    .from('procurement_purchase_config')
    .upsert({ ...parsed.data, school_id: schoolId }, { onConflict: 'school_id' });

  if (error) return failed(error, { action: 'savePurchaseConfig' });

  PROCUREMENT_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function saveTransactionDates(data: unknown[]): Promise<ActionResult<void>> {
  const { schoolId } = await requirePage('inventory', 'edit');

  const parsedData = [];
  for (const item of data) {
    const res = transactionDateSchema.safeParse(item);
    if (!res.success) return invalid(res.error);
    parsedData.push({ ...res.data, school_id: schoolId });
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from('procurement_transaction_dates')
    .upsert(parsedData, { onConflict: 'school_id, transaction_type' });

  if (error) return failed(error, { action: 'saveTransactionDates' });

  PROCUREMENT_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function saveAutoNumberingSettings(data: unknown): Promise<ActionResult<void>> {
  const parsed = autoNumberingSchema.safeParse(data);
  if (!parsed.success) return invalid(parsed.error);

  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const { error } = await supabase
    .from('procurement_auto_numbering')
    .upsert({ ...parsed.data, school_id: schoolId }, { onConflict: 'school_id, entity_type' });

  if (error) return failed(error, { action: 'saveAutoNumberingSettings' });

  PROCUREMENT_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function saveApprover(data: unknown): Promise<ActionResult<void>> {
  const parsed = approverSchema.safeParse(data);
  if (!parsed.success) return invalid(parsed.error);

  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const { id, ...record } = parsed.data;

  let error;
  if (id) {
    const res = await supabase
      .from('procurement_approvers')
      .update(record)
      .eq('id', id)
      .eq('school_id', schoolId);
    error = res.error;
  } else {
    // Check for duplicates — the table has no unique constraint of its own.
    const { count } = await supabase
      .from('procurement_approvers')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('user_id', record.user_id)
      .eq('approval_type', record.approval_type);

    if (count && count > 0) return fail('This user is already an approver for this type.');

    const res = await supabase.from('procurement_approvers').insert({ ...record, school_id: schoolId });
    error = res.error;
  }

  if (error) return failed(error, { action: 'saveApprover' });

  PROCUREMENT_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

export async function deleteApprover(id: string): Promise<ActionResult<void>> {
  const { schoolId } = await requirePage('inventory', 'edit');
  const supabase = await createClient();

  const { error } = await supabase
    .from('procurement_approvers')
    .delete()
    .eq('id', id)
    .eq('school_id', schoolId);

  if (error) return failed(error, { action: 'deleteApprover' });

  PROCUREMENT_PATHS.forEach((path) => revalidatePath(path));
  return ok(undefined);
}

/**
 * People the Add Approver picker can choose from.
 *
 * `procurement_approvers.user_id` is a foreign key to `auth.users(id)` (see
 * 0099), which is the same id space as `profiles.id` — not `staff.id`.
 * `staff` rows only gain an id in that space once a login is created for
 * them (Settings → Account activation), and even then `staff.id` and
 * `profiles.id` are independently generated UUIDs with no column linking
 * them. So the only correct source list is `profiles` (everyone who can
 * actually sign in), not `staff`.
 */
export async function fetchUsers(): Promise<ActionResult<Array<{
  id: string;
  name: string;
  email: string;
  role: string;
}>>> {
  const { schoolId } = await requirePage('inventory');
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('profiles')
    .select('id, full_name, email, role')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .order('full_name');

  if (error) return failed(error, { action: 'fetchUsers' });

  return ok(
    (data ?? []).map((p) => ({
      id: p.id,
      name: p.full_name ?? p.email ?? 'Unnamed user',
      email: p.email ?? '—',
      role: p.role,
    })),
  );
}
