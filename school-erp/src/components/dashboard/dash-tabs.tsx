import Link from 'next/link';
import type { AppIcon } from '@/components/icon-set';

import { cn } from '@/lib/utils';

/**
 * The switch between the two dashboards a member of staff may hold.
 *
 * ── Why it is links and not state ──────────────────────────────────────────
 * They are two routes, so they are two links. A tab component that swapped the
 * body in place would give both boards one URL — unbookmarkable, unshareable,
 * and indistinguishable in the browser's history — for the sake of avoiding a
 * navigation the route's own loading bar already reports.
 *
 * ── The admin tab is absent, not disabled ──────────────────────────────────
 * A reader who is not an administrator sees one tab, and a single tab renders
 * as nothing at all: a tab strip with one tab in it is a label pretending to be
 * a control. Where the strip does not appear, the hero above it has already
 * said which dashboard this is.
 */

export interface DashTab {
  href: string;
  label: string;
  icon: AppIcon;
  current: boolean;
}

/**
 * `flex-wrap`, not a scroller. Six tabs plus the overview is more than fits on
 * a phone, and a horizontally scrolling strip hides the tabs past the edge with
 * nothing to say they are there — on the one control whose whole job is to
 * advertise that the other boards exist.
 */
export function DashTabs({ tabs }: { tabs: DashTab[] }) {
  if (tabs.length < 2) return null;

  return (
    <nav
      aria-label="Dashboards"
      className="flex max-w-full flex-wrap items-center gap-x-1"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        const active = tab.current;
        return (
          <Link
            key={tab.href}
            href={tab.href}
            prefetch={false}
            aria-current={active ? 'page' : undefined}
            className={cn(
              // Underlined tabs (2026-12-12): the active one carries a 2px
              // primary rule along the strip's bottom edge.
              'relative -mb-px flex items-center gap-1.5 border-b-2 px-2.5 py-3 text-[13px] font-medium transition-colors',
              'focus-visible:rounded-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              active
                ? 'border-primary text-foreground'
                : 'border-transparent text-muted-foreground hover:border-border hover:text-foreground',
            )}
          >
            <Icon className={cn('size-4', active && 'text-primary-strong')} aria-hidden />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
