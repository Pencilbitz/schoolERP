import * as Sentry from '@sentry/nextjs';

import { sharedSentryOptions, sentryEnabled } from '@/lib/observability/sentry';

/**
 * The edge runtime's reporter — middleware, and any route that opts into edge.
 *
 * `src/lib/supabase/middleware.ts` runs here on every request in the
 * application, which makes this the one reporter that sees a failure in the
 * session refresh itself: the shape that logs everybody out at once and that
 * the in-house log cannot record, because recording it needs the session that
 * just failed to load.
 */
if (sentryEnabled) {
  Sentry.init({
    ...sharedSentryOptions(),
    debug: false,
  });
}
