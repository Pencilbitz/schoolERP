import * as Sentry from '@sentry/nextjs';

import {
  sentryEnabled,
  sharedSentryOptions,
  withoutUnsupportedIntegrations,
} from '@/lib/observability/sentry';

/**
 * The browser's reporter — Next 16's `instrumentation-client.ts`.
 *
 * This file runs after the document loads and BEFORE React hydrates, which is
 * the only window in which a reporter can see the failure this project could
 * never diagnose: a client component that throws during hydration. The page is
 * server-rendered, so it looks fine; nothing below it works, because hydration
 * stopped. It has been reported as "the Sign in button does nothing" and as
 * "the page is frozen", and neither description reaches a stack.
 *
 * ── What this adds over the five error boundaries ─────────────────────────
 * A React error boundary only sees errors thrown during RENDER. Three quarters
 * of what actually breaks in a browser is not a render:
 *
 *   - a throw inside an event handler (the click that silently does nothing)
 *   - an unhandled promise rejection (the save that never resolves, and whose
 *     toast therefore never appears either way)
 *   - a failure during hydration, before any boundary is mounted
 *
 * The global handlers the SDK installs here catch all three, and none of them
 * writes to `app_errors` — a boundary is what writes there. So the two logs do
 * not double-count: `app_errors` holds render failures and reported action
 * failures with the school attached, GlitchTip holds everything, with a stack
 * that source maps can turn back into a file and a line.
 */
if (sentryEnabled) {
  Sentry.init({
    ...sharedSentryOptions(),
    /*
     * `BrowserSession` comes out — GlitchTip has no session endpoint and would
     * accept the envelope and drop it. See `lib/observability/sentry.ts`.
     *
     * No `replayIntegration` either, which is the other half of the saving:
     * session replay is both unsupported there and the single largest piece of
     * the SDK, and this bundle is already carried by every page in the
     * application.
     */
    integrations: withoutUnsupportedIntegrations,
  });
}

/**
 * A navigation breadcrumb per route change.
 *
 * Worth wiring even with tracing off: the question asked of an error report is
 * almost always "what was the user doing", and on a dashboard with ~300 screens
 * the three routes before the throw answer it faster than the stack does.
 */
export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
