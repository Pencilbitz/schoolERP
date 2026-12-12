import 'server-only';

import { createSign } from 'node:crypto';

import type { ProviderResult } from '@/lib/messaging/kaleyra';
import { takeSendSlot } from '@/lib/messaging/rate-limit';

/**
 * Firebase Cloud Messaging, HTTP v1 — the push gateway.
 *
 * ── What was here before ──────────────────────────────────────────────────
 * Nothing. `device_tokens` has existed since 0393, `message_outbox.channel`
 * has allowed 'push' since 0430, `deliver.ts` returned without sending for it
 * and `message_log` had never recorded a single push row in the product's
 * life. The only sender that was ever written is the `send-notification` edge
 * function, which is not deployed (404) and could not have been used by a
 * schedule anyway: it authenticates its caller with `auth.getUser(jwt)`, and a
 * cron has no user.
 *
 * So push moves where every other channel already lives — an adapter behind
 * `lib/messaging`, queued through the outbox, drained by the worker. That is
 * what makes it sendable by a schedule, retryable, rate-limited and recorded
 * per recipient, none of which an edge function invoked from a browser was.
 *
 * ── Why the access token is cached, and why that is the scale decision ────
 * FCM v1 takes an OAuth2 bearer token, minted by signing a JWT with the
 * service account's private key. RS256 over a 2048-bit key costs a few
 * milliseconds; a million messages that each mint their own token is an hour
 * of pure signing, a million requests to Google's token endpoint, and a
 * certain 429 from it long before that.
 *
 * The token is therefore minted once, kept until five minutes before it
 * expires, and — this is the part that is easy to get wrong — minted under a
 * SINGLE-FLIGHT promise. Without it, the first thousand concurrent sends all
 * see an empty cache and all mint at once, which is the thundering herd the
 * cache existed to prevent, at exactly the moment of peak load.
 *
 * ── Why one request per token, and what that costs ───────────────────────
 * There is no multicast. Google retired the `/batch` endpoint in 2024 and the
 * v1 API sends to one target per call, so a campaign to a million devices is a
 * million HTTPS requests. That is survivable — FCM's own published ceiling is
 * far above what a school estate will ever push, and the requests are small
 * and independent — but only if they are made concurrently over kept-alive
 * connections. The concurrency lives in the drain (its per-school pool) and
 * the pacing in `rate-limit.ts`; what this file must not do is anything
 * per-message that is not strictly necessary. Hence: no client construction,
 * no key parsing and no token minting on the hot path.
 *
 * `sendFcmMulticast` below is the one concession — it fans one notification
 * out across the several devices ONE person owns, concurrently, and reports a
 * single outcome. A parent with a phone and a tablet is two tokens and one
 * message, and should be one outbox row, not two.
 *
 * ── The dead token problem ────────────────────────────────────────────────
 * Tokens rot. A reinstalled app, a cleared browser, a phone restored from
 * backup — each leaves a token that FCM answers `UNREGISTERED` for, forever.
 * Nothing prunes them by itself, so a table that is only ever inserted into
 * grows without bound and every campaign pays for the dead entries in it. The
 * adapter therefore classifies refusals, and `permanent: true` means "this
 * token will never work again" so the caller can delete the row rather than
 * retry it until the attempt limit.
 */

/** What the service account JSON must contain for any of this to work. */
interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

