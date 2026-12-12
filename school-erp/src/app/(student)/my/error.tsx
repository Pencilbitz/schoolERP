'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

import { ErrorState } from '@/components/shared/states';
import { reportClientError } from '@/features/observability/actions';

/**
 * The student portal's error boundary — 0345.
 *
 * Inside `my/layout.tsx`, so the portal sidebar survives and a student whose
 * timetable failed can still open their attendance. Reported under its own
 * boundary name so the console can separate a student-portal fault from the
 * parent portal's — the two share loaders but not screens, and "which of the
 * two portals" is the first thing worth knowing.
 */
export default function StudentPortalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);

    // GlitchTip gets the stack, source-mapped. The report below gets the school.
    Sentry.captureException(error, { tags: { boundary: 'student' } });

    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'student',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <ErrorState
      title="This page could not be loaded"
      description={
        error.digest
          ? `Try again — if it keeps happening, quote reference ${error.digest} to your school office.`
          : 'Try again, or head back to your dashboard.'
      }
      onRetry={retry}
    />
  );
}
