import 'server-only';

import { takeSendSlot } from '@/lib/messaging/rate-limit';

import type { ProviderResult } from '@/lib/messaging/kaleyra';

/**
 * Not imported from `send.ts`, which imports this file; a copy of
 * `SMS_AND_WHATSAPP_WITHDRAWN` so the two cannot form a cycle.
 */
const WHATSAPP_WITHDRAWN = true;

/**
 * The WhatsApp adapter — Meta Cloud API.
 *
 * A sibling of `kaleyra.ts` and `springedge.ts`, and the same bargain:
 * everything this application believes about somebody else's HTTP API lives in
 * one file. `send.ts` above it knows only "WhatsApp".
 *
 * ── The 24-hour window, which is the whole story ────────────────────────────
 * WhatsApp is not SMS with a nicer icon. Meta divides messages in two:
 *
 *   • Inside a 24-hour window that the PERSON opened by messaging the business
 *     first, any free-form text is allowed.
 *   • Outside it — which is every campaign a school will ever send — only a
 *     pre-approved TEMPLATE may be delivered, and free-form text is refused.
 *
 * A school broadcasting "sports day is moved to Saturday" is always in the
 * second case. So a template name is not an optional refinement here; without
 * one, essentially every message this adapter sends will be rejected. That is
 * the same shape as the Indian DLT rule the SMS adapters carry, and it is
 * handled the same way: the registration is configuration, asked for once on
 * the integrations screen, and travels with every send.
 *
 * The difference from DLT is that Meta REFUSES loudly — a 400 with a reason —
 * rather than accepting and dropping. That is genuinely better, and it means
 * the error written to `message_log.error` is the real explanation rather than
 * a guess.
 *
 * ── What is asserted, and what is assumed ───────────────────────────────────
 * The endpoint shape (`POST /v<version>/<phone-number-id>/messages`, bearer
 * token, `messaging_product: 'whatsapp'`) is Meta's documented Cloud API and is
 * stable. What this file CANNOT know is whether a given school's template is
 * approved, how many parameters it declares, or what language it is registered
 * in — so those are configuration, and a mismatch surfaces as Meta's own error
 * text rather than as a silent non-delivery.
 *
 * Gupshup, Interakt and WATI are resellers with their own envelopes. They are
 * offered on the settings screen and are NOT handled here; `send.ts` skips them
 * with a reason rather than sending Meta-shaped JSON at a different API.
 *
 * ── Spring Edge, which is the exception ─────────────────────────────────────
 * Spring Edge's WhatsApp API (2026-12) is a pass-through of Meta's: the same
 * request body, the same response, the same `{ error: { code } }` refusals,
 * at `https://web.springedge.com/api/whatsapp/v1/<phone-number-id>/messages`
 * with the account's API key in an `apikey` header. So it is the same code
 * here with a different address and key, not a second adapter. Two things it
 * adds that Meta does not have:
 *
 *   • A 300-calls-a-minute limit PER API KEY — the same key, and so the same
 *     budget, as Spring Edge SMS. It is therefore paced on the `springedge`
 *     slot in `rate-limit.ts`, sharing the SMS allowance rather than doubling it.
 *   • An `Idempotency-Key` header: a repeat with the same key returns the first
 *     message instead of sending twice. The outbox row id is passed as that key
 *     where there is one, so a drain retry after a timeout cannot double-send.
 */

export type WhatsappProvider = 'meta' | 'springedge';

/** Providers this adapter can actually send through. */
export const SENDABLE_WHATSAPP_PROVIDERS: readonly WhatsappProvider[] = ['meta', 'springedge'];

export function isSendableWhatsappProvider(value: string): value is WhatsappProvider {
  return (SENDABLE_WHATSAPP_PROVIDERS as readonly string[]).includes(value);
}

/** Pinned deliberately: Meta ships breaking changes and dates its versions. */
const API_VERSION = 'v21.0';

/** Ten seconds, matching the other adapters — somebody is watching a spinner. */
const TIMEOUT_MS = 10_000;

export const SPRINGEDGE_BASE = 'https://web.springedge.com/api/whatsapp/v1';

export interface WhatsappRequest {
  /** Who carries it. Absent means Meta, which is what every row before Spring Edge was. */
  provider?: WhatsappProvider;
  /** The sending number's id from the Meta app dashboard (or Spring Edge's). NOT the number. */
  phoneNumberId: string;
  /** Meta: the system-user access token. Spring Edge: the API key. */
  accessToken: string;
  /**
   * Spring Edge only: a key that makes a repeat of this request return the
   * first message instead of sending again. Ignored for Meta, which has no
   * such thing.
   */
  idempotencyKey?: string | null;
  to: string;
  /** The message, used as the template's first body parameter, or as free text. */
  body: string;
  /**
   * An approved template's name. Absent means free-form, which only reaches
   * somebody who messaged the school in the last 24 hours.
   */
  templateName?: string | null;
  /** The language the template was approved in, e.g. `en` or `en_US`. */
  templateLanguage?: string | null;
  /**
   * A file to send instead of plain text (free-form only, inside the 24
   * hours). WhatsApp fetches `link` itself, so it must be a public https
   * address — a signed storage link. `body` becomes the caption (not on audio).
   */
  media?: WhatsappMedia | null;
}

export type WhatsappMediaKind = 'image' | 'document' | 'audio' | 'video';

export interface WhatsappMedia {
  kind: WhatsappMediaKind;
  link: string;
  /** Shown to the parent for a document. */
  filename?: string | null;
}

/**
 * How WhatsApp should carry a file. Its own limits decide: a photo over 5 MB
 * or in a format it does not show inline goes as a document, which takes
 * anything up to 100 MB.
 */
