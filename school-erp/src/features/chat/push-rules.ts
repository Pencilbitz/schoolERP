/**
 * The decisions behind a chat push that need no database: who is told, and in
 * what words. Kept apart from `push.ts` (which reads and sends) so they can be
 * unit-tested without one. See `scripts/test/unit/chat-push-rules.test.ts`.
 */

import { extractMentionIds, stripMentionTokens } from '@/features/chat/mentions';

/** A notification line, not the message: long bodies are cut here. */
const MAX_BODY = 140;

export interface ChatQuietState {
  profile_id: string;
  muted: boolean;
  notification_preference: string | null;
}

/**
 * The participants who should hear about this message.
 *
 * 'muted' hears nothing; 'mentions' hears only a message that names them; no
 * row at all is 'all', because rows are created lazily (0111). The same rule
 * as the app's in-app banner (`_chatIsQuiet` in mobile/lib/app_state.dart), so
 * a muted thread cannot buzz a phone it has gone quiet on.
 */
export function chatPushAudience(
  recipients: readonly string[],
  states: readonly ChatQuietState[],
  body: string | null,
): string[] {
  const preference = new Map(
    states.map((row) => [
      row.profile_id,
      // `notification_preference` decides; `muted` is the older boolean still
      // written beside it, so a row from before 0163 reads correctly.
      row.notification_preference || (row.muted ? 'muted' : 'all'),
    ]),
  );
  const mentioned = new Set(extractMentionIds(body));

  return recipients.filter((id) => {
    const pref = preference.get(id) ?? 'all';
    if (pref === 'muted') return false;
    if (pref === 'mentions') return mentioned.has(id);
    return true;
  });
}

/** What a message with no text says it is. */
function attachmentLine(mimeType: string | null): string {
  if (mimeType?.startsWith('audio/')) return '🎤 Voice message';
  if (mimeType?.startsWith('image/')) return '📷 Photo';
  if (mimeType?.startsWith('video/')) return '🎥 Video';
  return '📎 Attachment';
}

function clip(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > MAX_BODY ? `${flat.slice(0, MAX_BODY - 1)}…` : flat;
}

/**
 * The title and line a chat push shows.
 *
 * A group reads like every messenger's: the group as the title and the sender
 * in the line. A one-to-one thread is just the person. Mention tokens are
 * collapsed to `@Name`, since a lock screen is the last place to print a uuid.
 */
export function chatPushText(input: {
  isGroup: boolean;
  groupName: string | null;
  senderName: string | null;
  body: string | null;
  attachmentMime: string | null;
}): { title: string; body: string } {
  const sender = input.senderName?.trim() || 'New message';
  const text = clip(stripMentionTokens(input.body)) || attachmentLine(input.attachmentMime);

  if (!input.isGroup) return { title: sender, body: text };
  return { title: input.groupName?.trim() || sender, body: `${sender}: ${text}` };
}

/** Where the tap should land, aimed at the reader's own shell. */
export function chatLinkFor(role: string | null): string {
  if (role === 'parent') return '/parent/chat';
  if (role === 'student') return '/my/chat';
  return '/chat';
}
