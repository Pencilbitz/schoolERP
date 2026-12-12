'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

import { AlertTriangle, RotateCcw } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { reportClientError } from '@/features/observability/actions';

/**
 * The public portal's error boundary — 0345.
 *
 * This covers `/apply` and `/pay`: an admission form and a payment link, opened
 * by somebody with no account, often from a WhatsApp message, on a phone. They
 * are the highest-stakes failures in the application and the ones nothing could
 * ever record — no session, so no school to attribute the error to, which is
 * exactly why `record_app_error` is granted to `anon`.
 *
 * There is deliberately no link anywhere. The portal layout offers no way into
 * the rest of the application on purpose, and an error screen is not the place
 * to start.
 */
export default function PublicPortalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);

    // GlitchTip gets the stack, source-mapped. The report below gets the school.
    Sentry.captureException(error, { tags: { boundary: 'public-portal' } });

    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'public-portal',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <Card className="w-full max-w-md items-center gap-4 p-6 text-center sm:p-8">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-destructive-subtle">
          <AlertTriangle className="size-6 text-destructive" aria-hidden />
        </span>
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight">Could not load this page</h1>
          <p className="text-sm text-muted-foreground">
            Try opening the page again. Ask the school office for help if it still does not open.
          </p>
          {error.digest && (
            <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>
          )}
        </div>
        <Button className="min-h-11" onClick={retry}>
          <RotateCcw className="size-4" aria-hidden />
          Try again
        </Button>
      </Card>
    </div>
  );
}
