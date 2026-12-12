'use client';

import { BookOpen, CalendarClock, CalendarDays, GraduationCap, LayoutDashboard, Megaphone, Menu, MessageCircle, UserRound } from '@/components/icons';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { NavBadge } from '@/features/communication/nav-badges';
import { cn } from '@/lib/utils';

/**
 * The portal's destinations.
 *
 * This list used to be fixed, on the grounds that "a parent/student login has no
 * `role_id` and so nothing to permission-gate here". Since 0133 it has one, and
 * the same portal grants decide `/parent` — so the same grants decide this rail.
 * A school that switched Chat off for families had it off at one door and open
 * at the other for as long as the two disagreed.
 *
 * `key` is a portal page key; `allowed` arrives from the layout as an array of
 * those strings. The icons stay here rather than crossing the boundary as props.
 */
const NAV = [
  { key: 'parent_children', href: '/my', label: 'Dashboard', icon: LayoutDashboard, exact: true },
  { key: 'parent_library', href: '/my/library', label: 'Library', icon: BookOpen, exact: false },
  { key: 'parent_leave', href: '/my/leave', label: 'Leave', icon: CalendarClock, exact: false },
  { key: 'parent_calendar', href: '/my/calendar', label: 'Calendar', icon: CalendarDays, exact: false },
  { key: 'parent_notices', href: '/my/notices', label: 'Notices', icon: Megaphone, exact: false },
  { key: 'parent_chat', href: '/my/chat', label: 'Chat', icon: MessageCircle, exact: false },
  { key: 'parent_profile', href: '/my/profile', label: 'My profile', icon: UserRound, exact: false },
] as const;

function isActive(pathname: string, href: string, exact: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

function Brand() {
  return (
    <div className="flex h-[4.25rem] shrink-0 items-center gap-2.5 border-b border-sidebar-border px-4">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
        <GraduationCap className="size-4" aria-hidden />
      </span>
      <span className="truncate text-sm font-semibold tracking-tight text-sidebar-foreground">
        Student portal
      </span>
    </div>
  );
}

function NavList({
  allowed,
  onNavigate,
}: {
  allowed: string[];
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const permitted = new Set(allowed);

  return (
    <nav aria-label="Portal" className="space-y-1 p-3">
      {NAV.filter((item) => permitted.has(item.key)).map(({ href, label, icon: Icon, exact }) => {
        const active = isActive(pathname, href, exact);
        return (
          <Link
            key={href}
            href={href}
            onClick={onNavigate}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'flex h-11 items-center gap-3 rounded-full px-4 text-sm transition-colors',
              'focus-visible:ring-2 focus-visible:ring-sidebar-ring focus-visible:ring-offset-2 focus-visible:ring-offset-sidebar focus-visible:outline-none',
              active
                ? 'bg-primary font-semibold text-primary-foreground shadow-xs'
                : 'font-medium text-foreground/80 hover:bg-accent/70 hover:text-foreground',
            )}
          >
            <Icon className="size-[1.125rem] shrink-0" aria-hidden />
            <span className="truncate">{label}</span>
            <NavBadge href={href} className="static ml-auto shrink-0 ring-0" />
          </Link>
        );
      })}
    </nav>
  );
}

/** The desktop rail — rendered inside the floating card in the layout. */
export function PortalSidebar({ allowed }: { allowed: string[] }) {
  return (
    <div className="flex h-full w-[15rem] flex-col bg-sidebar text-sidebar-foreground">
      <Brand />
      <NavList allowed={allowed} />
    </div>
  );
}

/** The same destinations, in a sheet, for anything narrower than `lg`. */
export function PortalMobileNav({ allowed }: { allowed: string[] }) {
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button variant="ghost" size="icon" className="shrink-0 lg:hidden" aria-label="Open navigation">
          <Menu className="size-5" aria-hidden />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-[15rem] p-0">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <div className="flex h-full flex-col bg-sidebar text-sidebar-foreground">
          <Brand />
          <NavList allowed={allowed} onNavigate={() => setOpen(false)} />
        </div>
      </SheetContent>
    </Sheet>
  );
}
