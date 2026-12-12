import 'server-only';

import type { createAdminClient } from '@/lib/supabase/server';
import {
  springEdgeMessageStatus,
  type SpringEdgeMessageStatus,
} from '@/lib/messaging/springedge';
import { deliveryOutcome } from '@/lib/messaging/springedge-dlr';
import { springEdgeWhatsappStatus, whatsappOutcome } from '@/lib/messaging/springedge-whatsapp';

/**
 * Asking Spring Edge what became of each SMS (2026-12-04).
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * `springedge-dlr.ts` asks Spring Edge to call us back with a delivery report,
 * and Spring Edge never has. The sign-in OTP of 2026-12-03 (133557580-1) came
 * back `FAILED` a second after it was sent. Vercel's request log shows no call
 * to `/api/messaging/springedge-dlr` from 2026-12-02 to 2026-12-04, so the row
 * said `sent` until somebody corrected it by hand, and the school was billed
 * for a message nobody received.
 *
 * So the outcome is fetched instead, by asking Spring Edge's status API
 * (`springEdgeMessageStatus`) about every SMS still marked `sent` with no
 * `delivered_at`. A lookup sends nothing and costs no credit. The callback
 * route stays: should Spring Edge ever start calling it, a report that arrives
 * first takes the row out of this sweep's view, and no work is repeated.
 *
 * ── What it writes ──────────────────────────────────────────────────────────
 * Exactly what the callback route writes, from the same `deliveryOutcome`:
 *
 *   DELIVRD                      `delivered_at` (Spring Edge's own time)
 *   FAILED, UNDELIV, REJECTD…    `status = 'failed'` and the reason in `error`
 *   AWAITED-DLR, EXPIRED-DLR…    nothing; asked again on a later sweep
 *
 * Every update is guarded on `status = 'sent'`, so a row the callback or a
 * person already settled is never overwritten, and two sweeps running at once
 * cannot do anything but repeat the same write.
 *
 * ── How often a row is asked about ──────────────────────────────────────────
 * Spring Edge settles almost every message within seconds; the observed ones
 * took one to five. So a row is left alone for its first minute, then:
 *
 *   under 30 minutes old    every sweep (the dispatch route runs every minute)
 *   under 6 hours old       when the minute is a multiple of ten
 *   under 48 hours old      once an hour, at minute 7
 *
 * Older than 48 hours, Spring Edge itself gives up (`EXPIRED-DLR`, "no
 * delivery report within 48 hours"), so there is nothing more to learn and the
 * row keeps `sent`. That is the honest answer: the gateway took it, and nobody
 * ever said whether it arrived.
 *
 * A partial index (0640) holds only the rows this sweep can still act on, so
 * the read stays small however much the log grows.
 *
 * ── WhatsApp (2026-12-09) ───────────────────────────────────────────────────
 * WhatsApp sent through Spring Edge is logged with `provider = 'springedge'`
 * too, so every read and write here is also bound to ONE channel. Without
 * that, the SMS sweep would ask the SMS status API about `wamid.…` ids. With
 * `channel: 'whatsapp'` the same sweep asks Spring Edge's WhatsApp lookup
 * (`springedge-whatsapp.ts`) and reads Meta's words (`delivered`, `read`,
 * `failed`) instead of the SMS operator codes. Its webhook settles most rows
 * first; this is the net under it.
 */

type Admin = ReturnType<typeof createAdminClient>;

/** A row younger than this is left alone: its outcome is seconds away. */
const SETTLE_MS = 60_000;
const RECENT_MS = 30 * 60_000;
const HOURS_6_MS = 6 * 60 * 60_000;
const HOURS_48_MS = 48 * 60 * 60_000;

/** Rows asked about in one sweep. One lookup each. */
const DEFAULT_LIMIT = 60;
/** Lookups in flight at once. Spring Edge publishes no limit for status calls. */
const CONCURRENCY = 4;
/** No new lookup starts after this, so a slow gateway cannot hold up the sweep it rides. */
const DEFAULT_BUDGET_MS = 20_000;
/** Lookups an API key may fail in one sweep before its remaining rows wait for the next. */
const ERRORS_PER_KEY = 3;

/** The rows this sweep asks about: created between `since` and `until`. */
export function pollWindow(now: Date): { since: Date; until: Date } {
  const minute = now.getUTCMinutes();
  const reach = minute === 7 ? HOURS_48_MS : minute % 10 === 0 ? HOURS_6_MS : RECENT_MS;
  return {
    since: new Date(now.getTime() - reach),
    until: new Date(now.getTime() - SETTLE_MS),
  };
}

export interface DeliveryPollResult {
  /** Lookups that came back with a status. */
  checked: number;
  delivered: number;
  failed: number;
  /** Spring Edge has no final answer yet. */
  pending: number;
  /** Rows not asked about this time: no key, a failing key, or out of time. */
  unchecked: number;
  error?: string;
}

export interface DeliveryPollOptions {
  /** Which Spring Edge messages to ask about. SMS unless said otherwise. */
  channel?: 'sms' | 'whatsapp';
  now?: Date;
  limit?: number;
  budgetMs?: number;
  /** Replaceable for tests. Defaults to `springEdgeApiKeyFor`. */
  apiKeyFor?: (schoolId: string) => Promise<string | null>;
  /** Replaceable for tests. Defaults to `springEdgeMessageStatus`. */
  statusOf?: (apiKey: string, messageId: string) => Promise<SpringEdgeMessageStatus>;
}

