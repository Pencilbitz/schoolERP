import 'server-only';

import type { ProviderResult } from '@/lib/messaging/kaleyra';
import { takeSendSlot } from '@/lib/messaging/rate-limit';
import { deliveryReportFields } from '@/lib/messaging/springedge-dlr';

/**
 * The Spring Edge adapter.
 *
 * A sibling of `kaleyra.ts` and the same bargain: everything this application
 * believes about Spring Edge's HTTP API is in this file, so correcting a wrong
 * assumption is an edit here rather than a search. `send.ts` above it knows
 * only "SMS".
 *
 * ── The contract (Spring Edge's API documentation, 2026-12-02) ──────────────
 *
 *   POST https://web.springedge.com/api/web/send
 *   application/x-www-form-urlencoded: apikey, sender, to, message, format
 *
 * POST with form fields is what the documentation asks for, and it is the
 * reason the key and the message now stay out of URLs and proxy logs. Until
 * that documentation existed this sent a GET to `instantalerts.co` with the
 * key in the query string, copied from the account setup mail. Both hostnames
 * are the same server (`web.springedge.com` is a DNS alias of it).
 *
 * The `to` number carries the country code with NO leading `+` — the docs'
 * example is `919800000000` — which is why this file has its own normaliser
 * instead of reusing Kaleyra's `toE164`.
 *
 * There is no template parameter, and that is documented rather than assumed:
 * the message must match an approved DLT template of the header, and Spring
 * Edge does the matching on the body. A body that matches nothing is refused
 * with `{"error":"Invalid Template Match"}` under a 200, so it reaches
 * `message_log` as `failed` carrying that sentence. See the note in `send.ts`
 * where the template key is dropped for this provider.
 *
 * ── Limits ──────────────────────────────────────────────────────────────────
 * 300 send requests a minute per API key; above that HTTP 429 with a
 * `Retry-After` header in seconds. Pacing is `rate-limit.ts`'s job; a 429 that
 * gets through anyway is reported with the wait it asked for.
 *
 * The order of validation is key, then sender, then body — which makes a probe
 * with a deliberately bad number a complete credential check that messages
 * nobody: reaching "Invalid Mobile Numbers" has proven the other three.
 */

const ENDPOINT = 'https://web.springedge.com/api/web/send';

/**
 * The refusal that sending again can never change.
 *
 * "Invalid Template Match" is a verdict on the TEXT: no DLT template approved
 * on this header matches it. The same text is refused the same way a minute, an
 * hour or a week later — only registering the wording (weeks, on the operator's
 * portal) or changing it fixes that. Every other refusal here can clear on its
 * own (credit topped up, a rate limit lifting), so this is the only one tagged.
 *
 * Measured 2026-12-04 with the free `to=123` probe on header EDORBQ: all 41 live
 * alert texts in `alert-catalogue.ts` answer this, and the approved staff-OTP
 * text does not. The outbox used to retry each of them six times — six calls on
 * the rate budget OTPs share, and six `failed` rows per parent in the history.
 * `outbox-drain.ts` reads the code and stops at the first.
 */
export const SPRINGEDGE_TEMPLATE_MISMATCH = 'template-mismatch';
const TEMPLATE_REFUSAL = /invalid template match/i;

/** Ten seconds, matching Kaleyra: somebody is watching a spinner. */
const TIMEOUT_MS = 10_000;

export interface SpringEdgeSmsRequest {
  apiKey: string;
  /** The registered sender header, e.g. `SEDEMO`. */
  sender: string;
  to: string;
  body: string;
}

/**
 * Spring Edge wants `919632xxxxxx`: country code, no plus, no punctuation.
 *
 * Numbers are stored bare in this system, so a ten-digit Indian number gets 91
 * in front of it. Anything already carrying a country code is passed through
 * with its separators stripped, because a school with an overseas parent should
 * not have that number silently rewritten into an Indian one.
 */
export function toSpringEdgeNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

/**
 * One send request, and its reply read as far as it can be.
 *
 * Shared by the single and the batch send so the two cannot drift on where the
 * key goes: in the BODY, never in the URL.
 */
