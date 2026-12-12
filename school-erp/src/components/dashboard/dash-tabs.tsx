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
      className="flex w-fit max-w-full flex-wrap items-center gap-0.5 rounded-2xl border border-white/20 bg-black/15 p-0.5 backdrop-blur-sm"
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
              'flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:outline-none',
              active ? 'bg-white text-lilac-deep shadow-sm' : 'text-white/90 hover:text-white',
            )}
          >
            <Icon className="size-4" aria-hidden />
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
