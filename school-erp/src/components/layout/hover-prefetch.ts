'use client';

import { useRouter } from 'next/navigation';
import type { PointerEvent } from 'react';

/**
 * Prefetch the one link the cursor is approaching, not the forty on screen.
 *
 * ── The failure this exists to stop ────────────────────────────────────────
 * A mounted `<Link>` is prefetched by the router as soon as it enters the
 * viewport, and the rail mounts one per module. Measured on 2026-09-16 against
 * a production build with a real browser:
 *
 *   /students   1 document,  41 RSC prefetches
 *   /parent     1 document,  24 RSC prefetches
 *
 * Every one of those forty-one runs `proxy.ts` -> `updateSession()` ->
 * `my_session_gate()`, which is a database round trip. So opening ONE page cost
 * 137 database calls where the page itself needed 25, and the rail — which
 * nobody had clicked — accounted for the other 112. Against a ceiling of ~220
 * PostgREST calls a second for the whole platform, that is most of the capacity
 * spent on pages no one asked for. Some routes were fetched twice over, because
 * the same module sits in the rail AND in the header grid.
 *
 * ── Why not simply `prefetch={false}` ──────────────────────────────────────
 * Because prefetching is doing real work for the person: the click that follows
 * lands on a warm route. Turning it off wholesale trades a capacity problem for
 * a latency one on every navigation in the product.
 *
 * What is wrong is only the TRIGGER. "In the viewport" means all of them, on
 * every page, forever. "Under the cursor" means the one that is about to be
 * clicked — which is where the prefetch was always aimed, and it still arrives
 * well before the click does.
 *
 * This is `collect-row-nav.tsx`'s trick, which was written for exactly the same
 * reason one screen at a time (fifteen rows fetching fifteen fee cards), lifted
 * to the navigation surfaces that pay it on every page in the application.
 *
 * ── Mouse only, deliberately ───────────────────────────────────────────────
 * A touch device has no approach to detect: `pointerenter` fires WITH the tap,
 * so prefetching there races the navigation it was meant to precede and wins
 * nothing. Phones get the document straight away instead, which is also the
 * connection least able to afford forty speculative fetches.
 *
 * Spread onto the `<Link>`, after `href`:
 *
 *   <Link href={href} {...useHoverPrefetch(href)}>
 */
export type HoverPrefetchProps = {
  prefetch: false;
  onPointerEnter: (event: PointerEvent<HTMLElement>) => void;
};

/**
 * The factory form, for the lists.
 *
 * A launcher, a dock and a grid all build their links inside `.map()`, where a
 * hook cannot be called. This takes the router once, at the top of the
 * component, and hands back a plain function the callback may use per item.
 */
export function useHoverPrefetchProps(): (href: string) => HoverPrefetchProps {
  const router = useRouter();

  return (href) => ({
    prefetch: false,
    onPointerEnter(event) {
      if (event.pointerType === 'mouse') router.prefetch(href);
    },
  });
}

/** The single-link form. */
export function useHoverPrefetch(href: string): HoverPrefetchProps {
  return useHoverPrefetchProps()(href);
}
