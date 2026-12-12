import 'server-only';

import { after } from 'next/server';

import type { Attachment } from '@/features/communication/attachments';
import { createAdminClient } from '@/lib/supabase/server';
import { drainOutbox } from '@/features/communication/outbox-drain';
import {
  purposePriority,
  type MessagePriority,
} from '@/features/communication/priority';
import type { MessageOutboxRow } from '@/types/database';

/**
 * Writing a message down before anybody tries to send it.
 *
 * ── The rule this module exists to make keepable ──────────────────────────
 * Nothing in this application may call an SMS, email or WhatsApp provider from
 * inside a request. Not because providers are slow — though they are, and a
 * clerk waiting four hundred round trips for a receipt is its own bug — but
 * because a provider call inside a request is work that exists only in the
 * memory of one invocation. A deploy, a timeout, an OOM, or Vercel reclaiming
 * a function that has already answered, and the remaining messages do not
 * fail: they cease to have been intended. `message_log` records attempts, so
 * it has nothing to say about them either.
 *
 * `enqueue` is the other half of that: one statement, one round trip, and the
 * intention survives everything.
 *
 * ── Why the service role, and why the school id travels beside it ─────────
 * Exactly the boundary `lib/messaging/send.ts` draws, for the same reason. The
 * person who marks a register is a class teacher; the message that goes to
 * four hundred families as a result is not theirs to be permitted for, and
 * `message_outbox` is gated on `communication.notices` like every other row in
 * this module. So the insert is made with the service role — and every row
 * carries its own `school_id`, set by the caller from a session it has already
 * authorised, never from anything that arrived in a request body.
 *
 * ── What is NOT decided here ──────────────────────────────────────────────
 * Who the message goes to, and what it says. Both are settled before this is
 * called, by the code that knows the audience and holds the template. A worker
 * that had to re-render would need the child, the guardian, the template and
 * the school — four reads per message, at a million a day — and would render
 * against a record that has since changed. What is queued is the exact
 * sentence somebody decided to send.
 */

export type OutboxChannel = MessageOutboxRow['channel'];

export interface OutboxMessage {
  schoolId: string;
  channel: OutboxChannel;
  /** A number for SMS and WhatsApp, an address for email. Already validated. */
  recipient: string;
  /**
   * Who this is FOR, carried across the queue (0517).
   *
   * The queue is the last place the person is still in scope. `deliverSegmented`
   * resolves somebody who knows their own profile id and their own kind, queues
   * a row addressed to a phone number, and forgets both — and the drain, which
   * is what finally writes `message_log`, has only the row. Without these the
   * log can do nothing but re-guess from the address, and an address is not a
   * person: one mailbox here belongs to a staff member, a guardian and a student.
   *
   * Optional throughout. Null means "not recorded", never "not addressed".
   */
  recipientProfileId?: string | null;
  recipientKind?: 'staff' | 'guardian' | 'student' | 'applicant' | 'other' | null;
  /**
   * One intent, once — §19, and optional throughout (0529).
   *
   * Composed by the caller from the facts that make two messages the SAME
   * message: the event, the record it is about, the person, the channel. A
   * message with no key is queued unconditionally, which is what every caller
   * does today and remains correct for anything a person pressed Send on —
   * a clerk who presses twice meant twice.
   *
   * It exists for work a MACHINE repeats: a fee webhook redelivered, a sweep
   * re-run after a timeout, an ERP request retried by the browser. Those look
   * identical to the queue and are identical to the parent receiving them.
   */
  idempotencyKey?: string | null;
  /** Email only. Ignored on every other channel. */
  subject?: string | null;
  /** The message, as plain text. SMS and WhatsApp send this verbatim. */
  body: string;
  /** Email only, and optional — null means send `body` as plain text. */
  html?: string | null;
  /** The approved WhatsApp template name this body was cleared under. */
  templateId?: string | null;
  /** The DLT registration this body was cleared under, for Indian SMS. */
  dltId?: string | null;
  /**
   * Files this email carries, as storage paths (0480) — never bytes.
   *
   * A 2 MB circular to four hundred families is four hundred rows; holding the
   * bytes would be eight hundred megabytes of queue, on a partitioned table, long
   * after the campaign was delivered. The drain downloads a path set once per
   * pass and attaches it from memory, the same way `loadForEmail` already does
   * once per campaign.
   *
   * Ignored on every channel but email, where a link in the body is what the
   * recipient gets instead.
   */
  attachments?: Attachment[] | null;
  /**
   * The rung. Left out, it is read off `purpose` — which is almost always the
   * right answer, and is one fewer thing for a call site to get wrong.
   */
  priority?: MessagePriority;
  /** What it was for: `alert.fee.due_reminder`. Carried into `message_log`. */
  purpose: string;
  entityType?: string | null;
  entityId?: string | null;
  /** Who caused it. For the log, never for authorisation. */
  createdBy?: string | null;
  /**
   * Where this message goes if its channel refuses the recipient outright
   * (0440) — a number with no WhatsApp account, and nothing a retry can fix.
   *
   * The fallback's WORDS are given here too, and that is the point: an SMS body
   * is a different sentence from a WhatsApp one, with its own meter and its own
   * DLT registration. Deciding the fallback without rendering it would leave
   * the worker to re-render, against a record that may have changed, using a
   * second copy of the composer's logic.
   */
  fallbackChannel?: OutboxChannel | null;
  fallbackBody?: string | null;
  fallbackDltId?: string | null;
  fallbackTemplateId?: string | null;
}