async function post(
  apiKey: string,
  sender: string,
  to: string,
  message: string,
): Promise<{ response: Response; raw: string; parsed: Record<string, unknown> | null }> {
  const report = deliveryReportFields(to.split(',').filter(Boolean).length);
  const first = await postOnce(apiKey, sender, to, message, report);

  // A delivery report must never cost a message. Should Spring Edge refuse the
  // label or the callback (documented as `Invalid Label` / `Invalid callback
  // URL`), the same message goes again without them.
  const complaint = typeof first.parsed?.error === 'string' ? first.parsed.error : '';
  if (report && /invalid (label|callback)/i.test(complaint)) {
    return postOnce(apiKey, sender, to, message, null);
  }
  return first;
}

async function postOnce(
  apiKey: string,
  sender: string,
  to: string,
  message: string,
  report: { label: string; callbackurl: string } | null,
): Promise<{ response: Response; raw: string; parsed: Record<string, unknown> | null }> {
  const form = new URLSearchParams({
    apikey: apiKey,
    sender,
    to,
    message,
    // Not optional. Without `format`, Spring Edge answers in XML, and the id
    // this stores in `message_log.provider_ref` would be unreachable without
    // an XML parser this codebase does not have.
    format: 'json',
    // Where the delivery report goes. See `springedge-dlr.ts`.
    ...(report ?? {}),
  });

  const response = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  // Text first, same reasoning as Kaleyra: an error from a gateway is as likely
  // to be HTML from a load balancer as the JSON the docs promise, and
  // `response.json()` on that throws away the one useful sentence in it.
  const raw = (await response.text()).trim();
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    parsed = null;
  }
  return { response, raw, parsed };
}

/**
 * Did Spring Edge refuse this request?
 *
 * ── Why neither the status code nor the body decides alone ────────────────
 * Observed against a live account, and stated by the documentation ("errors
 * are usually HTTP 200 with an error field"):
 *
 *   accepted        200  {"groupID":129944559,"MessageIDs":"129944559-1",
 *                         "status":"AWAITED-DLR"}
 *   bad api key     403  {"status":false,"error":"Invalid API Key "}
 *   bad sender      200  {"error":"Invalid Sender ID"}
 *   empty body      200  {"error":"Invalid Input Data"}
 *   bad number      200  {"error":"Invalid Mobile Numbers"}
 *   wrong text      200  {"error":"Invalid Template Match"}
 *   no credits      200  {"error":"Insufficent Funds"}   (sic, documented)
 *   promo, at night 403  {"error":"Promo Time Exceeded."}
 *   too fast        429  Retry-After: <seconds>
 *
 * Most refusals are HTTP 200, so `if (!response.ok)` alone would file them in
 * `message_log` as sent. `status` is no better: a string on the way through, a
 * BOOLEAN on one refusal and ABSENT on the rest. The one dependable marker is
 * an `error` field, so that is what decides, with the status code as a second
 * opinion.
 *
 * Note what is NOT decided here: an unroutable number is ACCEPTED with a 200
 * and an `AWAITED-DLR`, and only fails later at the delivery report. `ok`
 * therefore means "the gateway took it", not "a phone buzzed".
 */
function refusal(
  response: Response,
  raw: string,
  parsed: Record<string, unknown> | null,
): string | null {
  const stated = parsed?.status;
  const complaint =
    (typeof parsed?.error === 'string' && parsed.error.trim() !== '' && parsed.error.trim()) ||
    null;

  const refused =
    !response.ok ||
    stated === false ||
    complaint !== null ||
    (typeof stated === 'string' && /^(error|failed|invalid|reject)/i.test(stated.trim())) ||
    (parsed === null && /^(error|invalid|insufficient|authentication)/i.test(raw));

  if (!refused) return null;

  if (response.status === 429) {
    const wait = response.headers.get('retry-after');
    return `Spring Edge is limiting this API key (300 sends a minute)${
      wait ? ` — retry after ${wait}s` : ''
    }.`;
  }

  // `||` and not `??` throughout: the middle term is `false` when `message` is
  // absent, and `false` is not nullish — so `??` would stop there and report
  // the word "false" to a school as the reason its SMS failed.
  const detail =
    complaint ||
    (typeof parsed?.message === 'string' && parsed.message.trim()) ||
    raw.slice(0, 300) ||
    'The gateway refused the message without saying why.';

  // The key is in the request body, never in `ENDPOINT`, so quoting it is safe.
  return response.ok ? detail : `${response.status} from ${ENDPOINT}: ${detail}`;
}

