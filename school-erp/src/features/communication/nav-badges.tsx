'use client';

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePathname } from 'next/navigation';

import { subscribeWhenAuthenticated } from '@/features/chat/realtime';
import { cn } from '@/lib/utils';

/**
 * The red counts on the menu — chat, notices, messages — kept live.
 *
 * The web twin of the app's `home_badges.dart`. The figures come from one
 * call, `my_nav_badges()` (0654), and are re-read:
 *   - when the page changes (somebody just read a thread or opened a notice);
 *   - when a chat line arrives or is read (`messages`, RLS-scoped to my
 *     conversations);
 *   - when a notification lands or is read (`notifications`, mine);
 *   - when a notice goes up in this school (the `notices:<school>` broadcast
 *     `announceNotice` sends, `features/communication/notice-push.ts`).
 * Each re-read waits a moment, so a burst is one round trip.
 */

export interface NavCounts {
  chat: number;
  notices: number;
  inbox: number;
}

const NONE: NavCounts = { chat: 0, notices: 0, inbox: 0 };

/** Null outside a shell that keeps the counts — there, nothing is drawn. */
const NavBadgesContext = createContext<NavCounts | null>(null);

/** Which count a menu entry wears, by where it goes. */
function countFor(href: string, counts: NavCounts): number {
  const path = href.split('?')[0];
  switch (path) {
    case '/chat':
    case '/parent/chat':
    case '/my/chat':
      return counts.chat;
    case '/parent/notices':
    case '/my/notices':
      return counts.notices;
    // Staff: the Communication inbox holds both the notices and the
    // in-app messages (0592's `my_staff_inbox`).
    case '/communication':
      return counts.notices + counts.inbox;
    default:
      return 0;
  }
}

export function useNavBadge(href: string): number {
  return countFor(href, useContext(NavBadgesContext) ?? NONE);
}

/**
 * Unread in-app notifications as last counted live, for the bell — or null
 * when this shell keeps no live counts, so the bell keeps its own figure.
 */
export function useLiveInbox(): number | null {
  return useContext(NavBadgesContext)?.inbox ?? null;
}

export function badgeLabel(n: number): string | null {
  return n <= 0 ? null : n > 99 ? '99+' : String(n);
}

export function NavBadgesProvider({
  profileId,
  schoolId,
  children,
}: {
  profileId: string;
  schoolId: string | null | undefined;
  children: ReactNode;
}) {
  const [counts, setCounts] = useState<NavCounts>(NONE);
  const pathname = usePathname();
  const soon = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    try {
      const { createClient } = await import('@/lib/supabase/client');
      const { data, error } = await createClient().rpc('my_nav_badges');
      // A count that cannot be read keeps its last figure rather than
      // flashing to nought.
      if (error || !data) return;
      const row = Array.isArray(data) ? data[0] : data;
      if (row) setCounts({ chat: row.chat ?? 0, notices: row.notices ?? 0, inbox: row.inbox ?? 0 });
    } catch {
      /* best effort */
    }
  }, []);

  const later = useCallback(() => {
    if (soon.current) clearTimeout(soon.current);
    soon.current = setTimeout(() => void load(), 800);
  }, [load]);

  // On every page: whatever was just read on the last one stops counting.
  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load, pathname]);

  useEffect(() => {
    if (!profileId) return;
    const stops = [
      subscribeWhenAuthenticated((supabase) =>
        supabase
          .channel(`nav-badges:${profileId}`)
          .on('postgres_changes', { event: '*', schema: 'public', table: 'messages' }, later)
          .on(
            'postgres_changes',
            { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${profileId}` },
            later,
          )
          .subscribe(),
      ),
    ];
    if (schoolId) {
      // Not a table change: `communications` is not published (see
      // `announceNotice`). A broadcast topic is the channel's own name.
      stops.push(
        subscribeWhenAuthenticated((supabase) =>
          supabase.channel(`notices:${schoolId}`).on('broadcast', { event: 'posted' }, later).subscribe(),
        ),
      );
    }
    return () => stops.forEach((stop) => stop());
  }, [profileId, schoolId, later]);

  useEffect(() => () => {
    if (soon.current) clearTimeout(soon.current);
  }, []);

  return <NavBadgesContext.Provider value={counts}>{children}</NavBadgesContext.Provider>;
}

/**
 * The red pill on a menu icon. Put it inside a `relative` box; it sits on the
 * top-right corner and draws nothing when there is nothing unread.
 */
export function NavBadge({ href, className }: { href: string; className?: string }) {
  const label = badgeLabel(useNavBadge(href));
  if (!label) return null;
  return (
    <span
      aria-label={`${label} unread`}
      className={cn(
        'pointer-events-none absolute -right-1.5 -top-1.5 z-10 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-semibold leading-none text-white ring-2 ring-background tabular-nums',
        className,
      )}
    >
      {label}
    </span>
  );
}

/**
 * The quiet form of the same signal: an amber dot rather than a red count, for
 * the side menu, where a column of numbers competes with the labels beside it.
 * The count is still there for a screen reader. Inline by default — position it
 * with `className` (the collapsed rail pins it to the glyph's corner).
 */
export function NavDot({ href, className }: { href: string; className?: string }) {
  const label = badgeLabel(useNavBadge(href));
  if (!label) return null;
  return (
    <span className={cn('pointer-events-none flex shrink-0', className)}>
      <span aria-hidden className="size-2 rounded-full bg-warning ring-2 ring-sidebar" />
      <span className="sr-only">{label} unread</span>
    </span>
  );
}
