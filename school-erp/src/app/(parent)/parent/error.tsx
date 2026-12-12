'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

import { Button } from '@/components/ui/button';
import { AlertTriangle, RotateCcw } from '@/components/icons';
import { reportClientError } from '@/features/observability/actions';
import { PortalPanel } from '@/features/parents/portal-panel';

/**
 * The family portal's error boundary — 0345.
 *
 * Sits inside `parent/layout.tsx`, so the rail, the child switcher and the year
 * switcher all survive: a parent whose fee page failed can still reach the
 * notices, which is the difference between one broken page and a broken portal.
 *
 * The copy is the reason this is not the dashboard's boundary with a different
 * import. A parent has no colleague to ask and no administrator of their own —
 * "let your administrator know" is advice a member of staff can act on and a
 * family cannot. They are told the school can see this, because now it can.
 */
export default function ParentPortalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);

    // GlitchTip gets the stack, source-mapped. The report below gets the school.
    Sentry.captureException(error, { tags: { boundary: 'parent' } });

    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'parent',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <PortalPanel
      tone="rose"
      icon={AlertTriangle}
      title="This page could not be loaded"
      hint="Nothing you were doing has been lost."
    >
      <div className="space-y-4 text-sm text-muted-foreground">
        <p>
          Wait a little and try again. We have told the school about the problem.
        </p>
        {error.digest && (
          <p className="font-mono text-xs">
            Reference {error.digest} — quote this if you do call the school.
          </p>
        )}
        <Button variant="outline" size="sm" onClick={retry}>
          <RotateCcw className="size-4" aria-hidden />
          Try again
        </Button>
      </div>
    </PortalPanel>
  );
}
