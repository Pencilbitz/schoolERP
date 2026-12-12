import type { ChatMessage } from '@/features/chat/queries';

/**
 * Merging rules for a thread's message list, in one place because three
 * different arrivals race each other and every one of them used to be handled
 * by its own inline `previous.some(...)`:
 *
 *   * the optimistic bubble this tab drew before the server had the message,
 *   * the Realtime echo of that same INSERT, which usually wins,
 *   * the server action's own return, which carries the parts the echo cannot
 *     (attachments, the resolved reply quote),
 *   * and a catch-up fetch after a reconnect, which re-delivers messages that
 *     are already on screen.
 *
 * Getting this wrong is not subtle: bail on "already present" and an
 * attachment is stranded (see realtime-echo-beats-the-action); replace
 * wholesale and the attachment the echo lacks wipes the one the response
 * brought.
 */

/** A message this tab drew before it existed — its id is local, and `client_token` is how the real row will be recognised. */
export const LOCAL_ID_PREFIX = 'local:';

export function isLocalMessage(message: Pick<ChatMessage, 'id'>): boolean {
  return message.id.startsWith(LOCAL_ID_PREFIX);
}

export function localIdFor(clientToken: string): string {
  return `${LOCAL_ID_PREFIX}${clientToken}`;
}

/** Oldest first, with a stable tie-break so two messages in the same millisecond do not swap places between renders. */
function byCreatedAt(a: ChatMessage, b: ChatMessage): number {
  const difference = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  return difference !== 0 ? difference : a.id.localeCompare(b.id);
}

/**
 * Fold one arriving message into the list.
 *
 * Fields are MERGED over whatever is already there, never substituted: the
 * arrival that gets here first is routinely the thinnest one. A local bubble
 * matching on `client_token` is replaced outright — it was a placeholder for
 * exactly this row — but its attachments survive the swap when the arrival
 * has none of its own, so an image does not blink out and back in while the
 * signed URL is fetched.
 */
export function upsertMessage(previous: ChatMessage[], incoming: ChatMessage): ChatMessage[] {
  const byId = previous.findIndex((m) => m.id === incoming.id);
  if (byId !== -1) {
    const next = [...previous];
    next[byId] = {
      ...previous[byId],
      ...incoming,
      attachments: incoming.attachments.length > 0 ? incoming.attachments : previous[byId].attachments,
      replyPreview: incoming.replyPreview ?? previous[byId].replyPreview,
      reactions: incoming.reactions.length > 0 ? incoming.reactions : previous[byId].reactions,
    };
    return next;
  }

  const token = incoming.client_token;
  const localIndex = token ? previous.findIndex((m) => isLocalMessage(m) && m.client_token === token) : -1;
  if (localIndex !== -1) {
    const next = [...previous];
    next[localIndex] = {
      ...incoming,
      attachments: incoming.attachments.length > 0 ? incoming.attachments : previous[localIndex].attachments,
    };
    return next;
  }

  return [...previous, incoming].sort(byCreatedAt);
}

/** The same fold over a page of messages — a catch-up fetch after a reconnect, or a run of history. */
export function upsertMessages(previous: ChatMessage[], incoming: ChatMessage[]): ChatMessage[] {
  return incoming.reduce(upsertMessage, previous);
}

/**
 * The newest committed message's timestamp — where a catch-up fetch resumes
 * from.
 *
 * Local bubbles are skipped on purpose: their `created_at` is this device's
 * clock, which can sit ahead of the database's, and resuming from a moment
 * that has not happened yet on the server silently skips everything in
 * between.
 */
export function newestCommittedAt(messages: ChatMessage[]): string | null {
  let newest: string | null = null;
  for (const message of messages) {
    if (isLocalMessage(message)) continue;
    if (newest === null || message.created_at > newest) newest = message.created_at;
  }
  return newest;
}
