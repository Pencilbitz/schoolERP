/**
 * Telling "signed out" apart from "could not tell".
 *
 * Every auth check in this application is really two questions wearing one
 * coat: *is this person signed in*, and *did we manage to find out*. Collapsing
 * them is the single most expensive bug this project has had, because the
 * collapse is invisible — the user is shown a login screen, which is exactly
 * what a genuine sign-out looks like, and the only person who knows the
 * difference is the one who did nothing wrong and got logged out anyway.
 *
 * A call to the auth server can come back three ways:
 *
 *   * a verdict on the CREDENTIAL — 401, 403, or a code naming the token as
 *     missing or revoked. This is an answer, and it means signed out.
 *   * a verdict on the REQUEST — 429 because the auth server is busy, 408
 *     because it timed out, 400 `refresh_token_already_used` because a
 *     concurrent request rotated first. These are 4xx and they are not about
 *     the user at all.
 *   * no answer — a 5xx, a socket that closed, a JWKS fetch that never
 *     returned. Common on a cold serverless instance, which is exactly the
 *     state a tab left idle for twenty minutes comes back to.
 *
 * Only the first may end a session. This module is the one place that decides,
 * so the middleware and the page-level session resolver cannot drift apart —
 * they have twice before.
 */

/** The parts of an auth error worth reasoning about. */
export type AuthFailure =
  | { name?: string; status?: number; code?: string; message?: string }
  | null
  | undefined;

/**
 * Error codes that name the credential itself as gone.
 *
 * Deliberately NOT here: `refresh_token_already_used`. It is the ordinary
 * outcome of two concurrent requests rotating the same token — one page load is
 * a dozen of them — and the session it refers to is very much alive.
 */
const AUTHORITATIVE_CODES = new Set([
  'refresh_token_not_found',
  'session_not_found',
  'session_expired',
  'user_not_found',
  'user_banned',
]);

/**
 * Answers that arrive with no code at all, identified by class instead.
 *
 * `AuthSessionMissingError` is auth-js reporting that it looked in the cookie
 * jar and found nothing to work with — status 400, no code, the message "Auth
 * session missing!". By the shape of it that is indistinguishable from the 400s
 * this module exists to forgive, so it was forgiven: the middleware read "there
 * is no session to refresh" as "could not tell whether there is a session" and
 * let the request through.
 *
 * It is not the auth server being busy. It is local storage being empty, which
 * is the most definite answer there is.
 */
const AUTHORITATIVE_NAMES = new Set(['AuthSessionMissingError']);

/** Did somebody actually SAY this browser has no session? */
export function isAuthoritative(error: AuthFailure): boolean {
  if (!error) return false;
  if (error.status === 401 || error.status === 403) return true;
  if (typeof error.name === 'string' && AUTHORITATIVE_NAMES.has(error.name)) return true;
  return typeof error.code === 'string' && AUTHORITATIVE_CODES.has(error.code);
}

/**
 * The question the call sites actually ask: an identity read came back with
 * nobody in it — is that a verdict, or a shrug?
 *
 * `isAuthoritative` can only weigh an error, and the case that broke this was
 * the one with NO error. `getClaims()` resolves the stored session first and
 * returns `{ data: null, error: null }` when there is nothing to resolve —
 * storage empty, or holding a blob auth-js could not parse and has just torn
 * down. Nothing failed; the answer is simply "no session here".
 *
 * Read as an error that happened to be absent, that silence classified as
 * transient, and the two layers then disagreed in the worst possible
 * direction: the middleware let the request through because it could not prove
 * the user was signed out, and `getSession()` threw for the same reason. The
 * user got "Something went wrong" on every page and no route to /login — a
 * dead end that "Try again" cannot leave, because trying again asks the same
 * empty cookie jar the same question.
 *
 * The concrete way in is a cookie for a DIFFERENT Supabase project: rename the
 * project ref in `.env.local` and every browser that was signed in to the old
 * one keeps an `sb-<old-ref>-auth-token` cookie. It satisfies
 * `holdsAuthCookie`, so the browser looks signed in; it is invisible to the
 * client, which reads `sb-<new-ref>-auth-token`, so it resolves to nothing. A
 * blanked or truncated cookie chunk arrives at the same place.
 *
 * So: silence from every attempt is a verdict — nothing went wrong, and there
 * is nobody there. An actual failure still has to earn the verdict through
 * `isAuthoritative`.
 */
export function meansSignedOut(...attempts: AuthFailure[]): boolean {
  if (attempts.every((attempt) => !attempt)) return true;
  return attempts.some(isAuthoritative);
}

/**
 * Is the browser still carrying a Supabase auth cookie?
 *
 * Matches the chunked names (`…-auth-token.0`) as well as the whole one. A
 * request with no such cookie has nothing to lose and needs none of the care
 * above — it is simply a visitor.
 */
export function holdsAuthCookie(cookies: readonly { name: string }[]): boolean {
  return cookies.some((cookie) => cookie.name.includes('-auth-token'));
}

/** One line naming why a browser that HAD a session no longer has one. */
export function describeAuthLoss(
  where: string,
  attempts: Record<string, AuthFailure>,
  extra: Record<string, string | number | boolean> = {},
): string {
  const parts = Object.entries(attempts).map(
    ([name, error]) =>
      `${name}(status=${error?.status ?? 'none'} code=${error?.code ?? 'none'} message=${
        error?.message ?? 'none'
      })`,
  );
  const tail = Object.entries(extra).map(([key, value]) => `${key}=${value}`);
  return `[auth] ${where}: a browser holding an auth cookie has no usable session — ${[
    ...parts,
    ...tail,
  ].join(' ')}`;
}

