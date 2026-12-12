'use client';

import { cn } from '@/lib/utils';

/**
 * The heading above a run of menu items, in the one shape all of them use.
 *
 * The account menu is long — accounts, account actions, menu style, appearance,
 * sign out — and it is only navigable at a glance if the headings between those
 * runs look like headings. They did not: three files each wrote their own
 * `DropdownMenuLabel` with its own size and weight, so "Accounts on this device"
 * and "Menu style" read as two different kinds of thing, and the pair of links
 * in the middle had no heading at all.
 *
 * Small caps with wide tracking, because the label has to be subordinate to
 * every item under it while still being findable — the same treatment the
 * sidebar's section headings use, so a heading means the same thing in both
 * places.
 *
 * A plain `div`, not `DropdownMenuLabel`: Radix's label is fine, but this is
 * also used outside a menu (the appearance group renders it inside a plain
 * `div`), and a label element that only sometimes has a menu around it is worse
 * than no element at all.
 */
export function MenuSectionLabel({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        'px-2 pt-1.5 pb-1 text-[0.6875rem] font-semibold tracking-wider text-muted-foreground uppercase',
        className,
      )}
    >
      {children}
    </div>
  );
}
