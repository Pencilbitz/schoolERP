/*
 * From `@sentry/core`, not `@sentry/nextjs`: the Next package's type entry is
 * a union of its three runtime builds and re-exports neither `Integration`
 * nor `ErrorEvent`. `@sentry/core` is the SDK's own dependency, so this adds
 * nothing to the tree — and these are type-only imports, erased at build, so
 * this module still has no runtime dependency on the SDK at all.
 */
import type { ErrorEvent, EventHint, Integration } from '@sentry/core';

/*
 * Absolute, not `./expected`. Node's ESM resolver needs an explicit
 * extension on a relative specifier and `scripts/ci/alias-hook.mjs` only
 * bridges `@/…` — so a relative import here is enough to make this module
 * unimportable from the unit suite, which is where the scrubbing rules are
 * pinned. It is also the convention everywhere else in `src`.
 */
import { isExpectedRefusal, isFrameworkControlFlow } from '@/lib/observability/expected';
import { routeOf } from '@/lib/observability/route';

/**
 * One set of Sentry options for the three runtimes — browser, Node and edge.
 *
 * ── Why a second reporter at all ───────────────────────────────────────────
 * 0345 gave this project its own error log (`app_errors`, read at
 * /master/monitoring). That log answers the question a support call starts
 * with — "is this one school or all of them, and since when" — and it answers
 * it better than a vendor would, because it stamps the school and the role
 * from the session. What it does NOT do is give a usable stack: production is
 * minified, so a browser error arrives as `a is not a function` at `page-
 * 4f2c.js:1:28104`, and nothing turns that back into a file and a line.
 *
 * That is the whole division of labour. GlitchTip symbolicates and alerts; the
 * in-house log stays the tenant-aware record of business failures. Both are
 * written, and `EXPECTED_CODES` is shared so they never disagree about what
 * counts as a fault.
 *
 * ── Why GlitchTip changes the options ─────────────────────────────────────
 * GlitchTip speaks the Sentry envelope protocol, so the official SDKs work
 * against it unchanged. It does not implement all of it, and the parts it does
 * not implement are accepted and silently dropped — which is the worst failure
 * shape there is, because the SDK reports success. So the features that would
 * send into a hole are turned off here deliberately, not left at their
 * defaults:
 *
 *   Session tracking   `BrowserSession` is a default integration and GlitchTip
 *                      has no session endpoint. Filtered out below rather than
 *                      via `autoSessionTracking`, which the JS SDK removed in
 *                      v9 — passing that option today does nothing at all.
 *   Tracing            Transactions are only partly supported. `tracesSampleRate`
 *                      defaults to 0; set SENTRY_TRACES_SAMPLE_RATE if the
 *                      instance turns out to handle them.
 *   Session replay     Not implemented. The integration is never added, which
 *                      also keeps ~40 KB of replay bundle out of every page.
 *   Profiling          Not implemented. No profiler integration.
 *
 * Source maps ARE supported by GlitchTip, so the upload is wired in
 * `next.config.ts` — gated on an auth token, because it is the one piece that
 * needs a credential rather than just a DSN.
 *
 * ── Inert without a DSN ───────────────────────────────────────────────────
 * Every `init` is gated on `sentryEnabled`. With no DSN set — which is the
 * state of every developer checkout, and of this repository as committed — the
 * SDK is never initialised and nothing is sent anywhere. That is why this could
 * be merged before the GlitchTip host existed.
 */

/*
 * Read as literal member expressions, never `process.env[name]`: Next inlines
 * `process.env.NEXT_PUBLIC_*` into the client bundle by textual substitution,
 * and a computed lookup is not substituted. It would be `undefined` in the
 * browser and the browser reporter would be silently dead.
 *
 * Server first, so an operator may point the two halves at different projects.
 * `SENTRY_DSN` is not public, so in the browser it is simply `undefined` and
 * the public one is used.
 */
export const SENTRY_DSN = process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN ?? '';

/** No DSN, no reporter. The whole integration is opt-in by environment. */
export const sentryEnabled = SENTRY_DSN.trim().length > 0;

export const SENTRY_ENVIRONMENT =
  process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ??
  process.env.VERCEL_ENV ??
  process.env.NODE_ENV ??
  'development';

/**
 * Which build an event came from.
 *
 * `withSentryConfig` injects a release into the bundles by itself; this is the
 * explicit override, and on Vercel the commit SHA is the most useful value
 * there is — it is what a stack trace has to be matched against.
 */
export const SENTRY_RELEASE =
  process.env.NEXT_PUBLIC_SENTRY_RELEASE ?? process.env.VERCEL_GIT_COMMIT_SHA ?? undefined;

/**
 * 0 unless an operator opts in — see the GlitchTip note above.
 *
 * Both spellings are read because only `NEXT_PUBLIC_*` reaches the browser:
 * with just `SENTRY_TRACES_SAMPLE_RATE` set, the server would sample and the
 * browser would silently stay at 0, which looks like "tracing is broken" rather
 * than "tracing is half-configured". `next.config.ts` reads the same pair to
 * decide whether to tree-shake the tracing code out of the bundle, so the two
 * cannot drift.
 */
const TRACES_SAMPLE_RATE =
  Number(
    process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE ??
      process.env.SENTRY_TRACES_SAMPLE_RATE ??
      '0',
  ) || 0;

