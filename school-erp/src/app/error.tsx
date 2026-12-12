'use client';

import * as Sentry from '@sentry/nextjs';
import { AlertTriangle, RotateCcw } from '@/components/icon-set';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { reportClientError } from '@/features/observability/actions';

/**
 * Root error boundary. Rendering errors below the layout land here rather than
 * showing a blank page.
 *
 * "Try again" is `retry`, not `reset` — in every boundary in the app. `reset`
 * re-renders what the client already holds, so a page whose SERVER render had
 * failed (the database unreachable for a moment) came straight back failed and
 * the button looked broken. `retry` fetches the segment again (Next 16.3).
 */
export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);

    // GlitchTip gets the stack, source-mapped. The report below gets the school.
    Sentry.captureException(error, { tags: { boundary: 'root' } });

    // 0345. Until this existed the `console.error` above was the ONLY record of
    // a failure a user actually met, and on Vercel it goes to a runtime log
    // this project cannot read — so every support call started from a
    // description rather than from a stack. `void` because a reporter must
    // never be awaited on the way to painting the error screen, and it cannot
    // reject.
    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'root',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <div className="w-full max-w-md space-y-4 text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-destructive-subtle">
          <AlertTriangle className="size-6 text-destructive" aria-hidden />
        </span>
        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-tight">Something went wrong</h1>
          <p className="text-sm text-muted-foreground">
            The page could not be loaded. Try again, and if it keeps happening let your
            administrator know.
          </p>
          {error.digest && (
            <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p>
          )}
        </div>
        <Button onClick={retry}>
          <RotateCcw className="size-4" aria-hidden />
          Try again
        </Button>
      </div>
    </div>
  );
}
