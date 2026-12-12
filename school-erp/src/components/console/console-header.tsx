'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTheme } from 'next-themes';
import { useMemo } from 'react';

import {
  ChevronRight,
  Keyboard,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Sun,
  UserRound,
} from '@/components/icons';
import { useConsoleCommand } from '@/components/console/console-command';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { signOut } from '@/features/auth/actions';
import { CONSOLE_HUES } from '@/features/platform/console-hues';
import {
  ALL_CONSOLE_NAV_ITEMS,
  isActiveConsoleRoute,
} from '@/features/platform/navigation';
import { OPERATOR_ROLE_LABELS, type OperatorRole } from '@/features/platform/permissions';
import { initials } from '@/lib/format';
import { chip } from '@/lib/hue';
import { cn } from '@/lib/utils';

interface ConsoleHeaderProps {
  operatorName: string;
  operatorEmail: string | null;
  role: OperatorRole;
  collapsed: boolean;
  canCreateTenant: boolean;
  onToggleCollapse: () => void;
  onOpenMobileNav: () => void;
}

export function ConsoleHeader({
  operatorName,
  operatorEmail,
  role,
  collapsed,
  canCreateTenant,
  onToggleCollapse,
  onOpenMobileNav,
}: ConsoleHeaderProps) {
  const { open, openShortcuts } = useConsoleCommand();
  const { resolvedTheme, setTheme } = useTheme();
  const pathname = usePathname();
  const crumbs = useConsoleBreadcrumbs();

  /* The chip in front of the trail carries the current module's hue — the same
     one its sidebar entry and its page header wear. Three surfaces, one colour,
     so "where am I" is answered without reading anything. */
  const current = ALL_CONSOLE_NAV_ITEMS.find((item) => isActiveConsoleRoute(pathname, item));

  return (
    <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-header-border bg-header/85 px-3 backdrop-blur-md sm:px-4">
      <Button
        variant="ghost"
        size="icon"
        className="size-9 lg:hidden"
        onClick={onOpenMobileNav}
        aria-label="Open navigation"
      >
        <Menu className="size-4" />
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className="hidden size-9 lg:inline-flex"
        onClick={onToggleCollapse}
        aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
      >
        {collapsed ? <PanelLeftOpen className="size-4" /> : <PanelLeftClose className="size-4" />}
      </Button>

      {current && (
        <span
          className="nav-chip hidden size-7 shrink-0 items-center justify-center rounded-md sm:flex"
          style={chip(CONSOLE_HUES[current.module])}
          aria-hidden
        >
          <current.icon className="size-4" />
        </span>
      )}

      <Breadcrumbs crumbs={crumbs} />

      <div className="flex-1" />

      {/* The one action worth a permanent button. Everything else the console
          can create lives on the screen that owns it, or in the palette.

          It starts an APPLICATION, not a tenant. Since 0588 a school code is
          created from an approved application carrying an approved purchase
          order, so there is no longer a screen that makes a tenant in one
          step — and a header button that lands on a form the server refuses is
          worse than no button. */}
      {canCreateTenant && (
        <Button asChild size="sm" className="hidden h-9 sm:inline-flex">
          <Link href="/master/onboarding/new">
            <Plus className="size-4" aria-hidden />
            New school
          </Link>
        </Button>
      )}

      {/* A button, not an input: the palette is the search. One search surface,
          one keyboard path, no second thing to keep in sync. */}
      <button
        type="button"
        onClick={open}
        className="hidden h-9 w-64 items-center gap-2 rounded-md border border-input bg-background px-2.5 text-sm text-muted-foreground transition-colors hover:border-primary/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none md:inline-flex"
      >
        <Search className="size-4 shrink-0" aria-hidden />
        <span className="flex-1 text-left">Search…</span>
        <kbd className="inline-flex h-5 items-center rounded-sm border border-border bg-surface px-1.5 font-mono text-[0.625rem]">
          ⌘K
        </kbd>
      </button>

      <Button
        variant="ghost"
        size="icon"
        className="size-9 md:hidden"
        onClick={open}
        aria-label="Search"
      >
        <Search className="size-4" />
      </Button>

      <Button
        variant="ghost"
        size="icon"
        className="size-9"
        onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}
        aria-label="Toggle theme"
      >
        <Sun className="size-4 scale-100 rotate-0 transition-transform dark:scale-0 dark:-rotate-90" />
        <Moon className="absolute size-4 scale-0 rotate-90 transition-transform dark:scale-100 dark:rotate-0" />
      </Button>

      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="h-9 gap-2 pr-2 pl-1.5 text-foreground">
            <span className="flex size-7 items-center justify-center rounded-md bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground">
              {initials(operatorName)}
            </span>
            <span className="hidden max-w-32 truncate text-sm font-medium sm:inline">
              {operatorName}
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="space-y-0.5">
            <p className="truncate text-sm font-medium">{operatorName}</p>
            <p className="truncate text-xs font-normal text-muted-foreground">{operatorEmail}</p>
            <p className="text-xs font-normal text-primary-strong">{OPERATOR_ROLE_LABELS[role]}</p>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/master/operators/me">
              <UserRound className="size-4" aria-hidden />
              My profile &amp; security
            </Link>
          </DropdownMenuItem>
          {/* The shortcut list was reachable only by already knowing the
              shortcut for it, which is the one place that cannot work. */}
          <DropdownMenuItem onSelect={() => openShortcuts()}>
            <Keyboard className="size-4" aria-hidden />
            Keyboard shortcuts
            <span className="ml-auto text-xs text-muted-foreground">?</span>
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onSelect={() => void signOut()}>
            <LogOut className="size-4" aria-hidden />
            Sign out
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
  );
}

