'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

import { ErrorState } from '@/components/shared/states';
import { reportClientError } from '@/features/observability/actions';

/** Keeps the shell (sidebar, header) intact when a page fails to render. */
export default function DashboardError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);

    // GlitchTip gets the stack, source-mapped. The report below gets the school.
    Sentry.captureException(error, { tags: { boundary: 'dashboard' } });

    // 0345 — see the note in src/app/error.tsx. Reported separately from the
    // root boundary so the console can tell "a page inside the shell failed"
    // from "the shell itself did".
    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'dashboard',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <ErrorState
      title="This page could not be loaded"
      description={
        error.digest
          ? `Try again — if it persists, quote reference ${error.digest} to your administrator.`
          : 'Try again, or head back to the dashboard.'
      }
      onRetry={retry}
    />
  );
}
