'use server';

import { revalidatePath } from 'next/cache';

import { failed, ok, type ActionResult } from '@/lib/actions/result';
import { pushBell } from '@/features/notifications/ring';
import { requireSession, type SessionContext } from '@/lib/auth/session';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import type { NotificationKind, NotificationRow, UserRole } from '@/types/database';

/**
 * The in-app notification centre.
 *
 * Distinct from `communications` (0008): those are campaigns a school sends out
 * to parents; these are what the system tells a user inside the app — an
 * approval is waiting, a payment bounced, an enquiry was assigned to them.
 *
 * RLS restricts every read to `user_id = auth.uid()`, so none of these actions
 * needs a page permission — a user is always allowed to see their own bell.
 */

const PAGE_SIZE = 20;

export async function listNotifications(
  options: { unreadOnly?: boolean; limit?: number } = {},
): Promise<ActionResult<NotificationRow[]>> {
  try {
    await requireSession();
    const supabase = await createClient();

    let query = supabase
      .from('notifications')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(options.limit ?? PAGE_SIZE);

    if (options.unreadOnly) query = query.is('read_at', null);

    const { data, error } = await query;
    if (error) return failed(error, { action: 'listNotifications' });

    return ok(data ?? []);
  } catch (error) {
    return failed(error, { action: 'listNotifications' });
  }
}

export async function unreadCount(): Promise<ActionResult<number>> {
  try {
    await requireSession();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('unread_notification_count');
    if (error) return failed(error, { action: 'unreadCount' });

    return ok(data ?? 0);
  } catch (error) {
    return failed(error, { action: 'unreadCount' });
  }
}

/** Pass ids to mark specific items; omit to clear everything unread. */
export async function markRead(ids?: string[]): Promise<ActionResult<number>> {
  try {
    await requireSession();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('mark_notifications_read', {
      p_ids: ids && ids.length > 0 ? ids : null,
    });
    if (error) return failed(error, { action: 'markRead' });

    revalidatePath('/', 'layout');
    return ok(data ?? 0);
  } catch (error) {
    return failed(error, { action: 'markRead' });
  }
}

export async function dismissNotification(id: string): Promise<ActionResult<null>> {
  try {
    await requireSession();
    const supabase = await createClient();

    // RLS scopes the delete to the caller's own rows.
    const { error } = await supabase.from('notifications').delete().eq('id', id);
    if (error) return failed(error, { action: 'dismissNotification' });

    revalidatePath('/', 'layout');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'dismissNotification' });
  }
}

/**
 * Send a notification from elsewhere in the app.
 *
 * Not exposed to the UI as a form — it is the seam other features call when
 * something happens worth telling someone about ("fee receipt cancelled",
 * "admission awaiting your approval").
 */
export async function notifyUsers(input: {
  userIds: string[];
  title: string;
  body?: string | null;
  kind?: NotificationKind;
  category?: string | null;
  link?: string | null;
  entityType?: string | null;
  entityId?: string | null;
}): Promise<ActionResult<number>> {
  try {
    const session = await requireSession();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('notify_users', {
      p_user_ids: input.userIds,
      p_title: input.title,
      p_body: input.body ?? null,
      p_kind: input.kind ?? 'info',
      p_category: input.category ?? null,
      p_link: input.link ?? null,
      p_entity_type: input.entityType ?? null,
      p_entity_id: input.entityId ?? null,
    });

    if (error) return failed(error, { action: 'notifyUsers' });
    if ((data ?? 0) > 0) {
      await pushToBelled(session, { ids: input.userIds }, input);
    }
    return ok(data ?? 0);
  } catch (error) {
    return failed(error, { action: 'notifyUsers' });
  }
}

/** Fan out to a coarse role ('admin', 'teacher') or a specific custom role. */
export async function notifyRole(input: {
  role?: string | null;
  roleId?: string | null;
  title: string;
  body?: string | null;
  kind?: NotificationKind;
  category?: string | null;
  link?: string | null;
}): Promise<ActionResult<number>> {
  try {
    const session = await requireSession();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('notify_role', {
      p_role: input.role ?? null,
      p_role_id: input.roleId ?? null,
      p_title: input.title,
      p_body: input.body ?? null,
      p_kind: input.kind ?? 'info',
      p_category: input.category ?? null,
      p_link: input.link ?? null,
      p_entity_type: null,
      p_entity_id: null,
    });

    if (error) return failed(error, { action: 'notifyRole' });
    if ((data ?? 0) > 0 && (input.role || input.roleId)) {
      await pushToBelled(session, { role: input.role, roleId: input.roleId }, input);
    }
    return ok(data ?? 0);
  } catch (error) {
    return failed(error, { action: 'notifyRole' });
  }
}

/**
 * Ring the phones of the people `notify_users` / `notify_role` just belled.
 *
 * Those RPCs only ever wrote the bell row, so everything sent through them —
 * a visitor at the gate, an enquiry handed over, a fee reminder, a health
 * incident — showed in an OPEN app and never reached a closed one.
 *
 * Two guards, because this file is `'use server'` and so callable from any
 * signed-in browser:
 *  - only staff may ring. A parent or student could always write a bell row
 *    to anyone in their school through the RPC; they must not be able to
 *    buzz every teacher's phone with text of their choosing;
 *  - recipients are re-read with the RPC's own rule (active, this school), so
 *    the push goes to exactly the people who got the row and nobody else.
 */
async function pushToBelled(
  session: SessionContext,
  who: { ids?: string[]; role?: string | null; roleId?: string | null },
  input: {
    title: string;
    body?: string | null;
    category?: string | null;
    link?: string | null;
    entityType?: string | null;
    entityId?: string | null;
  },
): Promise<void> {
  if (session.role === 'parent' || session.role === 'student') return;
  if (!session.schoolId) return;

  const admin = createAdminClient();
  let query = admin
    .from('profiles')
    .select('id')
    .eq('school_id', session.schoolId)
    .eq('is_active', true);
  if (who.ids) query = query.in('id', who.ids);
  if (who.role) query = query.eq('role', who.role as UserRole);
  if (who.roleId) query = query.eq('role_id', who.roleId);
  const { data, error } = await query;
  if (error) {
    console.error('[notify] push recipients could not be read:', error.message);
    return;
  }

  pushBell({
    schoolId: session.schoolId,
    profileIds: (data ?? []).map((row) => row.id),
    title: input.title,
    body: input.body ?? '',
    category: input.category ?? null,
    link: input.link ?? null,
    entityType: input.entityType ?? null,
    entityId: input.entityId ?? null,
    // The RPC bells the caller too when they are in the list; a phone
    // buzzing about your own act is noise.
    exceptProfileId: session.userId,
  });
}
