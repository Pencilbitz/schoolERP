'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useSyncExternalStore, type MouseEvent } from 'react';

import { backLabel } from '@/lib/route-parent';
import {
  pathOf,
  previousPage,
  readTrail,
  recordVisit,
  serverTrail,
  subscribeToTrail,
  type PreviousPage,
} from '@/lib/nav-trail';

/**
 * The thing that watches where the user goes, mounted once per shell.
 *
 * It renders nothing and it is the only writer of the trail — see
 * `lib/nav-trail.ts` for what is recorded and why an id is stamped into
 * `history.state`.
 *
 * ── Why it is a component and not a hook in `BackLink` ─────────────────────
 * Because the arrow is not on every screen. `backTarget` returns null on each
 * shell's index, and a dashboard that recorded nothing would leave the first
 * page somebody visited missing from the trail — so the page they came FROM
 * when they leave the dashboard would be unknown, and the arrow on the next
 * screen would fall back to the hierarchy for no visible reason. Recording is a
 * property of being inside the shell; showing an arrow is a property of the
 * page.
 *
 * It reads `useSearchParams`, so its shell must keep it inside the same
 * `<Suspense>` the arrow already sits in — without one, the first statically
 * renderable page under that shell deopts to client rendering.
 */
export function NavTrailRecorder() {
  const pathname = usePathname();
  const params = useSearchParams();
  const query = params.toString();

  useEffect(() => {
    recordVisit(query ? `${pathname}?${query}` : pathname);
  }, [pathname, query]);

  return null;
}

/**
 * The page this one was opened from, or null when nothing was recorded — a
 * pasted link, a fresh tab, a browser that refuses session storage. Callers
 * treat null as "use the hierarchy", which is what the arrow did for everybody
 * before the trail existed.
 */
export function usePreviousPage(currentPath: string): PreviousPage | null {
  const trail = useSyncExternalStore(subscribeToTrail, readTrail, serverTrail);
  return previousPage(trail, currentPath);
}

/**
 * Turn a left click on a back link into a real `history.back()` when — and only
 * when — the browser's previous entry is the same page the trail names.
 *
 * Why bother, when the href alone would get there: popping restores the scroll
 * position, which on a list somebody was working down is the difference between
 * returning to their row and returning to the top. It also keeps the forward
 * button meaning what it says instead of stacking A → B → A.
 *
 * Modified clicks and middle clicks are left alone on purpose: those are asking
 * for a new tab, and a new tab has no history to pop.
 */
export function useBackNavigation(previous: PreviousPage | null) {
  const router = useRouter();

  return useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (!previous?.immediate || event.defaultPrevented) return;
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      event.preventDefault();
      router.back();
    },
    [previous, router],
  );
}

/**
 * What to call the page the arrow will return to.
 *
 * `fallback` is the words the screen used when it hardcoded its destination —
 * still the right words when there is no trail, because with no trail the arrow
 * still goes there.
 *
 * The trail's own label comes from the route table, so it reads the way the
 * menu reads: "Back to Students", "Back to Fee collection". A record has no
 * name a menu ever gave it, so returning to one says plain "Back" rather than
 * "Back to 8f21c…".
 */
export function usePreviousPageLabel(fallback: string): string {
  const pathname = usePathname();
  const previous = usePreviousPage(pathname);
  return previous ? backLabel(pathOf(previous.href)) : fallback;
}

/**
 * The same label as a node, for the server components that draw their own back
 * button and cannot call a hook.
 */
export function PreviousPageLabel({ fallback }: { fallback: string }) {
  return <>{usePreviousPageLabel(fallback)}</>;
}
