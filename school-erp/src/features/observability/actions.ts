'use server';

import { recordAppError, routeOf } from '@/lib/error-report';

/**
 * The client's way into the error log — 0345.
 *
 * An error boundary is a client component, so it cannot write to the database
 * itself. This is the one server action it calls, and it exists rather than an
 * `/api/errors` route for two reasons:
 *
 *   1. A server action posts back to the URL the user is already on, so it
 *      passes middleware wherever the failure happened. An `/api` route would
 *      not: portal logins are refused everything under `/api` except the PDF
 *      door, which means the parent portal — where a family, not a colleague,
 *      is looking at the broken screen — is exactly where reporting would
 *      have silently done nothing.
 *   2. The session travels with it, so `record_app_error` can stamp the school
 *      and the user without the browser asserting either.
 *
 * G2 note: this module exports one async function and nothing else. A `const`
 * here would arrive on the client as `undefined`, and the failure would show up
 * as an empty unhandled rejection inside the error boundary — an error while
 * reporting an error, which is the worst possible place for it.
 */
export async function reportClientError(input: {
  message?: string;
  digest?: string | null;
  stack?: string | null;
  url?: string | null;
  boundary?: string;
  userAgent?: string | null;
}): Promise<void> {
  const message = typeof input?.message === 'string' ? input.message.trim() : '';
  if (!message) return;

  await recordAppError({
    source: 'client',
    message,
    digest: typeof input.digest === 'string' ? input.digest : null,
    stack: typeof input.stack === 'string' ? input.stack : null,
    url: typeof input.url === 'string' ? input.url : null,
    route: routeOf(input.url),
    userAgent: typeof input.userAgent === 'string' ? input.userAgent : null,
    context: { boundary: input.boundary ?? 'unknown' },
  });
}