/**
 * ── And the third edge: a transient verdict that never ends ─────────────────
 *
 * Everything above decides ONE request. It says nothing about the tenth in a
 * row, and that omission is its own dead end — the same dead end `meansSignedOut`
 * describes, reached from the other side.
 *
 * `refresh_token_already_used` is the case that matters, and forgiving it is
 * right for about ten seconds. Supabase rotates refresh tokens and keeps a
 * **reuse interval** — by default 10s — during which presenting the old token
 * again returns the same new session. That is the rotation race: one page is a
 * dozen requests through the middleware, they all present the same token, and
 * the losers must not be read as a sign-out.
 *
 * Outside that interval the same answer means the opposite thing. Supabase
 * detects the reuse and REVOKES the whole session family, so every later
 * attempt is answered `refresh_token_already_used` too — for ever, because the
 * browser is holding a credential the auth server has permanently retired.
 * Forgiven unconditionally, that is "Something went wrong" on every page with
 * no route to /login: precisely the failure the rest of this module exists to
 * stop, differing only in which layer refuses to draw a conclusion.
 *
 * Recorded on 2026-09-12, in `app_errors`: "Could not confirm your session just
 * now" on /chat, /academics/calendar and /exams/masters/<id>, thrown from
 * `getSession()` across a five-minute window and again from the 60-second
 * presence heartbeat. Every page the user opened, for as long as they kept
 * opening pages. The same tab left idle is how they got there — the access
 * token expires after an hour, the refresh that follows loses a race, and
 * nothing afterwards can win one.
 *
 * So a transient verdict now has a clock on it. A run of unanswerable failures
 * is forgiven while it could still be a blip, and once it has outlasted every
 * blip this project has ever measured it becomes an answer: the credential does
 * not work, the browser is signed out, and /login is a door rather than a wall.
 *
 * Sixty seconds, not ten. The reuse interval is the shortest thing that has to
 * fit inside this window, not the longest — a cold serverless instance fetching
 * JWKS, a burst of 429s, a laptop waking onto a dead network all resolve well
 * inside a minute. The cost of being wrong is one sign-in; the cost of the wall
 * is every page, until the user clears their cookies.
 */
export const TRANSIENT_GRACE_MS = 60_000;

/**
 * Where the clock is kept.
 *
 * A cookie, because the middleware is the only layer that sees every request
 * and it holds no state between them. Deliberately NOT named `…-auth-token`:
 * `holdsAuthCookie` matches on that substring, and a bookkeeping cookie that
 * made a signed-out visitor look like they were carrying a session would start
 * the very failure it is here to end.
 */
export const AUTH_RETRY_COOKIE = 'sb-auth-retry';

/** Cookie attributes for the stamp. Short-lived: the run it times is, too. */
export const AUTH_RETRY_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax',
  maxAge: 300,
} as const;

/**
 * How long a gap may fall inside one run of failures before it is two runs.
 *
 * The stamp is cleared the moment a request succeeds, so in practice a run is
 * consecutive because it was tidied up after. `CONTINUITY_MS` is what makes it
 * consecutive even when the tidying was lost — a cookie write dropped, a
 * response rebuilt underneath it, a tab that simply went quiet. Without it a
 * stale stamp is a spent grace, and the next single blip an hour later would
 * escalate on its first attempt: the false sign-out this whole module exists to
 * stop, reintroduced by the guard against its opposite.
 *
 * Ninety seconds, so the 60-second presence heartbeat alone is enough to hold a
 * run open while a user sits looking at the error page without clicking.
 */
export const TRANSIENT_CONTINUITY_MS = 90_000;

/** A run of unanswerable failures: when it began, and when it was last seen. */
export interface TransientRun {
  startedAt: number;
  lastSeenAt: number;
}

/**
 * Reads the stamp, and decides whether it still describes THIS run.
 *
 * `null` for "no run in progress" — no stamp, a stamp that is not two numbers,
 * or one whose last sighting is old enough that whatever it was timing is over.
 * A stamp from the FUTURE is a clock that moved between requests (the same skew
 * this module already has to reason about on `expires_at`); it restarts the run
 * rather than expiring it instantly, because a forgiving read of a broken clock
 * signs nobody out.
 */
export function readTransientRun(value: string | undefined | null, now: number): TransientRun | null {
  if (!value) return null;

  const [started, lastSeen] = value.split(':').map(Number);
  if (!Number.isFinite(started) || !Number.isFinite(lastSeen)) return null;
  if (started <= 0 || lastSeen <= 0) return null;
  if (now - lastSeen > TRANSIENT_CONTINUITY_MS) return null;

  return { startedAt: Math.min(started, now), lastSeenAt: Math.min(lastSeen, now) };
}

/** The cookie value recording that this run has just been seen again. */
export function stampTransientRun(run: TransientRun | null, now: number): string {
  return `${run?.startedAt ?? now}:${now}`;
}

/** Has a run gone on long enough to stop being a blip and start being an answer? */
export function transientGraceExpired(run: TransientRun | null, now: number): boolean {
  return run !== null && now - run.startedAt > TRANSIENT_GRACE_MS;
}
