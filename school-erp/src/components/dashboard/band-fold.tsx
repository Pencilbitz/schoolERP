'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';

import { BandHead, BandRule } from '@/components/dashboard/band-head';
import { ChevronDown } from '@/components/icons';
import { setSectionFolded } from '@/features/dashboard/fold-actions';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * A band of a dashboard the reader can fold shut.
 *
 * ── What folding is for, when the panels can already be switched off ───────
 * Switching a panel off is a decision about the dashboard: it says "I never
 * want this", and the grid then re-tiles around the hole for good. Folding is a
 * decision about the next ten minutes. The fee clerk working the phone wants
 * the board out of the way while they read the dues row, and wants it back this
 * afternoon; asking them to switch eleven panels off and on again is not the
 * same offer.
 *
 * So the two controls do not overlap. A fold takes a whole named stretch and
 * costs one click to undo, and it never touches which panels are on the board
 * or how wide they are.
 *
 * ── Why the body stays mounted ─────────────────────────────────────────────
 * `hidden` rather than `null`. Everything inside a band was rendered on the
 * SERVER before this component ever ran — the queries are already paid for, and
 * unmounting would throw away a chart that cost an RPC to draw and make
 * unfolding feel like a page load. Hidden costs the browser a display:none and
 * nothing else.
 *
 * It also means the grids inside keep their state. The packer in `packing.ts`
 * measures its cards to fill the vertical gaps between them, and a hidden
 * container measures zero — it bails on a zero width rather than packing
 * everything into one column, so unfolding comes back to the arrangement the
 * reader left rather than to a re-measured one.
 */
const FOLD_MS = 280;

export function FoldableBand({
  foldKey,
  folded: initial,
  title,
  description,
  aside,
  children,
  className,
}: {
  foldKey: string;
  folded: boolean;
  title: ReactNode;
  description?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const [folded, setFolded] = useState(initial);
  // `shut` trails `folded`: the body is only taken out of the page (`hidden`)
  // once the slide has finished, and put back in before it slides open.
  const [shut, setShut] = useState(initial);
  const [moving, setMoving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [, startSaving] = useTransition();
  const bodyId = useId();

  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  /*
   * The control names the band it acts on — "Fold Jump back in", not "Fold
   * this section". There are three of these on the home dashboard and they sit
   * a screen apart, so a tooltip and a screen reader both need to say WHICH.
   *
   * A band whose title is not a plain string — a `<span>` with a count in it,
   * say — falls back to the generic wording rather than flattening a tree into
   * a label that would read badly either way.
   */
  const name = typeof title === 'string' ? title : 'this section';
  const label = `${folded ? 'Unfold' : 'Fold'} ${name}`;

  function toggle() {
    const next = !folded;
    if (timer.current) clearTimeout(timer.current);
    const reduce =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduce) {
      setFolded(next);
      setShut(next);
      setMoving(false);
    } else if (next) {
      // Fold: clip, slide to zero, then take it out of the page.
      setMoving(true);
      setFolded(true);
      timer.current = setTimeout(() => {
        setShut(true);
        setMoving(false);
      }, FOLD_MS);
    } else {
      // Unfold: put it back at zero height, then slide open on the next frame.
      setMoving(true);
      setShut(false);
      requestAnimationFrame(() => requestAnimationFrame(() => setFolded(false)));
      timer.current = setTimeout(() => setMoving(false), FOLD_MS + 50);
    }
    // Fire and forget. The cookie decides the FIRST paint of the next
    // navigation, so there is nothing on this page waiting for it, and a band
    // that would not fold until the server answered would feel broken on a
    // school's connection.
    startSaving(() => {
      void setSectionFolded(foldKey, next);
    });
  }

  return (
    <section className={cn('space-y-3', className)}>
      <BandHead
        title={title}
        // Folded, the band is just its name: the line explaining what is in
        // it describes something the reader has put away.
        description={folded ? undefined : description}
        // The right-hand slot holds the band's own controls — a period switch,
        // a count. Folded, there is nothing for them to act on, and a period
        // tab that silently filters a stretch you cannot see is worse than no
        // tab at all.
        aside={folded ? undefined : aside}
        lead={
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!folded}
            aria-controls={bodyId}
            aria-label={label}
            title={label}
            className={cn(
              'mt-px flex size-7 shrink-0 items-center justify-center rounded-lg',
              'text-muted-foreground transition-colors',
              'hover:bg-accent/60 hover:text-foreground',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            )}
          >
            <ChevronDown
              aria-hidden
              className={cn('size-4 transition-transform duration-200', folded && '-rotate-90')}
            />
          </button>
        }
      />
      <BandRule />

      {/*
        The slide is a grid row going between 1fr and 0fr. The `overflow-hidden`
        it needs is applied only while folded or moving, so once the band is
        open the cards' shadows are not clipped.
      */}
      <div
        id={bodyId}
        hidden={shut}
        className={cn(
          'grid transition-[grid-template-rows,opacity] ease-out motion-reduce:transition-none',
          folded ? 'grid-rows-[0fr] opacity-0' : 'grid-rows-[1fr] opacity-100',
          shut && 'hidden',
        )}
        style={{ transitionDuration: `${FOLD_MS}ms` }}
      >
        <div className={cn('min-h-0', (folded || moving) && 'overflow-hidden')}>{children}</div>
      </div>
    </section>
  );
}
