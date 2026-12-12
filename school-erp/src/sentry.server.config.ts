import * as Sentry from '@sentry/nextjs';

import { sharedSentryOptions, sentryEnabled } from '@/lib/observability/sentry';

/**
 * The Node runtime's reporter. Loaded by `instrumentation.ts`'s `register()`.
 *
 * A separate module rather than a branch inside `register`, because an
 * `await import()` is the only way to keep the Node SDK — OpenTelemetry and all
 * of its instrumentation — out of the edge bundle, which has a hard size limit
 * and cannot run most of it anyway.
 */
if (sentryEnabled) {
  Sentry.init({
    ...sharedSentryOptions(),
    /*
     * Node sessions are "request sessions" — crash-free-rate for a server — and
     * GlitchTip has no endpoint for them. The Node SDK gates them behind
     * tracing, which is already off, so there is no integration to filter here
     * the way the browser needs one.
     */
    debug: false,
  });
}