export async function sendSpringEdgeSms(
  request: SpringEdgeSmsRequest,
): Promise<ProviderResult> {
  /*
    The gateway's speed limit, enforced here rather than by callers.

    Session E's drain runs up to forty-eight sends at once and none of them
    asked whether Spring Edge would take them at that rate. Putting the gate in
    the adapter rather than in the drain means it cannot be forgotten by a new
    call site, and there are already several — the drain, the settings screen's
    test send, and the inline senders Session G has not yet converted.

    The wait is invisible on an interactive send (one message takes its slot
    immediately when the queue is empty) and is the whole point on a bulk one.
    See `lib/messaging/rate-limit.ts` for why the spacing is even, and for the
    fact that this is per PROCESS — two Fly machines send at twice this rate.
  */
  await takeSendSlot('springedge');

  try {
    const { response, raw, parsed } = await post(
      request.apiKey,
      request.sender,
      toSpringEdgeNumber(request.to),
      request.body,
    );

    const refused = refusal(response, raw, parsed);
    if (refused) {
      return {
        ok: false,
        ref: null,
        error: refused,
        code:
          typeof parsed?.error === 'string' && TEMPLATE_REFUSAL.test(parsed.error)
            ? SPRINGEDGE_TEMPLATE_MISMATCH
            : null,
      };
    }

    // `MessageIDs` is the per-recipient id and `groupID` the id for the batch;
    // one number goes out per call here, so either identifies it. This is what
    // Spring Edge support asks for when chasing a message that never arrived.
    const ref =
      (typeof parsed?.MessageIDs === 'string' && parsed.MessageIDs) ||
      (typeof parsed?.groupID === 'number' && String(parsed.groupID)) ||
      (typeof parsed?.groupID === 'string' && parsed.groupID) ||
      // A reply that is not JSON at all IS the id. Bounded, so a stray HTML
      // page never lands in `message_log.provider_ref`.
      (parsed === null && raw !== '' && raw.length <= 120 ? raw : null);

    return { ok: true, ref, error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network error';
    return { ok: false, ref: null, error: `Could not reach Spring Edge — ${message}` };
  }
}

/* -------------------------------------------------------------------------- */
/* What became of one message                                                 */
/* -------------------------------------------------------------------------- */

const STATUS_ENDPOINT = 'https://web.springedge.com/api/status/message';

export interface SpringEdgeMessageStatus {
  /** `DELIVRD`, `FAILED`, `AWAITED-DLR`…, or null when the lookup itself failed. */
  status: string | null;
  /** When Spring Edge last changed it, as an ISO instant, if it said. */
  updatedAt: string | null;
  /** Why the lookup failed. Null whenever `status` is set. */
  error: string | null;
  /** WhatsApp only: why a `failed` message failed, from Meta's `errors`. */
  reason?: string | null;
}

/**
 * Spring Edge's `UpdatedTime` — `2026-12-04 09:56:31`, India time with no
 * zone — as an ISO instant. Observed, not documented: a message sent at
 * 09:56:26 IST was reported `DELIVRD` with `UpdatedTime` 09:56:31.
 *
 * Null for anything not of that shape, and for a time more than five minutes
 * ahead of `now`, which would be a misreading rather than a fact.
 */
export function springEdgeTime(value: unknown, now: Date = new Date()): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})$/.exec(value.trim());
  if (!match) return null;
  const at = new Date(`${match[1]}T${match[2]}+05:30`);
  if (Number.isNaN(at.getTime()) || at.getTime() > now.getTime() + 5 * 60_000) return null;
  return at.toISOString();
}

/**
 * Ask Spring Edge what became of one message (2026-12-04).
 *
 *   POST https://web.springedge.com/api/status/message
 *   apikey, messageid, format=json
 *   → {"id":"133593750-1","Recipient":"91…","status":"DELIVRD",
 *      "UpdatedTime":"2026-12-04 09:56:31"}
 *
 * This is how `springedge-poll.ts` learns the outcome, because the delivery
 * report callback (`springedge-dlr.ts`) has never been called: Vercel's
 * request log from 2026-12-02 to 2026-12-04 shows no request from Spring Edge
 * to the report route, though every send asked for one.
 *
 * It sends nothing and costs no credit. On an account with no credit left it
 * answers "Invalid Credentials or Inactive Account" (seen 2026-12-02), which
 * comes back here as an `error` like any other refusal.
 */
