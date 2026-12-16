'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useMemo } from 'react';

import { ChevronDown, ShieldCheck, UserRound } from '@/components/icons';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import {
  isActiveConsoleRoute,
  type ConsoleNavGroup,
  type ConsoleNavItem,
} from '@/features/platform/navigation';
import { OPERATOR_ROLE_LABELS, type OperatorRole } from '@/features/platform/permissions';
import { useLocalPreference } from '@/hooks/use-local-preference';
import { BRAND_COMPANY } from '@/lib/brand';
import { chip } from '@/lib/hue';
import { cn } from '@/lib/utils';

const COLLAPSED_GROUPS_KEY = 'eo.console.collapsedGroups';

interface ConsoleSidebarProps {
  /** Pre-filtered on the server, so a denied destination never reaches the client. */
  groups: ConsoleNavGroup[];
  role: OperatorRole;
  collapsed: boolean;
  onNavigate?: () => void;
}

export function ConsoleSidebar({ groups, role, collapsed, onNavigate }: ConsoleSidebarProps) {
  const pathname = usePathname();
  const [storedGroups, setStoredGroups] = useLocalPreference(COLLAPSED_GROUPS_KEY);

  // Defaults come from the nav definition; the operator's own choices win once
  // they have made any.
  const collapsedGroups = useMemo<string[]>(() => {
    if (!storedGroups) return groups.filter((g) => g.defaultCollapsed).map((g) => g.label);
    try {
      return JSON.parse(storedGroups) as string[];
    } catch {
      return [];
    }
  }, [groups, storedGroups]);

  const toggleGroup = useCallback(
    (label: string) => {
      const next = collapsedGroups.includes(label)
        ? collapsedGroups.filter((l) => l !== label)
        : [...collapsedGroups, label];
      setStoredGroups(JSON.stringify(next));
    },
    [collapsedGroups, setStoredGroups],
  );

  /** A collapsed group that contains the current route opens itself. */
  const activeGroupLabel = useMemo(
    () => groups.find((g) => g.items.some((i) => isActiveConsoleRoute(pathname, i)))?.label,
    [groups, pathname],
  );

  return (
    <TooltipProvider delayDuration={200}>
      <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
        <div
          className={cn(
            'flex h-14 items-center gap-2.5 border-b border-sidebar-border',
            collapsed ? 'justify-center px-2' : 'px-4',
          )}
        >
          {/* The console's mark is the rail colour rather than the tenant
              primary — an operator must be able to tell at a glance that this
              is the platform console and not somebody's school. */}
          <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-rail text-rail-active">
            <ShieldCheck className="size-4" aria-hidden />
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <p className="truncate text-sm leading-tight font-semibold tracking-tight">{BRAND_COMPANY}</p>
              <p className="truncate text-[0.6875rem] leading-tight text-muted-foreground">
                Platform console
              </p>
            </div>
          )}
        </div>

        <ScrollArea className="min-h-0 flex-1">
          <nav
            className={cn('space-y-3 py-3', collapsed ? 'px-2' : 'px-3')}
            aria-label="Console navigation"
          >
            {groups.map((group) => {
              const isCollapsedGroup =
                collapsedGroups.includes(group.label) && group.label !== activeGroupLabel;

              return (
                <div key={group.label} className="space-y-1">
                  {!collapsed && (
                    <button
                      type="button"
                      onClick={() => toggleGroup(group.label)}
                      aria-expanded={!isCollapsedGroup}
                      className="eyebrow flex w-full items-center gap-1 rounded-sm px-2 py-1 transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
                    >
                      <span className="flex-1 text-left">{group.label}</span>
                      {/* A shut group says how much it is hiding, so an
                          operator does not have to open it to find out. */}
                      {isCollapsedGroup && (
                        <span className="rounded-sm bg-muted px-1 text-[0.625rem] tabular-nums">
                          {group.items.length}
                        </span>
                      )}
                      <ChevronDown
                        className={cn(
                          'size-3 transition-transform duration-150',
                          isCollapsedGroup && '-rotate-90',
                        )}
                        aria-hidden
                      />
                    </button>
                  )}

                  {/* A collapsed rail drops the group headings but keeps the
                      grouping, so the hairline is the only thing left saying
                      where one set of screens ends and the next begins. */}
                  {collapsed && <div className="mx-2 my-2 border-t border-sidebar-border" aria-hidden />}

                  {!isCollapsedGroup && (
                    <ul className="space-y-0.5">
                      {group.items.map((item) => (
                        <li key={item.href}>
                          <NavLink
                            item={item}
                            active={isActiveConsoleRoute(pathname, item)}
                            collapsed={collapsed}
                            onNavigate={onNavigate}
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </nav>
        </ScrollArea>

        <div className={cn('border-t border-sidebar-border p-2', collapsed && 'text-center')}>
          {collapsed ? (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/master/operators/me"
                  className="inline-flex size-8 items-center justify-center rounded-md bg-primary-subtle text-[0.6875rem] font-semibold text-primary-subtle-foreground transition-colors hover:bg-primary hover:text-primary-foreground focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
                >
                  {OPERATOR_ROLE_LABELS[role].slice(0, 1)}
                </Link>
              </TooltipTrigger>
              <TooltipContent side="right">
                {OPERATOR_ROLE_LABELS[role]} · profile &amp; security
              </TooltipContent>
            </Tooltip>
          ) : (
            <Link
              href="/master/operators/me"
              onClick={onNavigate}
              className="flex items-center gap-2.5 rounded-md px-2 py-2 transition-colors hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none"
            >
              <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-primary-subtle text-primary-subtle-foreground">
                <UserRound className="size-4" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs leading-tight text-muted-foreground">
                  Signed in as
                </span>
                <span className="block truncate text-sm leading-tight font-medium">
                  {OPERATOR_ROLE_LABELS[role]}
                </span>
              </span>
            </Link>
          )}
        </div>
      </div>
    </TooltipProvider>
  );
}

/**
 * One destination.
 *
 * The glyph sits in a `.nav-chip` tinted with the module's own hue — the same
 * hue its page header wears — so the rail and the screen it opens are visibly
 * the same thing. That is the whole reason the chips are here: nineteen
 * identical grey icons is a list you read, and nineteen coloured ones is a list
 * you aim at.
 */
function NavLink({
  item,
  active,
  collapsed,
  onNavigate,
}: {
  item: ConsoleNavItem;
  active: boolean;
  collapsed: boolean;
  onNavigate?: () => void;
}) {
  const Icon = item.icon;
  const hue = CONSOLE_HUES[item.module];

  const link = (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative flex items-center gap-2.5 rounded-md text-sm font-medium transition-colors',
        'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:outline-none',
        // Kept to a 32px row. The chips cost height the plain glyphs did not,
        // and at `size-7`/`py-1.5` the nineteen destinations no longer fitted a
        // 900px window — Insight and Governance fell under the scroll line,
        // which is exactly the two groups an owner opens least and would
        // therefore never think to look for.
        collapsed ? 'justify-center px-1 py-1' : 'px-2 py-1',
        active
          ? 'bg-sidebar-accent text-sidebar-accent-foreground'
          : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground',
      )}
    >
      {active && !collapsed && (
        <span
          className="absolute top-1/2 left-0 h-5 w-[3px] -translate-y-1/2 rounded-r-full bg-primary"
          aria-hidden
        />
      )}
      <span
        className={cn(
          'nav-chip flex size-6 shrink-0 items-center justify-center rounded-md',
          // A planned screen is dimmed rather than recoloured: it keeps its
          // place in the wheel, so the rail does not reshuffle when it ships.
          item.planned && 'opacity-60 saturate-50',
        )}
        style={chip(hue)}
        aria-hidden
      >
        <Icon className="size-3.5" />
      </span>
      {!collapsed && (
        <>
          <span className="flex-1 truncate">{item.label}</span>
          {item.planned && (
            <span
              className={cn(
                'shrink-0 rounded-sm px-1.5 py-0.5 text-[0.625rem] font-medium ring-1 ring-inset',
                active
                  ? 'bg-primary-subtle text-primary-strong ring-primary/25'
                  : 'bg-muted text-muted-foreground ring-border',
              )}
            >
              Soon
            </span>
          )}
        </>
      )}
    </Link>
  );

  if (!collapsed) return link;

  return (
    <Tooltip>
      <TooltipTrigger asChild>{link}</TooltipTrigger>
      <TooltipContent side="right" className="flex items-center gap-2">
        {item.label}
        {item.planned && <span className="text-muted-foreground">· Soon</span>}
      </TooltipContent>
    </Tooltip>
  );
}