export interface EnqueueResult {
  queued: number;
  /** A sentence, when some or all of it could not be written down. */
  error: string | null;
  /**
   * Messages already queued under the same idempotency key (0529).
   *
   * NOT an error and not a failure: it is the count of times this call was the
   * second one. A caller reporting "12 queued" when 400 were asked for should
   * be able to say why without guessing, and "388 were already sent" is a very
   * different sentence from "388 failed".
   */
  duplicates?: number;
}

/**
 * PostgREST takes the whole insert as one JSON body. Five hundred messages is
 * roughly a quarter of a megabyte with a long SMS in each, which is one
 * comfortable statement; a school-wide email campaign with a 40KB HTML body
 * would be twenty megabytes in one request, and the chunk is what stops that
 * being discovered in production.
 */
const CHUNK = 500;

function chunked<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * Queue messages. Never throws.
 *
 * ── Why it does not throw ─────────────────────────────────────────────────
 * The same contract `fireAlert` has always had, and for the same reason: the
 * thing being announced has already happened. The receipt is issued, the child
 * is marked absent, the visitor is inside the building. A queue that cannot be
 * written to must not roll any of that back. The count comes back, the caller
 * records it, and a zero is visible in `communication_alert_log` — which is a
 * better outcome than a failed receipt and a great deal better than the silence
 * this replaces.
 */
/**
 * The shortest gap between two kicks from this process.
 *
 * An alert sweep calls `enqueue` once per firing, so twenty-four birthdays are
 * twenty-four calls a few milliseconds apart. Without this they would be
 * twenty-four drains, all claiming from the same queue and all but the first
 * finding it already empty. Three seconds coalesces a sweep and is far shorter
 * than anything a person waits for.
 */
const KICK_GAP_MS = 3_000;

let lastKick = 0;

