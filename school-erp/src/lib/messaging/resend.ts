import 'server-only';

import { takeSendSlot } from '@/lib/messaging/rate-limit';

import type { ProviderResult } from '@/lib/messaging/kaleyra';

/**
 * The Resend adapter.
 *
 * ── Why a second HTTP sender rather than one more SMTP row ─────────────────
 * Resend publishes an SMTP endpoint, so `lib/messaging/smtp.ts` would carry it
 * with no code at all. The reason not to is the same one that put SES on its
 * API: every send here happens in a serverless function that is destroyed after
 * one request, so nodemailer's connection pool never sees a second message. A
 * pool of one is not a pool — it is a TCP handshake, a TLS handshake and an
 * AUTH round trip paid per email, where this pays one HTTPS request. At a
 * class-wide fee reminder that is the difference between finishing and timing
 * out, and it is the whole argument written up in `features/integrations
 * /schema.ts` for why `ses_api` exists beside `ses`.
 *
 * ── What is asserted, and how it was checked ───────────────────────────────
 * `POST /emails` with a bearer key, a `from` of the form `Name <a@b.com>` and a
 * JSON body is Resend's documented interface, and the `{ id }` it answers with
 * is too. The REFUSAL envelope was the guess, and it was checked rather than
 * left as one: a call with a deliberately invalid key came back
 * `{"statusCode":401,"name":"validation_error","message":"API key is invalid"}`
 * and `describe` rendered it as `401 validation_error: API key is invalid`.
 * `/domains` answers the same shape with a 400. So both halves of `describe`
 * are confirmed against the live API, not assumed — and it still falls back to
 * the raw body, because one probe is not every error Resend has.
 *
 * ── What this deliberately does not do yet ─────────────────────────────────
 * Resend has a batch endpoint that takes a hundred messages per call, which is
 * the thing that turns a 50,000-parent run from eighty minutes into one. It is
 * not used here, because `sendEmail` above this file is per-recipient and
 * batching is a change to the DRAIN, not to an adapter — the outbox would have
 * to group by school, subject and body before calling. That is the next piece
 * of work, and it belongs in `features/communication/outbox-drain.ts`. Until
 * then this sends one message per request, which is correct, just not yet fast.
 *
 * Note also that Resend's batch endpoint does not carry attachments, so report
 * cards and receipts will stay on this single path even after batching lands.
 *
 * ── Why nothing here throws ────────────────────────────────────────────────
 * Same contract as every other adapter in this directory: a failed message must
 * not fail the thing it accompanies. Every path returns an outcome and the row
 * in `message_log` is what makes it recoverable.
 */

const BASE = 'https://api.resend.com';

export interface ResendCredentials {
  /** The `re_…` key. Account-wide: it can send as any verified domain. */
  apiKey: string;
}

export interface ResendMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  fromEmail: string;
  fromName: string;
  /**
   * Where a parent's reply goes.
   *
   * Separate from the sender for the same reason it is separate on SES, and it
   * matters more here than anywhere: a school with nothing but a gmail.com
   * address cannot have that address in the From line — Google's own DMARC
   * policy refuses it to every third-party sender, and Resend will not accept
   * a free-mail domain at all — so this is the line that keeps the school
   * answerable. See `resolveMailSender` in `lib/messaging/send.ts`.
   */
  replyTo?: string | null;
  attachments?: { filename: string; content: Buffer }[];
  /**
   * Stamped on the message and echoed back on every delivery webhook, so a
   * bounce arriving an hour later can be attributed to the school that caused
   * it without searching a table partitioned by month.
   *
   * Resend restricts tag names and values to ASCII letters, digits, `_` and
   * `-`. Anything else is DROPPED rather than sent, because a rejected tag
   * rejects the whole message: losing an attribution costs a bounce record,
   * losing the message costs a parent their fee reminder.
   */
  tags?: Record<string, string>;
}

/** Resend refuses the whole send for one illegal tag character. Drop, don't send. */
function cleanTags(tags: Record<string, string> | undefined): { name: string; value: string }[] {
  if (!tags) return [];
  const legal = /^[A-Za-z0-9_-]{1,256}$/;
  return Object.entries(tags)
    .filter(([name, value]) => legal.test(name) && legal.test(value))
    .map(([name, value]) => ({ name, value }));
}

/**
 * The sentence that reaches `message_log.error`.
 *
 * Resend is unusually good at saying what is wrong — "The gmail.com domain is
 * not verified", "You can only send testing emails to your own address" — and
 * passing its own words through is worth more than anything written here. The
 * status code is kept on the front because the two failures an operator must
 * tell apart look identical otherwise: a 401 is the key, a 403 is the domain.
 */
