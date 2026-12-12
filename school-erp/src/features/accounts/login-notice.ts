import 'server-only';

import { sendPush } from '@/lib/messaging/send';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * The "app notification" channel for a login: a bell entry plus a push to every
 * browser or phone the person has switched notifications on for.
 *
 * ── Why the password is never in it ────────────────────────────────────────
 * A push is printed on a lock screen, to whoever is holding the phone. So the
 * notice says the password changed and where the new one went; the password
 * itself travels only by SMS, email, or the administrator's screen.
 *
 * Reported per person, like SMS and email, rather than fired and forgotten
 * (`ringBell` runs the push after the response): the office needs to see that a
 * brand-new account had no device to reach, which is the common case.
 */
export type NoticeStatus = { status: 'sent' | 'failed' | 'skipped'; detail: string };

export async function sendLoginNotice(input: {
  schoolId: string;
  actorId: string;
  profileId: string;
  kind: 'login' | 'reset';
  username: string;
  /** Which other channels carried the password, to name in the message. */
  carriedBy: string[];
  mustChange: boolean;
  entityType: 'staff' | 'guardian';
  entityId: string;
}): Promise<NoticeStatus> {
  const title = input.kind === 'reset' ? 'Your password was changed' : 'Your login is ready';
  const where =
    input.carriedBy.length > 0
      ? `The new password was sent by ${input.carriedBy.join(' and ')}.`
      : 'Ask the school office for the new password.';
  const body =
    input.kind === 'reset'
      ? `The school set a new password for ${input.username}. ${where}` +
        (input.mustChange ? ' You will be asked to choose your own when you sign in.' : '')
      : `Sign in as ${input.username}. ${where}`;

  const admin = createAdminClient();
  const { error } = await admin.from('notifications').insert({
    school_id: input.schoolId,
    user_id: input.profileId,
    title,
    body,
    kind: input.kind === 'reset' ? 'warning' : 'info',
    category: 'account',
    link: null,
    entity_type: input.entityType,
    entity_id: input.entityId,
  });
  if (error) console.error('[login-notice] bell insert failed:', error.message);

  const outcome = await sendPush(
    {
      schoolId: input.schoolId,
      actorId: input.actorId,
      purpose: 'account.password_notice',
      entityType: input.entityType,
      entityId: input.entityId,
      recipientProfileId: input.profileId,
    },
    input.profileId,
    title,
    body,
  ).catch((cause: unknown) => ({
    status: 'failed' as const,
    detail: cause instanceof Error ? cause.message : 'Could not send the notification.',
  }));

  return { status: outcome.status, detail: outcome.detail };
}