/**
 * Ask the drain to run NOW rather than at the next five-minute tick.
 *
 * ── The delay this removes ────────────────────────────────────────────────
 * `.github/workflows/outbox-drain.yml` runs every five minutes, which is the
 * shortest interval GitHub Actions accepts. A message written at 09:01 sat until
 * 09:05 — an average wait of two and a half minutes on a queue whose rung-1
 * promise is seconds. None of that was the gateway: a send takes a tenth of a
 * second. Nobody had come to collect it.
 *
 * So the write wakes the drain itself. The schedule is unchanged and becomes the
 * SAFETY NET rather than the mechanism — it still catches retries, lease
 * recovery, and anything queued where there is no request to hang this on.
 *
 * ── Why two drains at once are safe ───────────────────────────────────────
 * Claims are `for update skip locked`. A kick landing while the scheduled run is
 * still going steps over what that run holds rather than waiting for it or
 * duplicating it — the same property that lets the schedule overlap itself, and
 * the reason that workflow has no `concurrency` group.
 *
 * ── Why it is deliberately small ──────────────────────────────────────────
 * This runs inside the caller's own function, on its clock and its bill, so it
 * is sized to push what was just written and NOT to be the drain: one batch per
 * school, ten schools, eight seconds of claiming. A backlog stays the scheduled
 * run's job. `claimed_by` records which of the two did the work.
 *
 * ── Why nothing here can fail the write ───────────────────────────────────
 * The same contract `enqueue` has: the receipt is issued, the child is marked
 * absent, and a drain that cannot start must not undo any of it. `after` throws
 * when there is no request to attach to — a script, a test, the cron process —
 * and that is not an error either. Those callers have the schedule, which is
 * exactly what they had before this existed.
 */
function kick(): void {
  const now = Date.now();
  if (now - lastKick < KICK_GAP_MS) return;
  lastKick = now;

  try {
    after(async () => {
      try {
        await drainOutbox({
          budgetMs: 8_000,
          perSchool: 100,
          maxSchools: 10,
          worker: `kick-${process.env.VERCEL_REGION ?? 'local'}-${process.pid}`,
        });
      } catch (error) {
        console.error('outbox kick failed — the schedule will still drain', error);
      }
    });
  } catch {
    // Nothing to attach to. The schedule is this caller's whole delivery path.
  }
}

