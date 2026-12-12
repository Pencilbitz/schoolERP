import 'server-only';

import { takeSendSlot } from '@/lib/messaging/rate-limit';

/**
 * The Kaleyra adapter.
 *
 * One file, on purpose. Everything this application believes about somebody
 * else's HTTP API lives here — the hostnames, the field names, the shape of a
 * success — so correcting a wrong assumption is an edit to one function rather
 * than a search through the codebase. `send.ts` above it knows only "SMS" and
 * "email", and a second provider is a sibling of this file, not a rewrite.
 *
 * ── What is asserted, and what is assumed ───────────────────────────────────
 * The SMS call is the well-trodden one: `POST /v1/{sid}/messages`, form
 * encoded, `api-key` in the header. The email call is Kaleyra's newer product
 * and this is a best reading of it — CONFIRM `EMAIL_PATH` and the body shape
 * against your own Kaleyra console before relying on it. A wrong guess here
 * fails loudly rather than silently: the provider's own error body is returned
 * and written to `message_log.error`, so the first failed send says what it
 * disagreed with instead of "could not send".
 *
 * ── DLT ─────────────────────────────────────────────────────────────────────
 * Indian transactional SMS is refused by the carriers unless the body matches a
 * template registered on the DLT portal and the registered id travels with the
 * request. That registration is the school's to do — it takes weeks and cannot
 * be done from here — so `template_id` is passed through from the school's own
 * settings and no message is invented that a school has not registered.
 */

const BASE = 'https://api.kaleyra.io/v1';

/** Confirm against your Kaleyra console — see the note above. */
const EMAIL_PATH = 'email';

export interface KaleyraSmsRequest {
  sid: string;
  apiKey: string;
  /** The six-character DLT header the school registered, e.g. `STMARY`. */
  sender: string;
  to: string;
  body: string;
  /** The DLT template id this body was registered under. */
  templateId?: string | null;
}

export interface KaleyraEmailRequest {
  sid: string;
  apiKey: string;
  fromEmail: string;
  fromName: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  /**
   * Where a parent's reply goes, when that is not the From address.
   *
   * ── Why this had to exist before Kaleyra could carry platform mail ────────
   * A school with no verified domain of its own sends as
   * `<code>@<platform domain>` — an address nobody reads — and the ONLY thing
   * that makes that acceptable is that pressing Reply reaches the school
   * office. `resolveMailSender` decides both halves; every other adapter here
   * carries the second one. This one did not, so a school on Kaleyra would
   * have sent unanswerable mail and nothing would have reported it.
   *
   * ── The field name is UNCONFIRMED, like the rest of this call ─────────────
   * `reply_to` is the spelling nearly every JSON mail API uses, and it is the
   * best available guess. If Kaleyra ignores unknown fields, a wrong name
   * costs the reply path silently — which is why `sendEmail` refuses to hand
   * this provider a message that NEEDS a Reply-To until somebody has confirmed
   * it against a real console. Confirm it, then delete that refusal.
   */
  replyTo?: string | null;
}

export interface ProviderResult {
  ok: boolean;
  /** The provider's own id for the message, for chasing it up later. */
  ref: string | null;
  error: string | null;
  /**
   * The provider's own machine-readable code for a refusal, where it has one.
   *
   * Added for 0440's channel routing: "this number has no WhatsApp account" and
   * "the gateway is having a bad minute" are the same sentence to a regular
   * expression and completely different decisions to the drain worker — one
   * falls back to SMS immediately, the other waits and tries again. Meta
   * numbers its errors; matching on the number is the difference between a
   * routing rule and a guess about English.
   *
   * Null from any adapter whose provider does not supply one.
   */
  code?: string | null;
}

/**
 * Indian mobile numbers are stored bare in this system and Kaleyra wants them
 * in international form. Done here rather than at every call site, because a
 * number that works from the admission screen and not from the fee screen is
 * the kind of bug that takes a week to notice.
 */
export function toE164(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return `+${digits}`;
  return raw.startsWith('+') ? raw : `+${digits}`;
}

/** Ten seconds. A parent is watching a spinner while this runs. */
const TIMEOUT_MS = 10_000;

async function post(
  url: string,
  apiKey: string,
  body: BodyInit,
  contentType: string,
): Promise<ProviderResult> {
  /*
    The account's speed limit, before the request rather than after the refusal.

    Both senders come through here — SMS and email share one Kaleyra account, so
    they share one budget, which is why the provider key is the account and not
    the channel. See `lib/messaging/rate-limit.ts`; the figure is an assumption
    and the file says which ones are not.
  */
  await takeSendSlot('kaleyra');

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'api-key': apiKey, 'content-type': contentType },
      body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    // Read as text first: an error from a gateway is as likely to be HTML from
    // a load balancer as it is to be the JSON the documentation promises, and
    // `response.json()` on that throws away the one useful sentence in it.
    const raw = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    if (!response.ok) {
      const message =
        (typeof parsed?.error === 'string' && parsed.error) ||
        (typeof parsed?.message === 'string' && parsed.message) ||
        raw.slice(0, 300);
      return { ok: false, ref: null, error: `${response.status}: ${message}` };
    }

    const ref =
      (typeof parsed?.id === 'string' && parsed.id) ||
      (typeof parsed?.message_id === 'string' && parsed.message_id) ||
      null;

    return { ok: true, ref, error: null };
  } catch (error) {
    // A timeout and a DNS failure are both "we do not know whether it went",
    // which is worth saying rather than reporting a clean failure.
    const message = error instanceof Error ? error.message : 'Network error';
    return { ok: false, ref: null, error: `Could not reach the provider — ${message}` };
  }
}

export async function sendKaleyraSms(request: KaleyraSmsRequest): Promise<ProviderResult> {
  const form = new URLSearchParams({
    to: toE164(request.to),
    sender: request.sender,
    body: request.body,
    // Transactional. A promotional route is refused for anything a parent did
    // not ask for and is throttled on the carriers' DND lists.
    type: 'TXN',
  });
  if (request.templateId) form.set('template_id', request.templateId);

  return post(
    `${BASE}/${encodeURIComponent(request.sid)}/messages`,
    request.apiKey,
    form,
    'application/x-www-form-urlencoded',
  );
}

export async function sendKaleyraEmail(request: KaleyraEmailRequest): Promise<ProviderResult> {
  const payload = {
    from: { name: request.fromName, email: request.fromEmail },
    to: [{ email: request.to }],
    subject: request.subject,
    html: request.html,
    text: request.text,
    // See `replyTo` above — spelling unconfirmed, omitted entirely when unset
    // so a provider that rejects unknown keys is not given one for nothing.
    ...(request.replyTo ? { reply_to: { email: request.replyTo } } : {}),
  };

  return post(
    `${BASE}/${encodeURIComponent(request.sid)}/${EMAIL_PATH}`,
    request.apiKey,
    JSON.stringify(payload),
    'application/json',
  );
}
