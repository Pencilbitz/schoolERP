'use client';

/**
 * Messages this device has accepted but the server has not.
 *
 * ── Why localStorage and not just React state ─────────────────────────────
 * A send that fails because the network is down is not an error the person
 * made, and it is not something they should have to notice. Held in state
 * alone it survives until the tab is closed or navigated — which is exactly
 * what happens when somebody gives up on a page that "isn't working" and
 * reloads it. The sentence they typed is then gone, and they do not know it is
 * gone.
 *
 * So the queue outlives the tab. On the way back in, every entry is replayed
 * under its ORIGINAL `client_token`, which is what makes replay safe: if the
 * send actually landed and only the response was lost, 0383's unique index
 * hands back the message that already exists instead of posting it twice.
 *
 * ── What is deliberately not queued ────────────────────────────────────────
 * Attachments. A `File` cannot be serialised here, and a queue that silently
 * dropped the file while keeping the caption would be worse than refusing to
 * queue at all — so a send with a file fails the ordinary way, in front of the
 * person, with the file still in the composer.
 */

export interface OutboxEntry {
  clientToken: string;
  conversationId: string;
  body: string;
  replyToId?: string;
  savedAt: number;
}

const KEY = 'schoolradar.chat.outbox';

/** Anything older than this was queued in a session nobody remembers; replaying it would be a message from last week arriving today. */
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

function readAll(): OutboxEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const cutoff = Date.now() - MAX_AGE_MS;
    return (parsed as OutboxEntry[]).filter(
      (entry) =>
        entry &&
        typeof entry.clientToken === 'string' &&
        typeof entry.conversationId === 'string' &&
        typeof entry.body === 'string' &&
        typeof entry.savedAt === 'number' &&
        entry.savedAt > cutoff,
    );
  } catch {
    // A quota error, a private-browsing refusal, or someone else's key. None of
    // them is worth taking the composer down for.
    return [];
  }
}

function writeAll(entries: OutboxEntry[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    /* see readAll */
  }
}

/** Everything still waiting for one conversation, oldest first — the order it was typed in. */
export function pendingFor(conversationId: string): OutboxEntry[] {
  return readAll()
    .filter((entry) => entry.conversationId === conversationId)
    .sort((a, b) => a.savedAt - b.savedAt);
}

export function enqueue(entry: Omit<OutboxEntry, 'savedAt'>): void {
  const all = readAll().filter((existing) => existing.clientToken !== entry.clientToken);
  writeAll([...all, { ...entry, savedAt: Date.now() }]);
}

export function dequeue(clientToken: string): void {
  writeAll(readAll().filter((entry) => entry.clientToken !== clientToken));
}

/**
 * Whether the browser believes it is online.
 *
 * `navigator.onLine` is famously optimistic — it says true for a wifi network
 * with no route to anywhere — so it is used only to tell "this failed because
 * there is no network" from "the server refused this", never as permission to
 * send. A false positive costs one retry; treating a refusal as an outage
 * would retry a refused message for ever.
 */
export function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}