export function whatsappMediaKind(mime: string | null | undefined, size: number | null | undefined): WhatsappMediaKind {
  const type = (mime ?? '').toLowerCase();
  const bytes = size ?? 0;
  if ((type === 'image/jpeg' || type === 'image/png') && bytes <= 5 * 1024 * 1024) return 'image';
  if (/^audio\/(aac|mp4|mpeg|amr|ogg|opus)/.test(type) && bytes <= 16 * 1024 * 1024) return 'audio';
  if ((type === 'video/mp4' || type === 'video/3gpp') && bytes <= 16 * 1024 * 1024) return 'video';
  return 'document';
}

/**
 * WhatsApp wants a full international number with no `+` and no punctuation —
 * `919632123456`. Same as Spring Edge, and deliberately duplicated rather than
 * imported: a shared normaliser would tie two providers' rules together, and
 * the day one of them changes is the day the other breaks silently.
 */
export function toWhatsappNumber(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export async function sendWhatsapp(request: WhatsappRequest): Promise<ProviderResult> {
  // WhatsApp was withdrawn on 2026-12-18. `send.ts` refuses first; this is the
  // copy for anything that calls the provider directly.
  if (WHATSAPP_WITHDRAWN) {
    return { ok: false, ref: null, error: 'WhatsApp is no longer offered.' };
  }

  /*
    Meta throttles per phone number, and the ceiling moves with the number's
    quality rating — so there is no one correct figure to hard-code and
    `rate-limit.ts` carries a conservative assumption instead. 0440 made
    WhatsApp the channel this platform prefers, which is exactly why it is now
    the one most likely to be sent too fast.
  */
  const provider: WhatsappProvider = request.provider ?? 'meta';

  // Spring Edge's limit is per API key, and its WhatsApp and SMS share one —
  // so they share one slot. See the note at the top of this file.
  await takeSendSlot(provider === 'springedge' ? 'springedge' : 'meta');

  const numberId = encodeURIComponent(request.phoneNumberId);
  const url =
    provider === 'springedge'
      ? `${SPRINGEDGE_BASE}/${numberId}/messages`
      : `https://graph.facebook.com/${API_VERSION}/${numberId}/messages`;

  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (provider === 'springedge') {
    headers.apikey = request.accessToken;
    if (request.idempotencyKey) headers['idempotency-key'] = request.idempotencyKey;
  } else {
    headers.authorization = `Bearer ${request.accessToken}`;
  }
  const carrier = provider === 'springedge' ? 'Spring Edge WhatsApp' : 'WhatsApp';

  /**
   * A template send, when one is configured.
   *
   * The body is passed as a single positional parameter, which matches a
   * template written as "Dear {{1}}" or "{{1}}" — the simplest registration a
   * school can get approved, and the one this composer's free-text body fits.
   * A template declaring two or more parameters will be refused BY META with a
   * parameter-count error, which is the honest outcome: this adapter cannot
   * invent a second value it was never given.
   */
  const payload = request.templateName
    ? {
        messaging_product: 'whatsapp',
        to: toWhatsappNumber(request.to),
        type: 'template',
        template: {
          name: request.templateName,
          language: { code: request.templateLanguage || 'en' },
          components: [
            {
              type: 'body',
              parameters: [{ type: 'text', text: request.body }],
            },
          ],
        },
      }
    : request.media
      ? {
          messaging_product: 'whatsapp',
          to: toWhatsappNumber(request.to),
          type: request.media.kind,
          [request.media.kind]: {
            link: request.media.link,
            ...(request.media.kind !== 'audio' && request.body.trim() ? { caption: request.body.slice(0, 1024) } : {}),
            ...(request.media.kind === 'document' && request.media.filename ? { filename: request.media.filename } : {}),
          },
        }
      : {
          messaging_product: 'whatsapp',
          to: toWhatsappNumber(request.to),
          type: 'text',
          text: { preview_url: false, body: request.body },
        };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    // Text first, same as the other adapters: an error from Meta's edge is as
    // likely to be HTML as the JSON the documentation promises.
    const raw = await response.text();
    let parsed: Record<string, unknown> | null = null;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = null;
    }

    /**
     * Meta nests the useful sentence two levels down, and the OUTER `message`
     * is a generic restatement of the status code. `error_user_msg` is the one
     * written for a human to read — when it exists it is by far the best thing
     * to put in front of a school, so it is preferred over the developer text.
     */
    const error = parsed?.error as Record<string, unknown> | undefined;
    if (!response.ok || error) {
      const detail =
        (typeof error?.error_user_msg === 'string' && error.error_user_msg) ||
        (typeof error?.message === 'string' && error.message) ||
        raw.slice(0, 300) ||
        `${carrier} refused the message without saying why.`;
      /**
       * Meta's numeric code, carried out intact.
       *
       * `error.code` is the one Meta documents and the one the routing rules in
       * `outbox-drain.ts` match on. The HTTP status is not a substitute: a
       * number with no WhatsApp account and a rate limit are both 400.
       */
      const code =
        typeof error?.code === 'number' || typeof error?.code === 'string'
          ? String(error.code)
          : null;

      return { ok: false, ref: null, error: `${response.status}: ${detail}`, code };
    }

    // `messages[0].id` is the WhatsApp message id — what Meta support and the
    // delivery webhook both key on.
    const messages = parsed?.messages as { id?: string }[] | undefined;
    const ref = Array.isArray(messages) && typeof messages[0]?.id === 'string'
      ? messages[0].id
      : null;

    return { ok: true, ref, error: null };
  } catch (caught) {
    const message = caught instanceof Error ? caught.message : 'Network error';
    return { ok: false, ref: null, error: `Could not reach ${carrier} — ${message}` };
  }
}
