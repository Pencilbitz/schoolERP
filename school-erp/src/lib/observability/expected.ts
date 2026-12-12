/**
 * The refusals that are the product working, not the product breaking.
 *
 * Moved out of `lib/error-report.ts` when the Sentry/GlitchTip reporter arrived.
 * It has to be the SAME list in both places or the split is worse than either
 * half: the in-house log would stay quiet about a duplicate-name warning while
 * GlitchTip paged somebody about it, and the first instinct on seeing a
 * thousand "that name is taken" events is to turn the whole reporter off.
 *
 * `lib/error-report.ts` is `server-only`, and `beforeSend` runs in the browser
 * too, so neither could import from the other. This module has no runtime of
 * its own and is imported by both.
 */

/**
 * This list is what makes reporting from ~1,100 call sites survivable. A clerk
 * typing a class name that already exists raises `23505`; a bursar deleting a
 * fee head still in use raises `23503`; every `RAISE EXCEPTION` this
 * application wrote raises `P0001` and carries a sentence we composed for a
 * human ("A fare a family has paid cannot be re-priced"). None of them is a
 * defect, and logging them would bury the real ones under a day's typos.
 *
 * Everything else IS reported, and deliberately so — the codes that are not
 * here are the ones that have actually cost this project money:
 *
 *   42703  column does not exist   — the receipt allocation bug: money in,
 *                                    nothing settled, and the toast said only
 *                                    "Something went wrong"
 *   42P01  relation does not exist — a migration that never ran (G12's case)
 *   42501  insufficient privilege  — an RLS or definer-grant hole
 *   42883  function does not exist — an RPC overload that no longer matches
 *
 * Widening this Set is how you go blind; narrowing it is how you drown.
 */
export const EXPECTED_CODES = new Set([
  '23505', // unique violation — "that name is taken"
  '23503', // foreign key — "this is referenced elsewhere"
  '23514', // check constraint — "outside the allowed range"
  '23P01', // exclusion — "that range overlaps"
  'PGRST116', // no rows — "the record could not be found"
  'P0001', // our own RAISE EXCEPTION, already addressed to a human
]);

/**
 * …and the same line drawn through the OTHER error vocabulary.
 *
 * `EXPECTED_CODES` holds SQLSTATEs, which is every error this application
 * raises except the ones from the auth server. Those arrive as `AuthApiError`
 * with a `code` that is a snake_case slug — a different namespace entirely, so
 * one Set could hold both without collision, and two Sets say which is which.
 *
 * The row that forced this: `action:unknown | invalid login credentials`,
 * written from PRODUCTION (`/var/task/` frames) every time somebody mistyped a
 * password on the live sign-in page. A wrong password is the single most
 * ordinary event an authentication form has; the user is told "Incorrect
 * username or password." and tries again, which is the product working exactly
 * as designed. Recording it did two kinds of damage:
 *
 *   - it put a defect-shaped row at the top of /master/monitoring that no
 *     amount of code reading could ever fix, and
 *   - the sign-in form is the one action reachable with no session at all, so
 *     anyone could write to `app_errors` as fast as they could POST. The
 *     throttle that protects the table drops every insert above 500 rows a
 *     minute PLATFORM-WIDE — so a few seconds of password guessing would
 *     silence the error log for every school at once, and the gap would look
 *     like a quiet period.
 *
 * What is deliberately NOT here is the half that reads like an outage rather
 * than a typo, because those are the auth failures worth being woken for:
 * `unexpected_failure` (the auth server itself broke), `over_*_rate_limit`
 * (this project has had real send-quota outages), `email_address_not_authorized`
 * (SES refusing an unverified recipient — a live misconfiguration, not a user
 * mistake), `bad_json`/`validation_failed` (a malformed payload is OUR bug,
 * and Zod has already checked the user's typing by the time we call), and the
 * whole `hook_*`, `saml_*` and `*_provider_disabled` family, which are
 * configuration rather than conduct.
 */
export const EXPECTED_AUTH_CODES = new Set([
  'invalid_credentials', // wrong username or password — the common case
  'user_not_found', // no such account
  'email_not_confirmed', // the link in the mailbox has not been opened yet
  'phone_not_confirmed', // ditto, by SMS
  'email_exists', // the auth server's 23505…
  'phone_exists', // …
  'user_already_exists', // …
  'identity_already_exists', // …
  'otp_expired', // the one-time code timed out; ask for another
  'same_password', // "the new password must differ from the old one"
  'weak_password', // too short — a rule, stated to the user
  'email_address_invalid', // that is not an address
]);

/**
 * Is this a rule refusing, rather than something broken?
 *
 * Both vocabularies, because a single `catch` in a server action can see
 * either: `signIn` touches the auth server and the `profiles` table in the
 * same try block.
 */
export function isExpectedRefusal(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== 'string') return false;
  return EXPECTED_CODES.has(code) || EXPECTED_AUTH_CODES.has(code);
}

/** Postgres errors arrive as plain objects, not Errors — keep their code. */
export function codeOf(error: unknown): { code?: string; hint?: string } {
  if (!error || typeof error !== 'object') return {};
  const e = error as { code?: unknown; hint?: unknown };
  return {
    ...(typeof e.code === 'string' ? { code: e.code } : {}),
    ...(typeof e.hint === 'string' ? { hint: e.hint } : {}),
  };
}

/**
 * …and the throws that are the FRAMEWORK working.
 *
 * `redirect()` and `notFound()` do their job by throwing. Next.js marks those
 * throws with a `digest` and catches them higher up, so they are control flow
 * that happens to travel as an exception — never a defect.
 *
 * This matters most for `instrumentation.ts`'s `onRequestError`, which Next
 * calls for every server error it captures. Without this check, every
 * `redirect()` in the application — the year switcher, the post-save bounce,
 * the middleware's sign-in hop — would land in `app_errors` as a failure, and
 * the console's "what should we fix next" list would be sorted by whichever
 * redirect is busiest. The in-house log would have become noise on the day it
 * learned about server errors.
 *
 * The Sentry SDK filters these for its own transport already; this predicate is
 * for the paths we write ourselves.
 */
export function isFrameworkControlFlow(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;

  const digest = (error as { digest?: unknown }).digest;
  if (typeof digest === 'string') {
    if (
      digest === 'NEXT_NOT_FOUND' ||
      digest.startsWith('NEXT_REDIRECT') ||
      // `notFound()` and `forbidden()`/`unauthorized()` since Next 15.
      digest.startsWith('NEXT_HTTP_ERROR_FALLBACK')
    ) {
      return true;
    }
  }

  // `unstable_rethrow`'s marker, and the bail-out a dynamic read throws during
  // a static render. Both are Next talking to itself.
  const message = (error as { message?: unknown }).message;
  return (
    typeof message === 'string' &&
    (message.includes('NEXT_REDIRECT') || message === 'DYNAMIC_SERVER_USAGE')
  );
}
