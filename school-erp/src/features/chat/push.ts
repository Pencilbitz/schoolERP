import 'server-only';

import {
  chatLinkFor,
  chatPushAudience,
  chatPushText,
  type ChatQuietState,
} from '@/features/chat/push-rules';
import { isFcmConfigured, sendFcmMulticast } from '@/lib/messaging/fcm';
import { selectAll, selectAllIn } from '@/lib/supabase/select-all';
import { createAdminClient } from '@/lib/supabase/server';

/**
 * Tell a chat message's other participants on their phones and browsers.
 *
 * ── What this replaces ─────────────────────────────────────────────────────
 * Every send (web, app, forward, monitor intervention) used to invoke the
 * `send-chat-notification` edge function. That function was never deployed on
 * the live project: it answers 404, and the invoke's result was discarded, so
 * no chat message ever reached a lock screen. It also authenticated with the
 * caller's JWT, which a scheduler does not have, so scheduled messages could
 * not have pushed even if it had been deployed.
 *
 * It now runs here, in the same process and through the same FCM adapter as
 * every other push (`lib/messaging/fcm.ts`): one cached access token, refusals
 * classified, dead devices pruned.
 *
 * ── Why it does not go through `sendPush` / `message_log` ──────────────────
 * `message_log` is what a school is BILLED from (0620 counts every `sent` push
 * row) and what a parent's message history lists. A chat notification is a
 * doorbell for a message that already sits in the thread; logging it would put
 * every chat line on the school's invoice and in the family's inbox a second
 * time. The edge function never logged either.
 *
 * ── Who is told ────────────────────────────────────────────────────────────
 * Every participant except the sender, minus anyone who quietened the thread:
 * `conversation_state.notification_preference` 'muted' hears nothing, and
 * 'mentions' hears only a message that names them. The app's own in-app
 * banner applies the same rule (`_chatIsQuiet` in mobile/lib/app_state.dart);
 * a muted thread that still buzzed the phone would make the control a lie.
 * Rows are created lazily (0111), so no row means 'all'.
 *
 * Never throws. The message is already sent; a push that could not go is a log
 * line, not a failed send.
 */

export interface ChatPushOutcome {
  /** Participants other than the sender. */
  recipients: number;
  /** People with at least one device that FCM accepted the push for. */
  reached: number;
  /** Why nothing was attempted, when nothing was. */
  skipped: string | null;
}

/** How many people's sends run at once. FCM pacing is `rate-limit.ts`'s job. */
const BATCH = 50;

function nothing(recipients: number, skipped: string): ChatPushOutcome {
  return { recipients, reached: 0, skipped };
}

export async function pushChatMessage(messageId: string): Promise<ChatPushOutcome> {
  try {
    if (!isFcmConfigured()) return nothing(0, 'not-configured');

    const admin = createAdminClient();

    const { data: message } = await admin
      .from('messages')
      .select('id, school_id, conversation_id, sender_id, body, deleted_at')
      .eq('id', messageId)
      .maybeSingle();
    if (!message) return nothing(0, 'no-message');
    if (message.deleted_at) return nothing(0, 'deleted');

    const [{ data: conversation }, participants, { data: sender }, { data: attachments }] =
      await Promise.all([
        admin
          .from('conversations')
          .select('kind, name')
          .eq('id', message.conversation_id)
          .eq('school_id', message.school_id)
          .maybeSingle(),
        selectAll<{ profile_id: string }>(
          () =>
            admin
              .from('conversation_participants')
              .select('profile_id')
              .eq('conversation_id', message.conversation_id),
          // The table's key is (conversation_id, profile_id): it has no `id`.
          { label: 'conversation_participants', orderBy: 'profile_id' },
        ),
        admin.from('profiles').select('full_name').eq('id', message.sender_id).maybeSingle(),
        admin
          .from('message_attachments')
          .select('mime_type')
          .eq('message_id', message.id)
          .limit(1),
      ]);

    if (!conversation) return nothing(0, 'no-conversation');

    const others = [
      ...new Set(participants.map((row) => row.profile_id).filter((id) => id !== message.sender_id)),
    ];
    if (others.length === 0) return nothing(0, 'no-recipients');

    /* ── Who has quietened this thread ─────────────────────────────────── */
    const states = await selectAllIn<ChatQuietState>(
      others,
      (chunk) =>
        admin
          .from('conversation_state')
          .select('profile_id, muted, notification_preference')
          .eq('conversation_id', message.conversation_id)
          .in('profile_id', chunk),
      // Keyed (conversation_id, profile_id): it has no `id`, and the conversation
      // is fixed here, so profile_id alone is a total order.
      { label: 'conversation_state', orderBy: 'profile_id' },
    );
    const audience = chatPushAudience(others, states, message.body);
    if (audience.length === 0) return nothing(others.length, 'all-quiet');

    /* ── Their devices, in this school ─────────────────────────────────── */
    // Scoped by school as `sendPush` is: a device registered while signed in to
    // another school is not one this school's chat may reach.
    const devices = await selectAllIn<{ profile_id: string; token: string }>(
      audience,
      (chunk) =>
        admin
          .from('device_tokens')
          .select('profile_id, token')
          .eq('school_id', message.school_id)
          .in('profile_id', chunk),
      { label: 'device_tokens' },
    );
    const tokensOf = new Map<string, string[]>();
    for (const row of devices) {
      tokensOf.set(row.profile_id, [...(tokensOf.get(row.profile_id) ?? []), row.token]);
    }
    const reachable = [...tokensOf.keys()];
    if (reachable.length === 0) return nothing(others.length, 'no-devices');

    const roles = await selectAllIn<{ id: string; role: string | null }>(
      reachable,
      (chunk) => admin.from('profiles').select('id, role').in('id', chunk),
      { label: 'profiles' },
    );
    const roleOf = new Map(roles.map((row) => [row.id, row.role]));

    /* ── The words ─────────────────────────────────────────────────────── */
    const { title, body } = chatPushText({
      isGroup: conversation.kind === 'group',
      groupName: conversation.name,
      senderName: sender?.full_name ?? null,
      body: message.body,
      attachmentMime: attachments?.[0]?.mime_type ?? null,
    });

    /* ── Send ──────────────────────────────────────────────────────────── */
    let reached = 0;
    const dead: string[] = [];

    for (let at = 0; at < reachable.length; at += BATCH) {
      const outcomes = await Promise.all(
        reachable.slice(at, at + BATCH).map((profileId) =>
          sendFcmMulticast(tokensOf.get(profileId) ?? [], {
            title,
            body,
            link: chatLinkFor(roleOf.get(profileId) ?? null),
            data: {
              // Read by the app's foreground handler: an open app already shows
              // chat over realtime, so it must not raise this a second time.
              purpose: 'chat.message',
              // The app's in-app notification icon (`_onPush` reads `glyph`).
              glyph: 'chat',
              conversation_id: message.conversation_id,
              message_id: message.id,
              // Which login on a shared phone this is for, as `sendPush` sends.
              profile_id: profileId,
              school_id: message.school_id,
            },
          }),
        ),
      );
      for (const outcome of outcomes) {
        if (outcome.ok) reached += 1;
        dead.push(...outcome.deadTokens);
      }
    }

    if (dead.length > 0) {
      const { error } = await admin.from('device_tokens').delete().in('token', dead);
      if (error) console.error('[chat-push] pruning dead devices failed:', error.message);
    }

    return { recipients: others.length, reached, skipped: null };
  } catch (error) {
    console.error('[chat-push] could not notify for message', messageId, error);
    return nothing(0, 'error');
  }
}
