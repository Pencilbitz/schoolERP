import Link from 'next/link';

import { cn } from '@/lib/utils';

/**
 * Raising a write-off, the record of every one, and the queue — as three tabs.
 *
 * Links rather than client state, on the same reasoning as `ConcessionTabs`:
 * each is a route, so a shared link opens the tab it names.
 *
 * ── The third tab, and the argument it replaced ───────────────────────────
 * There used to be no "new" tab, on the argument that a waiver targets one line
 * on one child's card and a standalone form would make the reader pick a
 * student, then a head, then an instalment, with no idea what any of them owe.
 *
 * The argument was right about the LINE and wrong about the WORK. Writing off a
 * term's transport for eleven families meant searching a name, opening a card,
 * raising one, navigating back and searching the next — one decision, expressed
 * eleven times through six screens each.
 *
 * What the argument was defending is kept in full: the new tab does not invent
 * a second way to describe a write-off. It finds the child and then opens the
 * SAME dialog, against a freshly read card, still making the reader choose the
 * head and the instalment with what stands on each beside it. Only the finding
 * moved — and the fee card's own button is untouched, because a clerk already
 * looking at a family should not have to go anywhere to write one off.
 */
const TABS = [
  { key: 'new', label: 'Write off a fee', href: '/fees/waivers/new' },
  { key: 'register', label: 'Waiver register', href: '/fees/waivers' },
  { key: 'approve', label: 'Approve waiver', href: '/fees/waivers/approve' },
] as const;

export function WaiverTabs({ active }: { active: 'new' | 'register' | 'approve' }) {
  return (
    <nav aria-label="Waivers" className="flex flex-wrap gap-1.5">
      {TABS.map((tab) => {
        const on = tab.key === active;
        return (
          <Link
            key={tab.key}
            href={tab.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'rounded-full px-4 py-2 text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              on
                ? 'bg-primary text-primary-foreground'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