export async function springEdgeMessageStatus(
  apiKey: string,
  messageId: string,
  now: Date = new Date(),
): Promise<SpringEdgeMessageStatus> {
  try {
    const response = await fetch(STATUS_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ apikey: apiKey, messageid: messageId, format: 'json' }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const raw = (await response.text()).trim();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    const complaint =
      (typeof parsed?.error === 'string' && parsed.error.trim()) ||
      (typeof parsed?.message === 'string' && parsed.message.trim()) ||
      null;
    const status = typeof parsed?.status === 'string' ? parsed.status.trim() : '';

    if (!response.ok || complaint || !status) {
      return {
        status: null,
        updatedAt: null,
        error: complaint || `Spring Edge answered HTTP ${response.status}: ${raw.slice(0, 120)}`,
      };
    }
    return { status, updatedAt: springEdgeTime(parsed?.UpdatedTime, now), error: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Network error';
    return { status: null, updatedAt: null, error: `Could not reach Spring Edge — ${message}` };
  }
}

/* -------------------------------------------------------------------------- */
/* Many recipients, one body                                                  */
/* -------------------------------------------------------------------------- */

/**
 * How many numbers may ride in one `to` parameter.
 *
 * ── DEFAULT 1, WHICH MEANS BATCHING IS OFF ─────────────────────────────────
 * SCALE-PLAN → SESSION G asks for bulk sending and says, in the same breath:
 * "CONFIRM the real batch size and per-second limit with the provider before
 * coding; if unknown, make both configurable and state the assumption."
 *
 * ── What the documentation (2026-12-02) settled, and what it did not ───────
 *   1. Does `to` accept several numbers? YES — "Mobile number, or several
 *      separated by commas". Documented.
 *   2. What is the maximum per call? NOT stated. This is why the default stays
 *      1: a number picked without a published ceiling is a guess.
 *   3. If ONE number in the list is invalid, is the whole call refused? The
 *      docs define `Invalid Mobile Numbers` as "no valid number in the
 *      request", which reads as per-number. `sendSpringEdgeSmsBatch` still
 *      retries a refused chunk singly, so either reading is safe.
 *   4. Is `MessageIDs` then a list, in the order the numbers were given? NOT
 *      stated. Used only when the count matches — see `sendChunk`.
 *   Also documented: the same number with the same text twice in one request
 *   is sent and charged once — which the dedupe below already assumed.
 *
 * Nothing calls `sendSpringEdgeSmsBatch` today, so this default changes no
 * traffic. Turn batching on with `MESSAGING_BATCH_SPRINGEDGE=100` once a
 * maximum per call is confirmed with Spring Edge.
 */
const DEFAULT_BATCH = 1;

export function springEdgeBatchSize(): number {
  const raw = process.env.MESSAGING_BATCH_SPRINGEDGE;
  if (raw === undefined || raw.trim() === '') return DEFAULT_BATCH;

  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) {
    console.error(`MESSAGING_BATCH_SPRINGEDGE="${raw}" is not a whole number ≥ 1 — ignoring it.`);
    return DEFAULT_BATCH;
  }
  return value;
}

export interface SpringEdgeBatchRequest {
  apiKey: string;
  sender: string;
  /** Every number that is to receive THIS EXACT BODY. */
  recipients: string[];
  /**
   * One body for all of them.
   *
   * This is the constraint that decides what can be batched at all, and it is
   * narrower than SCALE-PLAN assumed. The plan prices bulk SMS at "1,000+
   * numbers/call → 2M messages = ~2,000 calls", which is true only when two
   * million people are sent the same sentence. They are not: `alert-dispatch.ts`
   * builds every body through `fill(...)` with the parent's and the child's
   * name in it, so a class of forty absences is forty different messages and
   * cannot be one call however large the batch size.
   *
   * What CAN ride together is a broadcast — a notice, a holiday announcement, a
   * fee-deadline reminder with no name in it. The caller groups; this sends.
   */
  body: string;
}