function describe(status: number, json: Record<string, unknown> | null, raw: string): string {
  const message = typeof json?.message === 'string' ? json.message : null;
  const name = typeof json?.name === 'string' ? json.name : null;

  if (message) return name ? `${status} ${name}: ${message}` : `${status}: ${message}`;

  // No JSON, or a shape this does not recognise. The raw body is still the most
  // informative thing available, trimmed so a stray HTML error page cannot fill
  // a log column.
  const body = raw.trim().slice(0, 300);
  return body ? `${status}: ${body}` : `Resend refused the message (${status}).`;
}

export async function sendResendEmail(
  credentials: ResendCredentials,
  message: ResendMessage,
): Promise<ProviderResult> {
  /*
    Resend allows 2 requests a second on its free plan and 10 on the paid ones,
    and answers 429 above that. The drain can have forty-eight sends in flight,
    so without a gate the first bulk run would spend its attempts discovering
    the limit — and a 429 arrives in `message_log` as a failed message, which
    the outbox then retries, making a throttled account busier.

    PER PROCESS, like every entry in `RATES`. Vercel runs many functions at
    once, so the real ceiling at Resend is this number times however many are
    sending; the note in `rate-limit.ts` says to divide before raising it.
  */
  await takeSendSlot('resend');

  const tags = cleanTags(message.tags);

  let response: Response;
  try {
    response = await fetch(`${BASE}/emails`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${credentials.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        // `Name <address>` is the form Resend parses. The display name is the
        // school's own, which is what a parent actually reads in their inbox —
        // and the reason a platform-domain From is tolerable at all.
        from: `${message.fromName} <${message.fromEmail}>`,
        to: [message.to],
        subject: message.subject,
        html: message.html,
        text: message.text,
        ...(message.replyTo ? { reply_to: [message.replyTo] } : {}),
        ...(message.attachments?.length
          ? {
              attachments: message.attachments.map((file) => ({
                filename: file.filename,
                content: file.content.toString('base64'),
              })),
            }
          : {}),
        ...(tags.length > 0 ? { tags } : {}),
      }),
      // A provider having a bad afternoon must not hold a request open until
      // the platform's own timeout kills the page around it. Same budget the
      // SMTP transport gives a socket.
      signal: AbortSignal.timeout(20_000),
    });
  } catch (error) {
    return {
      ok: false,
      ref: null,
      error:
        error instanceof Error && error.name === 'TimeoutError'
          ? 'Resend did not answer in time.'
          : error instanceof Error
            ? error.message
            : 'Resend could not be reached.',
    };
  }

  const raw = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    // Left null. `describe` falls back to the raw body.
  }

  if (!response.ok) {
    return { ok: false, ref: null, error: describe(response.status, json, raw) };
  }

  // Accepted by Resend, which is not the same as delivered — the log column
  // says `sent` for exactly this reason, and the id is the thread back to a
  // bounce webhook if one ever arrives.
  const ref = typeof json?.id === 'string' ? json.id : null;
  return { ok: true, ref, error: null };
}

/**
 * Prove the key before a parent is the one who finds out it is wrong.
 *
 * `GET /domains` is the cheapest authenticated read Resend offers and it sends
 * nothing, which is the difference between a settings screen that says "saved"
 * and one that says "this account can send". It also answers the question the
 * operator actually has at that moment — a 200 with an empty list means the key
 * works and no domain is verified yet, which is a completely different problem
 * from a 401 and needs a completely different next step.
 */
export async function verifyResend(credentials: ResendCredentials): Promise<ProviderResult> {
  let response: Response;
  try {
    response = await fetch(`${BASE}/domains`, {
      headers: { Authorization: `Bearer ${credentials.apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
  } catch (error) {
    return {
      ok: false,
      ref: null,
      error: error instanceof Error ? error.message : 'Resend could not be reached.',
    };
  }

  const raw = await response.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
  } catch {
    /* left null */
  }

  if (!response.ok) {
    return { ok: false, ref: null, error: describe(response.status, json, raw) };
  }

  const domains = Array.isArray(json?.data) ? (json.data as Record<string, unknown>[]) : [];
  const verified = domains.filter((row) => row.status === 'verified');

  if (verified.length === 0) {
    return {
      ok: false,
      ref: null,
      error:
        domains.length === 0
          ? 'The key works, but no sending domain has been added to this Resend account yet.'
          : 'The key works, but no domain on this Resend account has finished verifying. Check its DNS records.',
    };
  }

  return { ok: true, ref: null, error: null };
}
