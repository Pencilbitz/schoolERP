import 'server-only';

import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * "This request is the phone, signed in as the holder of this token."
 *
 * ── Why it exists ───────────────────────────────────────────────────────────
 * Every server action in the application finds its caller the same two ways:
 * `createClient()` reads the Supabase session out of the cookie jar, and
 * `getSession()` verifies it and loads the grants. The phone has no cookie —
 * it carries its session in an `Authorization: Bearer` header — so a route
 * under `/api/mobile` could not run any of those actions, and the app was left
 * to re-implement them: the student save alone enforces the school's required
 * fields, its custom fields, the section's seats, the fee-category lock after
 * money has come in, and the enrolment alert. A second copy of that on the
 * phone is a second set of rules to drift.
 *
 * So a mobile route that has PROVED its bearer token can say so for the
 * duration of one call, and inside that call `createClient()` answers with a
 * client that is that user, and `getSession()` verifies that token instead of
 * a cookie. The web's own `createStudent`, `updateStudent`, `createStaff` and
 * `updateStaff` then run unchanged — same checks, same grants, same RLS.
 *
 * ── What it cannot do ───────────────────────────────────────────────────────
 * It widens nothing. The token is the user's own; PostgREST verifies it on
 * every statement exactly as it verifies a cookie's, and `getClaims(token)`
 * checks its signature before `getSession` believes a word of it. The store is
 * request-scoped (`AsyncLocalStorage`), so it ends with the call that set it
 * and is never visible to a browser request running alongside.
 */
const store = new AsyncLocalStorage<{ token: string }>();

/** The bearer token of the phone this request is running as, or null. */
export function mobileCallerToken(): string | null {
  return store.getStore()?.token ?? null;
}

/**
 * Runs `work` as the phone's user. Call only after the token has been
 * verified (`admin.auth.getUser(token)`), and only from `/api/mobile/*`.
 */
export function runAsMobileCaller<T>(token: string, work: () => Promise<T>): Promise<T> {
  return store.run({ token }, work);
}
