'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';

import { reportClientError } from '@/features/observability/actions';

/**
 * The boundary above the root layout — the one gap 0345 left.
 *
 * `src/app/error.tsx` does not catch a failure in the ROOT LAYOUT; nothing in
 * `app/` did. A throw in `layout.tsx` — a bad font import, a provider reading a
 * missing environment variable, a server-side theme lookup — produced Next's
 * own unstyled fallback and reported nothing to anybody, because the reporter
 * lives in a boundary that was never mounted. That is the most total failure
 * the application has (nobody can use any page) and it was the only one with no
 * record at all.
 *
 * ── Why inline styles, and no components ──────────────────────────────────
 * `global-error.tsx` REPLACES the root layout, so it has to carry its own
 * `<html>` and `<body>`, and it does not get the layout's imported stylesheet.
 * Tailwind classes would be inert here and `ErrorState` would arrive unstyled.
 * More to the point: this screen renders exactly when the layout is what
 * broke, so it must not depend on anything the layout sets up — a styled
 * component that also throws turns a broken page into an infinite boundary
 * loop. Inline styles need nothing to be working.
 *
 * ── Why it reports to both ────────────────────────────────────────────────
 * No double-count: `error.tsx` and this file are mutually exclusive for a
 * given failure, which is the whole reason this file had to exist. The server
 * action still works from here — it posts back to the URL the browser is
 * already on, and the root layout failing does not stop the route from
 * accepting a POST.
 */
export default function GlobalError({
  error,
}: {
  error: Error & { digest?: string };
}) {
  useEffect(() => {
    Sentry.captureException(error, { tags: { boundary: 'global' } });

    void reportClientError({
      message: error.message,
      digest: error.digest ?? null,
      stack: error.stack ?? null,
      url: typeof window === 'undefined' ? null : window.location.href,
      boundary: 'global',
      userAgent: typeof navigator === 'undefined' ? null : navigator.userAgent,
    });
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '1rem',
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
          background: '#f8fafc',
          color: '#0f172a',
        }}
      >
        <div style={{ maxWidth: '28rem', textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.25rem', fontWeight: 600, margin: '0 0 0.5rem' }}>
            SchoolRadar could not start
          </h1>
          <p style={{ fontSize: '0.875rem', lineHeight: 1.6, color: '#475569', margin: 0 }}>
            This is a fault on our side, not something you did, and it has been
            reported automatically. Reload the page — if it keeps happening, let
            your administrator know.
          </p>
          {error.digest && (
            <p
              style={{
                fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                fontSize: '0.75rem',
                color: '#64748b',
                marginTop: '0.75rem',
              }}
            >
              Reference: {error.digest}
            </p>
          )}
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              marginTop: '1.25rem',
              padding: '0.5rem 1rem',
              fontSize: '0.875rem',
              fontWeight: 500,
              color: '#ffffff',
              background: '#0f172a',
              border: 'none',
              borderRadius: '0.5rem',
              cursor: 'pointer',
            }}
          >
            Reload
          </button>
        </div>
      </body>
    </html>
  );
}
