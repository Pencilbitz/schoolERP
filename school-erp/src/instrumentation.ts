import * as Sentry from '@sentry/nextjs';
import type { Instrumentation } from 'next';

import { isFrameworkControlFlow } from '@/lib/observability/expected';

/**
 * Where the server-side reporter is started — Next 16's `instrumentation.ts`.
 *
 * `register()` runs once per server instance, before the first request is
 * served, which is what makes it the only place an error reporter can be
 * installed early enough to catch a failure during start-up.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    await import('./sentry.server.config');
  }
  if (process.env.NEXT_RUNTIME === 'edge') {
    await import('./sentry.edge.config');
  }
}

/**
 * Every server error Next captures — and why this one does NOT write to
 * `app_errors`.
 *
 * It is tempting to report here as well, since this hook sees more than any
 * other single place. It would double-count. A server component that throws
 * renders its nearest `error.tsx`, and all five of those boundaries already
 * report to the in-house log with the school and the role attached (0345). So
 * the same failure would arrive twice: once from the boundary, correctly
 * attributed, and once from here, where there is no session to attribute it to
 * and `cookies()` may not even be readable. The grouped console sorts by
 * occurrence count to decide what gets fixed next, so double-counting is not a
 * cosmetic problem — it reorders the list.
 *
 * So the split is: the boundaries own `app_errors`, this hook owns GlitchTip.
 * Between them nothing is lost, and the stack that arrives here is the better
 * one — it is the server's own, before React has re-thrown it.
 */
export const onRequestError: Instrumentation.onRequestError = async (
  error,
  request,
  context,
) => {
  // A `redirect()` is not a failure. The SDK filters these too; this is in
  // front of it so the intent is visible at the call site rather than trusted
  // to a vendor's internals.
  if (isFrameworkControlFlow(error)) return;

  await Sentry.captureRequestError(error, request, context);
};