/* -------------------------------------------------------------------------- */
/* Scrubbing                                                                  */
/*                                                                            */
/* A stack trace from this application quotes row data — "Rahul Sharma is not  */
/* enrolled in 7-B" is a realistic message, and the URL it failed on may carry */
/* a parent's phone number as a query parameter. The instance is self-hosted,  */
/* which is the main reason this is acceptable at all: the data does not leave */
/* infrastructure the school's operator already controls.                      */
/*                                                                            */
/* What is still worth masking is the two identifiers that are reused ACROSS   */
/* systems, because those are the ones whose leak compounds — an email address */
/* and a mobile number are a family's login at the bank too. A child's name in */
/* a message is not reversible into anything and is left alone; it is also the */
/* part that makes the error diagnosable.                                      */
/* -------------------------------------------------------------------------- */

const EMAIL = /[\w.!#$%&'*+/=?^`{|}~-]+@[\w-]+(?:\.[\w-]+)+/g;

/**
 * An Indian mobile number, with or without the country code.
 *
 * Anchored on a leading 6-9 rather than matching any ten digits, so a row
 * count, a receipt number or an amount keeps its value: `1234567890` and
 * `28800` are both left alone, and a trailing `\b` stops the pattern eating
 * ten digits out of the middle of a uuid.
 *
 * The leading `\b` is INSIDE the optional country code, not in front of it.
 * In front, it could never match at the `+` — a space followed by `+` is not a
 * word boundary — so the group was skipped and `+91 9123456780` came out as
 * `+<phone>`, with the country code still in the text it was meant to remove.
 * Pinned by `scripts/test/unit/error-scrubbing.test.ts`.
 */
const PHONE = /(?:\+?91[-\s]?)?\b[6-9]\d{9}\b/g;

function maskText(value: string): string {
  return value.replace(EMAIL, '<email>').replace(PHONE, '<phone>');
}

function maskMaybe(value: unknown): string | undefined {
  return typeof value === 'string' ? maskText(value) : undefined;
}

/**
 * `beforeSend` — the last gate before an event leaves the process.
 *
 * Returning null drops the event entirely, and two classes of throw are
 * dropped here for the same reason they are dropped from `app_errors`: a
 * duplicate-name refusal and a `redirect()` are the product and the framework
 * working. Reporting them would make the first hour with this tool look like a
 * platform on fire and the first instinct would be to switch it off.
 */
export function scrubSentryEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent | null {
  const original = hint?.originalException;

  if (isExpectedRefusal(original) || isFrameworkControlFlow(original)) return null;

  if (event.message) event.message = maskText(event.message);

  for (const value of event.exception?.values ?? []) {
    const masked = maskMaybe(value.value);
    if (masked !== undefined) value.value = masked;
  }

  for (const crumb of event.breadcrumbs ?? []) {
    const masked = maskMaybe(crumb.message);
    if (masked !== undefined) crumb.message = masked;
  }

  if (event.request) {
    /*
     * The headers and the body go, wholesale.
     *
     * A cookie header is a session this project mints — it is a credential,
     * and one that would be replayable by anyone who can read the issue. The
     * body of a failed server action is a form submission: a student's record,
     * a parent's number, sometimes a password reset. Neither is worth the
     * diagnostic value, and `sendDefaultPii: false` does not cover the body.
     */
    delete event.request.cookies;
    delete event.request.data;

    const headers = event.request.headers;
    if (headers) {
      for (const name of Object.keys(headers)) {
        if (/^(cookie|authorization|x-forwarded-for|x-real-ip|apikey)$/i.test(name)) {
          delete headers[name];
        }
      }
    }

    // The ids come out for the same reason they do in `app_errors`: an event
    // whose URL still names a row groups once per row, and the grouped list is
    // what decides what gets fixed.
    if (typeof event.request.url === 'string') {
      event.request.url = maskText(routeOf(event.request.url));
    }
  }

  return event;
}

/**
 * The options every runtime shares.
 *
 * Spread into each `Sentry.init` rather than exported as one object, so a
 * runtime can still override a field — the server adds `onRequestError`
 * plumbing, the browser drops an integration.
 */
export function sharedSentryOptions() {
  return {
    dsn: SENTRY_DSN,
    enabled: sentryEnabled,
    environment: SENTRY_ENVIRONMENT,
    release: SENTRY_RELEASE,
    /*
     * Off. `sendDefaultPii` attaches the IP address and the request headers to
     * every event, and this application's users are schoolchildren's families.
     * `app_errors` records the IP already, behind a super-admin-only read
     * policy, which is the right place for it.
     */
    sendDefaultPii: false,
    tracesSampleRate: TRACES_SAMPLE_RATE,
    /*
     * 30, down from 100. Breadcrumbs are mostly navigation and fetch lines, and
     * every one of them is a URL that may carry a name. Fewer is both less to
     * scrub and less to store on an instance somebody is self-hosting.
     */
    maxBreadcrumbs: 30,
    beforeSend: scrubSentryEvent,
    /*
     * Non-actionable browser noise. Deliberately short: the instinct to add
     * "Load failed" and "Failed to fetch" here is how a real outage becomes
     * invisible, because that is exactly what a browser says when the server
     * has stopped answering.
     */
    ignoreErrors: [
      // Fired by well-behaved layout code; not a defect and not fixable.
      'ResizeObserver loop completed with undelivered notifications',
      'ResizeObserver loop limit exceeded',
      // A cross-origin script this page does not control.
      'Script error.',
    ],
  };
}

/**
 * Default integrations minus the ones GlitchTip has no endpoint for.
 *
 * Passed as a function so the SDK's own defaults are still assembled — a
 * hand-written array would silently drop whatever the next SDK version adds.
 */
export function withoutUnsupportedIntegrations(defaults: Integration[]): Integration[] {
  return defaults.filter((integration) => integration.name !== 'BrowserSession');
}
