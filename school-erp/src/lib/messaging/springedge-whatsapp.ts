import 'server-only';

import { createHmac, timingSafeEqual } from 'node:crypto';

import type { DeliveryOutcome } from '@/lib/messaging/springedge-dlr';
import type { SpringEdgeMessageStatus } from '@/lib/messaging/springedge';

/**
 * What became of a WhatsApp message sent through Spring Edge (2026-12-09).
 *
 * Two ways to find out, the same pair SMS has:
 *
 *   • Spring Edge POSTs Meta-format status webhooks to
 *     `/api/messaging/springedge-whatsapp`, signed like Meta's: the
 *     `X-Hub-Signature-256` header is `sha256=` + HMAC-SHA256 of the raw body
 *     with the account's signing secret. `verifyWhatsappSignature` checks it.
 *   • `GET /api/whatsapp/v1/messages/<wamid>` answers a message's latest
 *     status. `springEdgeWhatsappStatus` asks it, and `springedge-poll.ts`
 *     sweeps unsettled rows with it, in case a webhook never arrives (the SMS
 *     delivery reports never have).
 *
 * Meta's statuses are `sent`, `delivered`, `read` and `failed`. `read` implies
 * delivered, so both stamp `delivered_at`; there is no `read_at` column.
 *
 * ── What is assumed ─────────────────────────────────────────────────────────
 * Spring Edge documents the lookup's URL but not its response body ("a
 * message's latest status"). `statusFromLookup` therefore accepts the shapes it
 * plausibly takes: a top-level `status`, Meta's `statuses[0]`, or a `data`
 * wrapper. A response it cannot read is an `error`, which leaves the row for
 * the next sweep rather than guessing.
 */

const BASE = 'https://web.springedge.com/api/whatsapp/v1';
const TIMEOUT_MS = 10_000;

export interface WhatsappStatusError {
  code?: number | string;
  title?: string;
  message?: string;
  error_data?: { details?: string };
}

/** A unix-seconds timestamp (Meta sends strings) as an ISO instant, or null. */
export function whatsappTime(value: unknown, now: Date = new Date()): string | null {
  const seconds = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  const at = new Date(seconds * 1000);
  if (at.getTime() > now.getTime() + 5 * 60_000) return null;
  return at.toISOString();
}

/** One line a school can read, from Meta's `errors` array. Stripped of markup. */
export function whatsappErrorReason(errors: unknown): string | null {
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const first = errors[0] as WhatsappStatusError;
  const words =
    first?.error_data?.details || first?.message || first?.title || '';
  const code = first?.code != null ? `code ${String(first.code)}` : '';
  const said = [code, String(words)].filter(Boolean).join(': ');
  return said.replace(/[<>]/g, '').trim().slice(0, 200) || null;
}

/**
 * Meta's status word, as the three outcomes the log knows.
 *
 * `sent`, `accepted` and anything unrecognised are pending: asked about again
 * later, never marked failed on a guess.
 */
export function whatsappOutcome(
  status: string | null | undefined,
  reason?: string | null,
): DeliveryOutcome {
  const word = (status ?? '').trim().toLowerCase();
  if (word === 'delivered' || word === 'read') return { kind: 'delivered' };
  if (word === 'failed' || word === 'undelivered') {
    return {
      kind: 'failed',
      detail: `Not delivered: WhatsApp reported it failed${reason ? ` (${reason})` : ''}.`,
    };
  }
  return { kind: 'pending' };
}

/** The status, its time and any reason, out of whichever shape the lookup used. */
export function statusFromLookup(
  parsed: Record<string, unknown> | null,
  now: Date = new Date(),
): SpringEdgeMessageStatus | null {
  if (!parsed) return null;
  const data = (parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed) as Record<
    string,
    unknown
  >;
  const nested = Array.isArray(data.statuses) ? (data.statuses[0] as Record<string, unknown>) : null;
  const source = nested ?? data;
  const status =
    (typeof source.status === 'string' && source.status) ||
    (typeof source.message_status === 'string' && source.message_status) ||
    null;
  if (!status) return null;
  return {
    status: status.trim(),
    updatedAt: whatsappTime(source.timestamp ?? source.updated_at, now),
    error: null,
    reason: whatsappErrorReason(source.errors),
  };
}

/**
 * Ask Spring Edge for a WhatsApp message's latest status.
 *
 *   GET https://web.springedge.com/api/whatsapp/v1/messages/<wamid>
 *   apikey: <key>
 *
 * Sends nothing; a lookup, not a message.
 */