/* -------------------------------------------------------------------------- */
/* Breadcrumbs                                                                 */
/* -------------------------------------------------------------------------- */

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * Derives the trail from the path, using the nav definition for labels so a
 * screen's name is written in exactly one place.
 *
 * Dynamic segments (a tenant id) render as "…" until the page overrides the
 * trail — better a visible placeholder than a raw UUID in the chrome.
 */
function useConsoleBreadcrumbs(): Crumb[] {
  const pathname = usePathname();

  return useMemo(() => {
    if (pathname === '/master') return [{ label: 'Overview' }];

    const segments = pathname.split('/').filter(Boolean).slice(1); // drop 'master'
    const crumbs: Crumb[] = [{ label: 'Master', href: '/master' }];

    let href = '/master';
    for (const [index, segment] of segments.entries()) {
      href += `/${segment}`;
      const navItem = ALL_CONSOLE_NAV_ITEMS.find((item) => item.href === href);
      const isLast = index === segments.length - 1;
      const isId = /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(segment);

      crumbs.push({
        label: navItem?.label ?? (isId ? '…' : titleise(segment)),
        href: isLast ? undefined : href,
      });
    }
    return crumbs;
  }, [pathname]);
}

/** Segments whose title-cased form misspells them, which means acronyms. */
const SEGMENT_LABELS: Record<string, string> = {
  'sms-templates': 'SMS templates',
};

function titleise(segment: string): string {
  return (
    SEGMENT_LABELS[segment] ??
    segment.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  );
}

function Breadcrumbs({ crumbs }: { crumbs: Crumb[] }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1 text-sm">
        {crumbs.map((crumb, index) => (
          <li key={`${crumb.label}-${index}`} className="flex min-w-0 items-center gap-1">
            {index > 0 && (
              <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" aria-hidden />
            )}
            {crumb.href ? (
              <Link
                href={crumb.href}
                className={cn(
                  'truncate rounded text-muted-foreground transition-colors hover:text-foreground',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  index === 0 && 'hidden sm:inline',
                )}
              >
                {crumb.label}
              </Link>
            ) : (
              <span className="truncate font-medium text-foreground">{crumb.label}</span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}
