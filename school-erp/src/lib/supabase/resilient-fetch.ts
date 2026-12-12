/**
 * The `fetch` every server-side Supabase client uses: Node's own, plus ONE
 * retry when the connection to Supabase could not be made at all.
 *
 * ── Why ─────────────────────────────────────────────────────────────────────
 * Node's `fetch` reports every transport failure as the same bare
 * `TypeError: fetch failed`. `getPageSession()` turns that into a thrown
 * error, the layout cannot render, and the person sees "Something went wrong"
 * for what was a single missed connection. It is most likely on the first
 * request a server makes after sitting idle — a recycled serverless instance,
 * a dev server just started — when DNS, TCP and TLS to the database all start
 * from cold and undici gives up on the connect after ten seconds. Measured on
 * 2026-12-03: `GET /dashboard 500 in 21.0s`, on the first request after
 * `next dev` came up, and fine on the next.
 *
 * ── What is retried, and why that is safe ───────────────────────────────────
 *   * A connection that never OPENED — refused, timed out connecting, a DNS
 *     lookup that failed — for any method. Nothing reached the server, so
 *     nothing can have run, and sending the same request again cannot write
 *     anything twice.
 *   * Any transport failure on a GET or HEAD, which read and change nothing.
 *
 * NOT retried: a connection that opened and then broke on a POST, PATCH or
 * DELETE. The write may have landed before the socket closed, and repeating it
 * is how one receipt becomes two. Nor a request the caller aborted, nor one
 * whose body is a stream that has already been read.
 *
 * One retry, not a loop: a database that is really down should be reported in
 * seconds, not after a queue of attempts.
 */

type Fetch = typeof fetch;

const RETRY_DELAY_MS = 300;

/**
 * Codes that mean the TCP/TLS connection was never established. `ETIMEDOUT`
 * belongs here because undici reports a response that is slow as
 * `UND_ERR_HEADERS_TIMEOUT` / `UND_ERR_BODY_TIMEOUT`, never as `ETIMEDOUT`.
 */
const NEVER_CONNECTED = new Set([
  'UND_ERR_CONNECT_TIMEOUT',
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ETIMEDOUT',
]);

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** The code behind undici's `fetch failed`, or the codes behind an AggregateError of attempts. */
function causeCodes(error: unknown): string[] {
  const cause = (error as { cause?: unknown } | null)?.cause as
    | { code?: unknown; errors?: unknown }
    | undefined;
  if (!cause || typeof cause !== 'object') return [];

  const codes: string[] = [];
  if (typeof cause.code === 'string') codes.push(cause.code);
  // Happy-eyeballs (`autoSelectFamily`) tries every address and fails with an
  // AggregateError holding one error per attempt.
  if (Array.isArray(cause.errors)) {
    for (const each of cause.errors) {
      const code = (each as { code?: unknown } | null)?.code;
      if (typeof code === 'string') codes.push(code);
    }
  }
  return codes;
}

/** Node's fetch rejected before any response arrived (as opposed to an HTTP error status). */
function isTransportFailure(error: unknown): boolean {
  return error instanceof TypeError && /fetch failed/i.test(error.message);
}

export function neverConnected(error: unknown): boolean {
  if (!isTransportFailure(error)) return false;
  const codes = causeCodes(error);
  return codes.length > 0 && codes.every((code) => NEVER_CONNECTED.has(code));
}

function methodOf(input: Parameters<Fetch>[0], init?: RequestInit): string {
  const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
  return method.toUpperCase();
}

/** A body that can be sent a second time — anything but a stream, which reads once. */
function replayable(input: Parameters<Fetch>[0], init?: RequestInit): boolean {
  if (input instanceof Request) return false;
  const body = init?.body;
  return !(typeof ReadableStream !== 'undefined' && body instanceof ReadableStream);
}

export function shouldRetry(
  error: unknown,
  input: Parameters<Fetch>[0],
  init?: RequestInit,
): boolean {
  if (init?.signal?.aborted) return false;
  if (!isTransportFailure(error) || !replayable(input, init)) return false;
  return neverConnected(error) || SAFE_METHODS.has(methodOf(input, init));
}

function describe(input: Parameters<Fetch>[0]): string {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  try {
    const { pathname } = new URL(url);
    return pathname;
  } catch {
    return 'request';
  }
}

export function createResilientFetch(
  base: Fetch,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
): Fetch {
  return async function resilientFetch(input, init) {
    try {
      return await base(input, init);
    } catch (error) {
      if (!shouldRetry(error, input, init)) throw error;

      // Said out loud: a retry that keeps happening is a network problem
      // somebody should look at, and it would otherwise be invisible.
      console.warn(
        `[supabase] ${methodOf(input, init)} ${describe(input)} got no answer (${
          causeCodes(error).join(',') || 'no code'
        }) — retrying once`,
      );
      await wait(RETRY_DELAY_MS);
      return base(input, init);
    }
  } as Fetch;
}

/** Node's global `fetch`, looked up at call time so test doubles and instrumentation still apply. */
export const resilientFetch: Fetch = createResilientFetch((input, init) => fetch(input, init));
