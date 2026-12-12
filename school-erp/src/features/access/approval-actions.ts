'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { APPROVAL_ACTIONS, APPROVAL_ACTION_KEYS } from '@/features/access/approvals';

export interface ApproverCandidate {
  id: string;
  name: string;
  isAdmin: boolean;
}

const routeSchema = z.object({
  action_key: z.enum(APPROVAL_ACTION_KEYS as [string, ...string[]]),
  /**
   * Who this act is routed to. An empty list is meaningful and is stored as
   * one: it says "anyone with the grant", which is a decision a school can
   * return to after naming somebody.
   */
  approver_ids: z.array(z.uuid()).max(20).default([]),
});

/**
 * People this school could name as an approver, per act.
 *
 * Read through a definer function: working out who holds a grant means reading
 * the role matrix across the tenant, and an administrator opening this screen
 * has no business reading that wholesale. It comes back as names and nothing
 * else.
 */
export async function approvalCandidates(
  pageKey: string,
): Promise<ActionResult<ApproverCandidate[]>> {
  try {
    const session = await requirePage('settings');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('approval_candidates', {
      p_school_id: session.schoolId,
      p_page_key: pageKey,
    });
    if (error) return failed(error, { action: 'approvalCandidates' });

    return ok(
      (data ?? []).map((row) => ({
        id: row.id,
        name: row.full_name ?? row.email ?? 'Unnamed account',
        isAdmin: row.is_admin,
      })),
    );
  } catch (error) {
    return failed(error, { action: 'approvalCandidates' });
  }
}

/** Every route this school has set, keyed by act. */
export async function approvalRoutes(): Promise<ActionResult<Record<string, string[]>>> {
  try {
    const session = await requirePage('settings');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('approval_routes')
      .select('action_key, approver_ids')
      .eq('school_id', session.schoolId);
    if (error) return failed(error, { action: 'approvalRoutes' });

    return ok(Object.fromEntries((data ?? []).map((row) => [row.action_key, row.approver_ids])));
  } catch (error) {
    return failed(error, { action: 'approvalRoutes' });
  }
}

/**
 * Name the approver — or take the name off again.
 *
 * Upserted rather than deleted when the list empties: "we thought about this
 * and chose anyone with the grant" and "we have never looked at this screen"
 * are the same to the guard and different to the next administrator, and the
 * row's timestamp is what tells them apart.
 */
export async function saveApprovalRoute(input: unknown): Promise<ActionResult<null>> {
  const parsed = routeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('settings', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('approval_routes').upsert(
      {
        school_id: session.schoolId,
        action_key: parsed.data.action_key as 'student_exit',
        approver_ids: parsed.data.approver_ids,
      },
      { onConflict: 'school_id,action_key' },
    );

    if (error) return failed(error, { action: 'saveApprovalRoute' });

    revalidatePath('/settings/approvals');
    // The screens that carry out the act draw their buttons from this, and a
    // stale one offers an Approve that the database will refuse.
    for (const action of APPROVAL_ACTIONS) revalidatePath(action.href);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'saveApprovalRoute' });
  }
}
