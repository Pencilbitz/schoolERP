'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';

import {
  TALLY_COOKIE,
  bumpTally,
  parseTally,
  serialiseTally,
} from '@/lib/quick-links';

/**
 * Counts where this person actually goes, so the dashboard can offer it back.
 *
 * Renders nothing, mounted once in the shell beside `NavTrailRecorder` — the
 * same reasoning applies: visiting is a property of being inside the shell, not
 * of any page being willing to report itself.
 *
 * ── Why it writes the cookie itself ────────────────────────────────────────
 * See the long note in `lib/quick-links.ts`. Briefly: the panel is server
 * rendered so the value must be a cookie, and bumping a counter through a
 * server action would be a POST on every navigation in the application. The
 * cookie carries this person's own paths and nothing else.
 *
 * ── What is deliberately not recorded ──────────────────────────────────────
 * The dashboard itself, and anything with a dynamic segment. A tally whose top
 * entry is always `/dashboard` is a shortcut list that offers you the page you
 * are standing on; and `/students/<uuid>` is one record, not a destination
 * somebody would want pinned. Only paths the menu can name survive the read
 * anyway, so this is about keeping the cookie small rather than about safety.
 */
export function LinkTally() {
  const pathname = usePathname();

  useEffect(() => {
    if (!pathname || pathname === '/dashboard' || pathname.startsWith('/dashboard/')) return;

    // A uuid or a long numeric id means this is one record, not a destination.
    if (/\/[0-9a-f]{8}-[0-9a-f]{4}-/i.test(pathname) || /\/\d{3,}(\/|$)/.test(pathname)) return;

    try {
      const current = document.cookie
        .split('; ')
        .find((row) => row.startsWith(`${TALLY_COOKIE}=`))
        ?.slice(TALLY_COOKIE.length + 1);

      const next = serialiseTally(bumpTally(parseTally(decodeURIComponent(current ?? '')), pathname));

      // A year, and `lax` so it survives a normal navigation back into the app.
      // Not `httpOnly` — it cannot be, this is the writer. See lib/quick-links.
      document.cookie = `${TALLY_COOKIE}=${encodeURIComponent(next)}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
    } catch {
      // A browser refusing cookies loses its shortcut list and nothing else.
      // There is no fallback worth the code: the panel simply stays empty.
    }
  }, [pathname]);

  return null;
}