export async function pollSpringEdgeDelivery(
  admin: Admin,
  options: DeliveryPollOptions = {},
): Promise<DeliveryPollResult> {
  const now = options.now ?? new Date();
  const started = Date.now();
  const budgetMs = options.budgetMs ?? DEFAULT_BUDGET_MS;
  const channel = options.channel ?? 'sms';
  const statusOf =
    options.statusOf ??
    (channel === 'whatsapp'
      ? (key: string, id: string) => springEdgeWhatsappStatus(key, id)
      : (key: string, id: string) => springEdgeMessageStatus(key, id));
  const outcomeOf = (answer: SpringEdgeMessageStatus) =>
    channel === 'whatsapp'
      ? whatsappOutcome(answer.status, answer.reason)
      : deliveryOutcome(answer.status);
  // Loaded on first use rather than at the top: `send.ts` validates the whole
  // server environment as it loads, which a unit test of this file cannot meet.
  const apiKeyFor =
    options.apiKeyFor ??
    (async (schoolId: string) => {
      const send = await import('@/lib/messaging/send');
      return channel === 'whatsapp'
        ? send.springEdgeWhatsappKeyFor(schoolId)
        : send.springEdgeApiKeyFor(schoolId);
    });

  const result: DeliveryPollResult = { checked: 0, delivered: 0, failed: 0, pending: 0, unchecked: 0 };
  const { since, until } = pollWindow(now);

  // These four predicates are 0640's partial index, word for word. Change one
  // and the read falls back to scanning every message in the window. `channel`
  // is an extra filter on top, which the index still serves.
  const { data: rows, error } = await admin
    .from('message_log')
    .select('id, school_id, provider_ref')
    .eq('channel', channel)
    .eq('provider', 'springedge')
    .eq('status', 'sent')
    .is('delivered_at', null)
    .not('provider_ref', 'is', null)
    .gte('created_at', since.toISOString())
    .lte('created_at', until.toISOString())
    .order('created_at', { ascending: false })
    .limit(options.limit ?? DEFAULT_LIMIT);

  if (error) return { ...result, error: error.message };
  if (!rows || rows.length === 0) return result;

  const keys = new Map<string, Promise<string | null>>();
  const keyOf = (schoolId: string) => {
    let key = keys.get(schoolId);
    if (!key) {
      key = apiKeyFor(schoolId).catch(() => null);
      keys.set(schoolId, key);
    }
    return key;
  };
  const errorsByKey = new Map<string, number>();

  const settle = async (
    id: string,
    patch: { delivered_at: string } | { status: 'failed'; error: string },
  ) => {
    let update = admin
      .from('message_log')
      .update(patch)
      .eq('id', id)
      .eq('channel', channel)
      .eq('provider', 'springedge')
      .eq('status', 'sent')
      .gte('created_at', since.toISOString());
    if ('delivered_at' in patch) update = update.is('delivered_at', null);
    const { error: writeError } = await update;
    if (writeError) result.error = writeError.message;
    return !writeError;
  };

  const queue = [...rows];
  const worker = async () => {
    for (let row = queue.shift(); row; row = queue.shift()) {
      const messageId = row.provider_ref;
      if (!messageId || Date.now() - started > budgetMs) {
        result.unchecked += 1;
        continue;
      }

      const key = await keyOf(row.school_id);
      if (!key || (errorsByKey.get(key) ?? 0) >= ERRORS_PER_KEY) {
        result.unchecked += 1;
        continue;
      }

      const answer = await statusOf(key, messageId);
      if (answer.error || !answer.status) {
        // `Invalid Message ID` is about this row alone (seen 2026-12-04 for an
        // id Spring Edge never issued). Counted against the key, a handful of
        // such rows, always newest in the window, would stop every school on
        // the shared account from being checked for two days.
        if (!/message ?id/i.test(answer.error ?? '')) {
          errorsByKey.set(key, (errorsByKey.get(key) ?? 0) + 1);
        }
        result.unchecked += 1;
        continue;
      }
      result.checked += 1;

      const outcome = outcomeOf(answer);
      if (outcome.kind === 'delivered') {
        if (await settle(row.id, { delivered_at: answer.updatedAt ?? now.toISOString() })) {
          result.delivered += 1;
        }
        // WhatsApp's blue tick (0660). The webhook sets it too; this covers an
        // account whose webhook is not connected. Best effort, like the tick.
        if (channel === 'whatsapp' && answer.status?.trim().toLowerCase() === 'read') {
          await admin
            .from('message_log')
            .update({ read_at: answer.updatedAt ?? now.toISOString() })
            .eq('id', row.id)
            .eq('channel', 'whatsapp')
            .is('read_at', null)
            .gte('created_at', since.toISOString());
        }
      } else if (outcome.kind === 'failed') {
        if (await settle(row.id, { status: 'failed', error: outcome.detail })) {
          result.failed += 1;
        }
      } else {
        result.pending += 1;
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, rows.length) }, worker));
  return result;
}