export async function enqueue(messages: OutboxMessage[]): Promise<EnqueueResult> {
  if (messages.length === 0) return { queued: 0, error: null };

  const rows = messages.map((message) => ({
    school_id: message.schoolId,
    channel: message.channel,
    recipient: message.recipient,
    recipient_profile_id: message.recipientProfileId ?? null,
    recipient_kind: message.recipientKind ?? null,
    subject: message.subject ?? null,
    body: message.body,
    html: message.html ?? null,
    template_id: message.templateId ?? null,
    dlt_id: message.dltId ?? null,
    // An empty list is stored as NULL rather than `[]`: "this message has no
    // files" and "somebody passed an empty array" are the same fact, and one
    // spelling of it keeps the drain's check to a single null test.
    attachments: message.attachments?.length ? message.attachments : null,
    priority: message.priority ?? purposePriority(message.purpose),
    purpose: message.purpose,
    entity_type: message.entityType ?? null,
    entity_id: message.entityId ?? null,
    created_by: message.createdBy ?? null,
    // A fallback channel with no body is refused by a CHECK constraint rather
    // than queued and delivered blank, so the two travel together or not at all.
    fallback_channel: message.fallbackBody ? (message.fallbackChannel ?? null) : null,
    fallback_body: message.fallbackChannel ? (message.fallbackBody ?? null) : null,
    fallback_dlt_id: message.fallbackDltId ?? null,
    fallback_template_id: message.fallbackTemplateId ?? null,
  }));

  const supabase = createAdminClient();

  /**
   * ── Claim the keyed messages before writing any of them ────────────────
   *
   * `insert … on conflict do nothing returning key` is one statement, so the
   * winner is decided in the database. A check-then-insert would be two, and
   * the thing idempotency defends against — the same request arriving twice at
   * once — is exactly the race between them.
   *
   * Messages without a key skip this entirely and are queued as they always
   * were. The claim is per school, so two schools may legitimately use the
   * same key for their own events.
   */
  const keyed = messages
    .map((message, index) => ({ message, index }))
    .filter((entry) => Boolean(entry.message.idempotencyKey));

  let claimedIndexes: Set<number> | null = null;
  const claims: { school_id: string; key: string }[] = [];

  if (keyed.length > 0) {
    for (const entry of keyed) {
      claims.push({
        school_id: entry.message.schoolId,
        key: entry.message.idempotencyKey as string,
      });
    }

    /**
     * `upsert(..., { ignoreDuplicates: true })`, never `insert`.
     *
     * supabase-js `.insert()` sends a plain INSERT, which RAISES 23505 on a
     * repeat instead of skipping it — so the first draft of this failed its
     * claim every single time, fell through the fail-open branch below, and
     * deduplicated nothing at all while logging a scary-looking error. Five
     * concurrent callers queued five messages.
     *
     * `ignoreDuplicates` is `ON CONFLICT DO NOTHING`, and `.select()` then
     * returns only the rows that were actually inserted — which is precisely
     * "the keys this caller won".
     */
    const { data: won, error: claimError } = await supabase
      .from('notification_idempotency')
      .upsert(claims, { onConflict: 'school_id,key', ignoreDuplicates: true })
      .select('school_id, key');

    if (claimError) {
      /**
       * Fail OPEN, and say so.
       *
       * A claim table that cannot be written is a database problem, and
       * refusing to send on the strength of it would turn one outage into
       * silence across every module. The cost of failing open is a possible
       * duplicate; the cost of failing closed is a fee reminder nobody gets.
       */
      console.error('idempotency claim failed; queueing anyway', claimError.message);
    } else {
      const heldNow = new Set((won ?? []).map((row) => `${row.school_id}:${row.key}`));
      claimedIndexes = new Set(
        keyed
          .filter((entry) =>
            heldNow.has(`${entry.message.schoolId}:${entry.message.idempotencyKey}`),
          )
          .map((entry) => entry.index),
      );
    }
  }

  /** Which of the original messages are actually to be written. */
  const writable = rows.filter((_, index) => {
    const message = messages[index];
    if (!message.idempotencyKey) return true;
    // A claim read that failed leaves `claimedIndexes` null — send everything.
    return claimedIndexes === null || claimedIndexes.has(index);
  });

  const skippedAsDuplicate = rows.length - writable.length;

  if (writable.length === 0) {
    // Everything was a duplicate. Not an error — it is the feature working.
    return { queued: 0, error: null, duplicates: skippedAsDuplicate };
  }

  let queued = 0;
  let failure: string | null = null;

  for (const batch of chunked(writable, CHUNK)) {
    try {
      const { error } = await supabase.from('message_outbox').insert(batch);
      if (error) {
        // Recorded and carried on: a chunk refused for one school's bad
        // recipient must not throw away the nine chunks that would have gone.
        failure = error.message;
        console.error('message_outbox insert failed', error.message);
        continue;
      }
      queued += batch.length;
    } catch (error) {
      failure = error instanceof Error ? error.message : 'The queue could not be written to.';
      console.error('message_outbox insert threw', failure);
    }
  }

  /**
   * ── Release what was claimed and then not written ──────────────────────
   *
   * A claim taken for a message that never reached the queue is worse than no
   * claim at all: the key is spent, and every retry of a send that genuinely
   * failed is refused for ever as a duplicate of a message nobody received.
   * So a failed insert gives the keys back, and the next attempt may take them.
   *
   * Only on failure, and only the keys this call took — releasing on success
   * would defeat the whole table.
   */
  if (failure !== null && claims.length > 0 && queued < writable.length) {
    const unwritten = claims.filter((claim) => {
      const index = messages.findIndex(
        (message) =>
          message.schoolId === claim.school_id && message.idempotencyKey === claim.key,
      );
      return index !== -1 && (claimedIndexes === null || claimedIndexes.has(index));
    });

    for (const claim of unwritten) {
      const { error } = await supabase
        .from('notification_idempotency')
        .delete()
        .eq('school_id', claim.school_id)
        .eq('key', claim.key);
      if (error) console.error('could not release an idempotency claim', error.message);
    }
  }

  // Only when something landed: a kick that follows a failed insert would find
  // the queue exactly as the last run left it.
  if (queued > 0) kick();

  return {
    queued,
    duplicates: skippedAsDuplicate,
    error:
      failure === null
        ? null
        : queued === 0
          ? `Nothing could be queued — ${failure}`
          : `${messages.length - queued} of ${messages.length} could not be queued — ${failure}`,
  };
}
