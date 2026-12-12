/**
 * The grouping key's route half — shared, because three runtimes need it.
 *
 * This lived in `lib/error-report.ts` until the Sentry/GlitchTip reporter was
 * added. That module is `server-only`, and the browser reporter needs exactly
 * the same masking: an event whose URL still carries a row id groups once per
 * row, which is the failure mode this function exists to prevent. So it moved
 * here, to a module with no runtime of its own, and `lib/error-report.ts`
 * re-exports it so its callers did not have to change.
 */

/**
 * `/exams/9f2c…/build` -> `/exams/<id>/build`.
 *
 * Two schools hitting one broken page must group together, and they will not if
 * the row id they each opened is still in the key. Numbers are masked only when
 * they are the whole segment — `/fees/2026-27` is a real distinct route, but a
 * bare `/students/4821` is not.
 */
export function routeOf(url: string | null | undefined): string {
  if (!url) return 'unknown';

  let path = url;
  try {
    // Accepts both a full URL and a bare pathname.
    path = new URL(url, 'http://x').pathname;
  } catch {
    path = url.split('?')[0] ?? url;
  }

  return (
    path
      .split('/')
      .map((segment) => {
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(segment)) {
          return '<id>';
        }
        if (/^\d+$/.test(segment)) return '<id>';
        return segment;
      })
      .join('/') || '/'
  );
}
