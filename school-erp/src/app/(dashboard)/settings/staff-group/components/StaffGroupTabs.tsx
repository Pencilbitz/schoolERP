'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { UsersRound, UserCog } from '@/components/icons';
import { cn } from '@/lib/utils';

const TABS = [
  {
    href: '/settings/staff-group',
    label: 'Groups',
    icon: UsersRound,
    exact: true,
  },
  {
    href: '/settings/staff-group/assign-employee',
    label: 'Assign employees',
    icon: UserCog,
    exact: false,
  },
] as const;

/**
 * The two halves of one setting, as a segmented control rather than an
 * underlined tab rail.
 *
 * It used to draw its own back arrow and its own `<h1>` — a second title block
 * sitting directly under the page's, saying the same words in a smaller font.
 * The page owns its header now, so this is only the switch: a filled pill for
 * where you are, because at two items an underline is easy to miss and there is
 * no third state to be ambiguous about.
 */
export function StaffGroupTabs({ groupCount }: { groupCount?: number }) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Staff group sections"
      className="flex w-fit max-w-full flex-wrap items-center gap-1 rounded-lg border border-border bg-surface/60 p-1"
    >
      {TABS.map((tab) => {
        const on = tab.exact
          ? pathname === tab.href || pathname === `${tab.href}/`
          : pathname.startsWith(tab.href);
        const Icon = tab.icon;

        return (
          <Link
            key={tab.href}
            href={tab.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
              'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              on
                ? 'bg-primary text-primary-foreground shadow-xs'
                : 'text-muted-foreground hover:bg-accent hover:text-foreground',
            )}
          >
            <Icon className="size-4 shrink-0" aria-hidden />
            {tab.label}
            {tab.exact && groupCount !== undefined && (
              <span
                className={cn(
                  'tabular-nums',
                  on ? 'text-primary-foreground/75' : 'text-muted-foreground/70',
                )}
              >
                {groupCount}
              </span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
