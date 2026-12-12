'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';

/**
 * `useLayoutEffect` warns when React renders the component on the server, and
 * Next prerenders every `'use client'` component there for the initial HTML.
 * There is no layout to read in that pass, so fall back to the passive effect.
 */
const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

/**
 * Size an element so its bottom edge lands on the bottom of the window.
 *
 * ── Why this is not `calc(100dvh - <a number>)` ────────────────────────────
 * A full-height panel — the messenger is the only one we have — has to know how
 * much chrome sits above it, and the obvious way to say that is to subtract a
 * constant. That constant is only ever right for ONE shell. The chat workspace
 * carried `calc(100dvh - 8.75rem)`, measured against the staff desk, and the
 * same component renders inside the parent portal, whose shell also has a
 * sticky app strip under the header: 81.5px of chrome the constant knows
 * nothing about. The result was a messenger 82px taller than the space it had
 * at EVERY width — the composer and the send button sat below the fold on a
 * 1280x720 laptop, on an iPad and on a phone, and the whole page grew a
 * scrollbar to reach them.
 *
 * The chrome above the panel is also not a constant within one shell: the
 * "you are looking at another year" banner, the admin-preview strip and the
 * back link each appear only sometimes, and the app strip is a different height
 * on a phone than on a desktop.
 *
 * So measure it instead of naming it. The height is
 *
 *     window.innerHeight − (distance from the document top) − (bottom gutter)
 *
 * which is correct in any shell, under any combination of banners, at any
 * width, with no shell needing to tell the panel anything.
 *
 * ── The two things that are easy to get wrong ──────────────────────────────
 * 1. `getBoundingClientRect().top` is viewport-relative, so on a scrolled page
 *    it under-reports and the panel grows — which scrolls the page further. Add
 *    `window.scrollY` for the document-relative offset, which does not move.
 *    (Every ancestor above us is `sticky`, so it occupies flow and this stays
 *    honest. A `fixed` header would not, and would need a different sum.)
 * 2. The gutter below us is the shell's `main` padding. Read it off the page
 *    rather than assuming: `main` is `py-5` in the portal and `py-6` on the
 *    desk, and a panel sitting flush against the window while every sibling
 *    page breathes reads as a bug in itself.
 *
 * Returns a ref to attach and the pixel height to apply. `null` means "not
 * measured yet" — render the CSS fallback on that first paint, so the server's
 * HTML and the client's first frame agree.
 */
export function useFillViewport({ minHeight = 448 }: { minHeight?: number } = {}) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState<number | null>(null);

  // Layout, not passive: with `useEffect` the panel paints one frame at its CSS
  // fallback height and the thread visibly jumps.
  useIsomorphicLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;

    let frame = 0;

    function measure() {
      frame = 0;
      const el = ref.current;
      if (!el) return;

      const documentTop = el.getBoundingClientRect().top + window.scrollY;
      const main = el.closest('main');
      const gutter = main ? Number.parseFloat(getComputedStyle(main).paddingBottom) || 0 : 0;
      // Floor, not round: the offset above us is routinely fractional (201.5px
      // here), and rounding up hands the panel half a pixel it does not have —
      // which `scrollHeight` reports as a 1px overflow and a scrollbar.
      const next = Math.max(minHeight, Math.floor(window.innerHeight - documentTop - gutter));

      // Sub-pixel churn would otherwise re-enter through the observer below,
      // which watches a box our own height helps decide.
      setHeight((previous) => (previous !== null && Math.abs(previous - next) < 1 ? previous : next));
    }

    function schedule() {
      if (frame) return;
      frame = requestAnimationFrame(measure);
    }

    measure();

    window.addEventListener('resize', schedule);
    // The chrome above us changes height without the window changing size: the
    // app strip rewraps, a banner arrives, a Suspense boundary resolves. Watch
    // the shell rather than trusting one measurement taken at mount.
    const observed = element.closest('main') ?? document.body;
    const observer = new ResizeObserver(schedule);
    observer.observe(observed);

    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
    };
  }, [minHeight]);

  return { ref, height } as const;
}
