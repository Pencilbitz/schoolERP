'use client';

import { useRouter } from 'next/navigation';
import type { MouseEvent, PointerEvent, ReactNode } from 'react';

import { cn } from '@/lib/utils';

/**
 * A roll row that opens the counter when you click it.
 *
 * ── Why the row is clickable now ────────────────────────────────────────────
 * It deliberately was not, once: the name and the phone number on a counter row
 * are things a clerk copies, and a plain `<a>` wrapping the row swallows the
 * selection. What that bought was a list where the only way into a student was
 * a menu behind a small trigger at the right edge — fifteen rows of "the thing
 * you want is over there". The click is the obvious gesture and it should do
 * the obvious thing.
 *
 * ── How copying survives ────────────────────────────────────────────────────
 * This is a click handler, not a wrapper anchor, so it can decline. It declines
 * when there is a selection (you were dragging across the number, not clicking
 * the row), when the click landed on something that handles its own clicks —
 * the row menu, a link, a button — and on a modified click, which the anchor on
 * the student's name handles as a real "open in new tab".
 *
 * ── Why the name is still a real link ───────────────────────────────────────
 * A div that navigates is invisible to a keyboard and to middle-click. The name
 * in the first cell is an `<a href>` to the same place, so tabbing, Enter,
 * ⌘-click and "copy link address" all work without this row pretending to be
 * something it is not.
 */

/** Clicks that belong to something else on the row. */
const OWN_HANDLERS =
  'a, button, input, select, textarea, label, [role="menuitem"], [role="checkbox"], [data-row-nav-skip]';

function useRowNav(href: string) {
  const router = useRouter();

  function onClick(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented) return;
    // A modified click means "somewhere else" — leave it to the anchor.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    if ((event.target as HTMLElement).closest(OWN_HANDLERS)) return;
    // Dragging across a phone number ends in a click on the row. It is not one.
    if (window.getSelection()?.toString()) return;
    router.push(href);
  }

  // The counter screen loads a whole fee card. Starting that on the approach
  // of the cursor is most of the wait, spent before the click.
  function onPointerEnter(event: PointerEvent<HTMLElement>) {
    if (event.pointerType === 'mouse') router.prefetch(href);
  }

  return { onClick, onPointerEnter };
}

export function CollectRowNav({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  const nav = useRowNav(href);

  return (
    <tr {...nav} className={cn('cursor-pointer', className)}>
      {children}
    </tr>
  );
}

export function CollectCardNav({
  href,
  className,
  children,
}: {
  href: string;
  className?: string;
  children: ReactNode;
}) {
  const nav = useRowNav(href);

  return (
    <li {...nav} className={cn('cursor-pointer', className)}>
      {children}
    </li>
  );
}
