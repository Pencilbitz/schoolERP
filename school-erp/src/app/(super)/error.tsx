'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

import { AlertTriangle, RotateCcw } from '@/components/icons';
import { ConsoleEmpty } from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import { reportClientError } from '@/features/observability/actions';

/**
 * The platform console's own boundary — and the one surface that had none.
 *
 * ── What was wrong ────────────────────────────────────────────────────────
 * 0345 gave five groups a boundary: the root, `(dashboard)`, `(portal)`,
 * `(parent)` and `(student)`. `(super)` was not one of them, so every failure
 * in the console an operator uses to RUN the platform fell through to
 * `src/app/error.tsx`, two groups up. Two things went wrong there, and both of
 * them are about tracking rather than about the screen:
 *
 *   1. It reported under `boundary: 'root'`. That name already means "a page
 *      with no group of its own" — the marketing pages, the sign-in screens,
 *      the chooser. So a broken tenant screen and a broken login page arrived
 *      in the console as the same kind of event, and the one question this
 *      log exists to answer first — WHERE did it break — could not be read off
 *      the row. The console was the only surface that could not see its own
 *      failures as its own.
 *
 *   2. `ConsoleShell` is above `src/app/error.tsx` in the tree, so a failure
 *      took the whole console with it: no sidebar, no ⌘K palette, no back
 *      link. An operator looking at a broken tenant page lost the navigation
 *      that would have taken them to /master/monitoring to read about it.
 *
 * Placed at `(super)/error.tsx`, beside `layout.tsx` rather than below it, so
 * the shell renders and only the page is replaced — the same reasoning as the
 * three portal boundaries, where the rail and the child switcher survive a
 * failed page.
 *
 * ── Why `'console'` and not `'platform'` ──────────────────────────────────
 * `'platform'` is taken. The Flutter app reports its `PlatformDispatcher`
 * errors under that name (0604), and the two would have merged in
 * `context.boundary` — distinguishable only by `source`, which is exactly the
 * kind of distinction a console is read too quickly to make. `'console'` is
 * also the word this codebase already uses for this tree.
 */
export default function ConsoleError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);

    Sentry.captureException(error, { tags: { boundary: 'console' } });

    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'console',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <ConsoleEmpty
      icon={AlertTriangle}
      title="This console page could not be loaded"
      description={
        error.digest
          ? `It has been recorded and is on /master/monitoring. Reference ${error.digest}.`
          : 'It has been recorded and is on /master/monitoring under the console surface.'
      }
      action={
        <Button variant="outline" size="sm" onClick={retry}>
          <RotateCcw className="size-4" aria-hidden />
          Try again
        </Button>
      }
    />
  );
}