export async function springEdgeWhatsappStatus(
  apiKey: string,
  messageId: string,
  now: Date = new Date(),
): Promise<SpringEdgeMessageStatus> {
  try {
    const response = await fetch(`${BASE}/messages/${encodeURIComponent(messageId)}`, {
      method: 'GET',
      headers: { apikey: apiKey, accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const raw = (await response.text()).trim();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    const refusal = parsed?.error as { message?: unknown } | string | undefined;
    const complaint =
      (typeof refusal === 'string' && refusal) ||
      (refusal && typeof refusal === 'object' && typeof refusal.message === 'string' && refusal.message) ||
      null;
    const found = response.ok && !complaint ? statusFromLookup(parsed, now) : null;
    if (found) return found;

    return {
      status: null,
      updatedAt: null,
      error: complaint || `Spring Edge answered HTTP ${response.status}: ${raw.slice(0, 120)}`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network error';
    return { status: null, updatedAt: null, error: `Could not reach Spring Edge — ${message}` };
  }
}

/**
 * Whether `header` is `sha256=` + HMAC-SHA256(rawBody) under any of `secrets`.
 *
 * Several secrets because a school with its own Spring Edge account signs with
 * its own, and the platform's shared account with another. Constant-time per
 * comparison; an empty secret never matches.
 */
export function verifyWhatsappSignature(
  rawBody: string | Buffer,
  header: string | null | undefined,
  secrets: readonly string[],
): boolean {
  if (!header) return false;
  const given = Buffer.from(header.trim());
  for (const secret of secrets) {
    if (!secret) continue;
    const expected = Buffer.from(
      `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`,
    );
    if (expected.length === given.length && timingSafeEqual(expected, given)) return true;
  }
  return false;
}

export interface WhatsappStatusEvent {
  id: string;
  status: string;
  timestamp: string | null;
  reason: string | null;
}

/** A message a parent sent in, flattened to what the screen shows. */
export interface WhatsappInboundEvent {
  id: string;
  from: string;
  contactName: string | null;
  type: string;
  /** The text, caption, button title, reaction or place name. */
  body: string | null;
  mediaId: string | null;
  /**
   * WhatsApp's description of an image, document, audio, video or sticker:
   * mime type, file name, size or hash, and any link the provider adds — kept
   * whole, because what a provider includes is what lets us fetch the file.
   */
  media: Record<string, unknown> | null;
  /** The `wamid` this replies to (or reacts to). */
  inReplyTo: string | null;
  phoneNumberId: string | null;
  timestamp: string | null;
}

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Raw) : null;
const str = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

/** The message types that carry a file. */
export const MEDIA_TYPES = new Set(['image', 'document', 'audio', 'video', 'sticker']);

/** What a message says, whatever its type. Capped; the screen is not an archive. */
function inboundBody(message: Raw, type: string): { body: string | null; mediaId: string | null } {
  const part = obj(message[type]);
  const interactive = obj(message.interactive);
  const body =
    str(obj(message.text)?.body) ??
    str(part?.caption) ??
    str(obj(message.button)?.text) ??
    str(obj(interactive?.button_reply)?.title) ??
    str(obj(interactive?.list_reply)?.title) ??
    (type === 'reaction' ? str(part?.emoji) : null) ??
    (type === 'location'
      ? str(part?.name) ?? (part ? `${String(part.latitude)}, ${String(part.longitude)}` : null)
      : null) ??
    (type === 'document' ? str(part?.filename) : null);
  return { body: body ? body.slice(0, 4000) : null, mediaId: str(part?.id) };
}

/** The status events and incoming messages in a webhook, and the phone number ids it is addressed to. */
export function readWhatsappWebhook(payload: unknown): {
  phoneNumberIds: string[];
  statuses: WhatsappStatusEvent[];
  messages: WhatsappInboundEvent[];
} {
  const phoneNumberIds = new Set<string>();
  const statuses: WhatsappStatusEvent[] = [];
  const messages: WhatsappInboundEvent[] = [];
  const entries = (payload as { entry?: unknown })?.entry;
  if (!Array.isArray(entries)) return { phoneNumberIds: [], statuses, messages };

  for (const entry of entries) {
    const changes = (entry as { changes?: unknown })?.changes;
    if (!Array.isArray(changes)) continue;
    for (const change of changes) {
      const value = (change as { value?: Record<string, unknown> })?.value;
      if (!value) continue;
      const id = (value.metadata as { phone_number_id?: unknown } | undefined)?.phone_number_id;
      if (typeof id === 'string' && id) phoneNumberIds.add(id);

      const names = new Map<string, string>();
      for (const contact of Array.isArray(value.contacts) ? value.contacts : []) {
        const waId = str(obj(contact)?.wa_id);
        const name = str(obj(obj(contact)?.profile)?.name);
        if (waId && name) names.set(waId, name.slice(0, 120));
      }
      for (const rawMessage of Array.isArray(value.messages) ? value.messages : []) {
        const message = obj(rawMessage);
        const messageId = str(message?.id);
        const from = str(message?.from)?.replace(/\D/g, '');
        if (!message || !messageId || !from) continue;
        const type = str(message.type) ?? 'unknown';
        const { body, mediaId } = inboundBody(message, type);
        const part = MEDIA_TYPES.has(type) ? obj(message[type]) : null;
        messages.push({
          id: messageId,
          from,
          contactName: names.get(from) ?? null,
          type,
          body,
          mediaId,
          media: part ? Object.fromEntries(Object.entries(part).filter(([key]) => key !== 'caption')) : null,
          inReplyTo: str(obj(message.context)?.id) ?? (type === 'reaction' ? str(obj(message.reaction)?.message_id) : null),
          phoneNumberId: typeof id === 'string' && id ? id : null,
          timestamp: str(message.timestamp),
        });
      }

      if (!Array.isArray(value.statuses)) continue;
      for (const raw of value.statuses as Record<string, unknown>[]) {
        if (typeof raw?.id !== 'string' || typeof raw?.status !== 'string') continue;
        statuses.push({
          id: raw.id,
          status: raw.status,
          timestamp: typeof raw.timestamp === 'string' || typeof raw.timestamp === 'number'
            ? String(raw.timestamp)
            : null,
          reason: whatsappErrorReason(raw.errors),
        });
      }
    }
  }
  return { phoneNumberIds: [...phoneNumberIds], statuses, messages };
}