/**
 * Send one body to many numbers, and answer for each one separately.
 *
 * ── Why the result is per recipient and not per call ───────────────────────
 * Because `message_log` is per recipient, and a school reading its delivery
 * history is entitled to the same row whether the message travelled alone or
 * with nine hundred others. Batching is a transport decision; it must not
 * become a reporting one.
 *
 * ── The hazard this handles, rather than passing on ────────────────────────
 * Spring Edge refuses a whole call for one bad input — `{"error":"Invalid
 * Mobile Numbers"}` under a 200 — and it is not known whether that is decided
 * per number or for the batch. If it is per batch, then one parent whose phone
 * number was mistyped at admission would take down the other ninety-nine in the
 * chunk, and at 25,000 students there is always one.
 *
 * So a chunk that comes back refused is re-sent ONE AT A TIME. The good numbers
 * go out, the bad one gets its own error, and the cost of the unknown is a
 * slower chunk rather than ninety-nine silent failures. When the answer to
 * question 3 above turns out to be "only that number", this fallback simply
 * stops being reached.
 *
 * Rate limiting is handled inside, not by the caller: one slot per REQUEST, so
 * a batch of a hundred costs one slot and the single-send fallback costs one
 * each. That is the whole economy of batching, and it is why the limit in
 * `rate-limit.ts` is counted in calls per second rather than messages.
 */
export async function sendSpringEdgeSmsBatch(
  request: SpringEdgeBatchRequest,
): Promise<Map<string, ProviderResult>> {
  const results = new Map<string, ProviderResult>();

  // Deduplicated: the same number twice in one `to` is one message the gateway
  // may or may not charge twice for, and two rows we cannot tell apart.
  const recipients = [...new Set(request.recipients.filter((r) => r.trim() !== ''))];
  if (recipients.length === 0) return results;

  const size = springEdgeBatchSize();

  for (let i = 0; i < recipients.length; i += size) {
    const chunk = recipients.slice(i, i + size);

    if (chunk.length === 1) {
      results.set(
        chunk[0],
        await sendSpringEdgeSms({
          apiKey: request.apiKey,
          sender: request.sender,
          to: chunk[0],
          body: request.body,
        }),
      );
      continue;
    }

    const outcome = await sendChunk(request, chunk);

    if (outcome.ok) {
      for (const [to, result] of outcome.results) results.set(to, result);
      continue;
    }

    // Refused as a group. Retry singly so one bad number cannot speak for the
    // rest — see the hazard note above.
    for (const to of chunk) {
      results.set(
        to,
        await sendSpringEdgeSms({
          apiKey: request.apiKey,
          sender: request.sender,
          to,
          body: request.body,
        }),
      );
    }
  }

  return results;
}

/**
 * One multi-recipient call.
 *
 * Deliberately a separate function from `sendSpringEdgeSms` rather than a
 * parameter on it: the single-recipient path is the one that has been sending
 * real messages since August and its behaviour is checked against a live
 * account. Threading a list through it would put every one of those messages on
 * a code path nobody has verified, to serve a case that is off by default.
 */
async function sendChunk(
  request: SpringEdgeBatchRequest,
  chunk: string[],
): Promise<{ ok: boolean; results: Map<string, ProviderResult> }> {
  // One slot for one request, however many numbers ride in it — which is the
  // whole economy of batching, and why the limit is counted in CALLS.
  await takeSendSlot('springedge');

  const results = new Map<string, ProviderResult>();

  try {
    const { response, raw, parsed } = await post(
      request.apiKey,
      request.sender,
      chunk.map(toSpringEdgeNumber).join(','),
      request.body,
    );

    // The same verdict rule as the single send, and for the same reason: most
    // of Spring Edge's refusals arrive under HTTP 200.
    if (refusal(response, raw, parsed)) return { ok: false, results };

    /*
      Per-recipient ids, IF the reply carries them in order.

      `MessageIDs` is documented by example as `129944559-1` for a single send.
      For several it is assumed to be a list in the order the numbers were
      given — question 4 above. Assumed, so it is used only when the count
      matches exactly; anything else falls back to the group id for everybody,
      which is still enough for Spring Edge support to find the batch.

      Guessing a mapping that does not hold would put one parent's provider
      reference on another parent's row, which is worse than a coarse one.
    */
    const group =
      (typeof parsed?.groupID === 'number' && String(parsed.groupID)) ||
      (typeof parsed?.groupID === 'string' && parsed.groupID) ||
      null;

    const ids =
      typeof parsed?.MessageIDs === 'string'
        ? parsed.MessageIDs.split(',').map((id) => id.trim()).filter(Boolean)
        : [];

    const aligned = ids.length === chunk.length;

    chunk.forEach((to, index) => {
      results.set(to, { ok: true, ref: aligned ? ids[index] : group, error: null });
    });

    return { ok: true, results };
  } catch {
    // A network failure is not a refusal of these numbers. Reported as a
    // group failure so the caller re-sends them singly, where the real error
    // sentence is produced per recipient.
    return { ok: false, results };
  }
}