export interface FcmResult extends ProviderResult {
  /**
   * The token is dead and must be deleted, not retried.
   *
   * Distinct from `ok: false` on purpose: a 503 from Google and a token from a
   * phone that was wiped are both failures and opposite instructions.
   */
  permanent: boolean;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

/** Re-mint this long before the hour is up, so no request races the expiry. */
const REFRESH_MARGIN_MS = 5 * 60 * 1000;

let account: ServiceAccount | null | undefined;
let cached: { token: string; expiresAt: number } | null = null;
/** The single-flight latch — see the header. */
let minting: Promise<string> | null = null;

/**
 * The service account, parsed once.
 *
 * `undefined` means "not looked at yet", `null` means "looked at and absent",
 * which is why this is not a plain falsy check: an unconfigured estate would
 * otherwise re-parse and re-fail on every message.
 */
function serviceAccount(): ServiceAccount | null {
  if (account !== undefined) return account;

  const raw = process.env.FIREBASE_SERVICE_ACCOUNT;
  if (!raw || raw.trim() === '') {
    account = null;
    return account;
  }

  try {
    const parsed = JSON.parse(raw) as Partial<ServiceAccount>;
    if (!parsed.client_email || !parsed.private_key || !parsed.project_id) {
      account = null;
      return account;
    }
    account = {
      client_email: parsed.client_email,
      project_id: parsed.project_id,
      // Vercel and GitHub both store this with the newlines escaped, and a key
      // with literal backslash-n in it fails to sign with an error that names
      // neither the key nor the newlines. Normalising here is the difference
      // between "push is broken" and "push works".
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
    };
    return account;
  } catch {
    account = null;
    return account;
  }
}

/** Whether push can be sent at all from this process. */
export function isFcmConfigured(): boolean {
  return serviceAccount() !== null;
}

/** The project the tokens belong to — for the send URL, and for diagnostics. */
export function fcmProjectId(): string | null {
  return serviceAccount()?.project_id ?? null;
}

function base64Url(value: string | Buffer): string {
  return Buffer.from(value)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

/**
 * Sign the assertion Google wants and exchange it for a bearer token.
 *
 * Never called directly — go through `accessToken()`, which is the thing that
 * holds the cache and the latch.
 */
async function mint(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: now,
      exp: now + 3600,
    }),
  );

  const signer = createSign('RSA-SHA256');
  signer.update(`${header}.${claims}`);
  signer.end();
  const signature = base64Url(signer.sign(sa.private_key));
  const assertion = `${header}.${claims}.${signature}`;

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });

  const payload = (await response.json().catch(() => null)) as {
    access_token?: string;
    expires_in?: number;
    error_description?: string;
    error?: string;
  } | null;

  if (!response.ok || !payload?.access_token) {
    throw new Error(
      payload?.error_description ??
        payload?.error ??
        `Google refused the service account (HTTP ${response.status}).`,
    );
  }

  cached = {
    token: payload.access_token,
    expiresAt: Date.now() + (payload.expires_in ?? 3600) * 1000 - REFRESH_MARGIN_MS,
  };
  return cached.token;
}

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (cached && cached.expiresAt > Date.now()) return cached.token;

  // Single-flight. Every caller that arrives while a mint is in progress waits
  // on the SAME promise rather than starting another.
  minting ??= mint(sa).finally(() => {
    minting = null;
  });

  return minting;
}

/**
 * FCM's refusals, sorted into the only two piles that matter to a queue.
 *
 * The codes are from the v1 error model: `error.details[].errorCode` carries
 * the messaging-specific name, and `error.status` the generic gRPC one. Both
 * are read because Google populates them inconsistently across failure modes.
 */
function classify(status: number, body: FcmErrorBody | null): { permanent: boolean; detail: string; code: string | null } {
  const details = body?.error?.details ?? [];
  const messagingCode =
    details.find((d) => typeof d?.errorCode === 'string')?.errorCode ?? null;
  const code = messagingCode ?? body?.error?.status ?? null;
  const detail = body?.error?.message ?? `Firebase refused the message (HTTP ${status}).`;

  // The token is gone for good. Delete it; retrying cannot change the answer.
  if (
    messagingCode === 'UNREGISTERED' ||
    messagingCode === 'INVALID_ARGUMENT' ||
    messagingCode === 'SENDER_ID_MISMATCH' ||
    status === 404
  ) {
    return { permanent: true, detail, code };
  }

  // 401/403 is the SERVICE ACCOUNT, not the token — every message will fail
  // the same way until somebody fixes the credential, but the tokens are
  // innocent and must not be deleted.
  return { permanent: false, detail, code };
}

interface FcmErrorBody {
  error?: {
    message?: string;
    status?: string;
    details?: { errorCode?: string }[];
  };
}

export interface PushPayload {
  title: string;
  body: string;
  /**
   * Where tapping it should land. Carried as data rather than in the
   * notification block because only the app can decide what a path means.
   */
  link?: string | null;
  /** Anything else the app wants; values must be strings — FCM refuses others. */
  data?: Record<string, string>;
}

/**
 * Send one notification to one device.
 *
 * Returns rather than throws for anything the gateway said, because a refusal
 * is data the queue must record; it throws only when this process cannot send
 * at all, which is a different problem with a different fix.
 */
export async function sendFcm(token: string, payload: PushPayload): Promise<FcmResult> {
  const sa = serviceAccount();
  if (!sa) {
    return {
      ok: false,
      ref: null,
      error: 'Push is not configured — FIREBASE_SERVICE_ACCOUNT is not set.',
      code: 'not-configured',
      permanent: false,
    };
  }

  let bearer: string;
  try {
    bearer = await accessToken(sa);
  } catch (error) {
    return {
      ok: false,
      ref: null,
      error: error instanceof Error ? error.message : 'Could not authenticate with Firebase.',
      code: 'auth',
      permanent: false,
    };
  }

  const data: Record<string, string> = { ...(payload.data ?? {}) };
  if (payload.link) data.link = payload.link;

  // Immediately before the request and around nothing else — a slot is claimed
  // the moment this is called, so anything else inside the gate spends a slot on
  // work that is not a message. See `rate-limit.ts`.
  await takeSendSlot('fcm');

  const response = await fetch(
    `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`,
    {
      method: 'POST',
      headers: {
        authorization: `Bearer ${bearer}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: { title: payload.title, body: payload.body },
          data,
          // Both platform blocks are stated rather than left to the default.
          // Android's default channel shows nothing on newer versions unless a
          // channel is named, and an iOS payload without `sound` arrives
          // silently — the two commonest "push works but nobody noticed it"
          // reports.
          android: {
            priority: 'HIGH',
            notification: { channel_id: 'schoolradar_default', sound: 'default' },
          },
          apns: {
            headers: { 'apns-priority': '10' },
            payload: { aps: { sound: 'default' } },
          },
          /*
           * No `webpush.fcm_options.link`, on purpose.
           *
           * FCM documents that field as requiring HTTPS, and `link` here is a
           * path ("/parent/notices"). A message FCM refuses as malformed comes
           * back INVALID_ARGUMENT, which `classify` reads as a dead token, so a
           * push that carried a link risked deleting the recipient's devices,
           * the phone's included. The browser SDK's own click handler is not
           * used either: the worker handles clicks itself.
           *
           * The path still travels as `data.link`, and the service worker's own
           * `notificationclick` (public/firebase-messaging-sw.js) and the app
           * both route from that.
           */
        },
      }),
    },
  );

  if (response.ok) {
    const ok = (await response.json().catch(() => null)) as { name?: string } | null;
    return { ok: true, ref: ok?.name ?? null, error: null, code: null, permanent: false };
  }

  const body = (await response.json().catch(() => null)) as FcmErrorBody | null;
  const { permanent, detail, code } = classify(response.status, body);
  return { ok: false, ref: null, error: detail, code, permanent };
}

export interface MulticastOutcome {
  /** True when at least one of this person's devices took it. */
  ok: boolean;
  ref: string | null;
  error: string | null;
  code: string | null;
  /** Tokens FCM refused permanently — the caller deletes these rows. */
  deadTokens: string[];
}

/**
 * One notification, one person, all of their devices.
 *
 * Concurrent rather than sequential: a parent with three devices should cost
 * one round trip of latency, not three. Reaching ANY of them counts as reached
 * — the person got the message — and the tokens that failed permanently come
 * back so they can be pruned in the same pass.
 */
export async function sendFcmMulticast(
  tokens: string[],
  payload: PushPayload,
): Promise<MulticastOutcome> {
  if (tokens.length === 0) {
    return { ok: false, ref: null, error: 'No registered device.', code: 'no-device', deadTokens: [] };
  }

  const results = await Promise.all(
    tokens.map(async (token) => ({ token, result: await sendFcm(token, payload) })),
  );

  const delivered = results.find(({ result }) => result.ok);
  const deadTokens = results
    .filter(({ result }) => result.permanent)
    .map(({ token }) => token);

  if (delivered) {
    return {
      ok: true,
      ref: delivered.result.ref,
      error: null,
      code: null,
      deadTokens,
    };
  }

  // Nothing landed. Report the first refusal — they are nearly always the same
  // refusal, and a joined list of five identical sentences helps nobody.
  const first = results[0].result;
  return {
    ok: false,
    ref: null,
    error: first.error,
    code: first.code ?? null,
    deadTokens,
  };
}

/** Test seam: forget the cached credential and token between cases. */
export function resetFcmCache(): void {
  account = undefined;
  cached = null;
  minting = null;
}
