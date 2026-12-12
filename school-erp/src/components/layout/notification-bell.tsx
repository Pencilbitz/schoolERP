'use client';

import {
  Bell,
  CheckCheck,
  CircleAlert,
  CircleCheck,
  Info,
  Loader2,
  TriangleAlert,
  X,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { useLiveInbox } from '@/features/communication/nav-badges';
import {
  dismissNotification,
  listNotifications,
  markRead,
} from '@/features/notifications/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatRelative } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { NotificationKind, NotificationRow } from '@/types/database';

const KIND_ICON: Record<NotificationKind, { icon: typeof Info; className: string }> = {
  info: { icon: Info, className: 'text-info-strong' },
  success: { icon: CircleCheck, className: 'text-success-strong' },
  warning: { icon: TriangleAlert, className: 'text-warning-strong' },
  error: { icon: CircleAlert, className: 'text-destructive' },
};

/** How often the bell re-checks while the tab is open. */
const POLL_MS = 60_000;

export function NotificationBell({ initialUnread }: { initialUnread: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [unread, setUnread] = useState(initialUnread);
  const [pending, startTransition] = useTransition();
  // React owns this flag, so opening the popover does not write state
  // synchronously from an effect.
  const [loading, startLoad] = useTransition();

  const load = useCallback(() => {
    startLoad(async () => {
      /*
       * This runs once a minute whether anybody is at the desk or not, so a
       * call that never gets an answer — Wi-Fi gone, a laptop waking, the idle
       * sign-out — is routine here. It is what turned untouched dashboards into
       * "Something went wrong" on 2026-12-03: the bell sits in the header,
       * above every page's own error boundary. `@/hooks/use-transition` now
       * absorbs those; a missed check keeps the figure already showing.
       */
      const result = await listNotifications({ limit: 20 });
      if (result.ok) {
        setItems(result.data);
        setUnread(result.data.filter((item) => !item.read_at).length);
      }
    });
  }, []);

  /*
   * The server's figure wins whenever it MOVES.
   *
   * `useState(initialUnread)` seeds once and then ignores the prop for ever,
   * which was invisible while this bell was the only thing in the application
   * that could clear a notification. The portal's Messages page has its own
   * "Mark all read" control now and it calls `router.refresh()`, so the layout
   * re-renders with a new count that the badge would otherwise sit on top of
   * for the full poll interval — a red 3 over a list the family has just
   * cleared.
   *
   * Adjusted DURING RENDER rather than in an effect, which is React's own
   * answer for a prop a piece of state has to follow: an effect would paint
   * the stale figure first and then correct it, and `react-hooks/
   * set-state-in-effect` fails the build for exactly that. The guard is what
   * makes it terminate — `seen` only changes when the prop does.
   *
   * Safe against this component's own optimistic writes: `markAll` sets 0 and
   * then refreshes, and the server comes back with 0.
   */
  const [seen, setSeen] = useState(initialUnread);
  if (seen !== initialUnread) {
    setSeen(initialUnread);
    setUnread(initialUnread);
  }

  // And the live count the menu badges keep (`nav-badges.tsx`), the same way:
  // taken whenever it moves, so the bell climbs the moment a notification
  // lands and falls the moment one is read in another tab.
  const live = useLiveInbox();
  const [seenLive, setSeenLive] = useState(live);
  if (seenLive !== live) {
    setSeenLive(live);
    if (live !== null) setUnread(live);
  }

  // Poll only while the tab is visible — a backgrounded tab polling every
  // minute is wasted requests for a school that left the ERP open all day.
  useEffect(() => {
    if (typeof document === 'undefined') return;

    const tick = () => {
      if (document.visibilityState === 'visible') load();
    };

    const timer = window.setInterval(tick, POLL_MS);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [load]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  function markAll() {
    startTransition(async () => {
      const result = await markRead();
      if (!result.ok) return void toastResult(result);
      setItems((previous) =>
        previous.map((item) => ({ ...item, read_at: item.read_at ?? new Date().toISOString() })),
      );
      setUnread(0);
      router.refresh();
    });
  }

  function dismiss(id: string) {
    startTransition(async () => {
      const result = await dismissNotification(id);
      if (!result.ok) return void toastResult(result);
      setItems((previous) => previous.filter((item) => item.id !== id));
      setUnread((previous) => Math.max(0, previous - 1));
    });
  }

  function openItem(item: NotificationRow) {
    setOpen(false);
    if (!item.read_at) {
      startTransition(async () => {
        // Silent on failure: they are already on their way to the link, and
        // the item simply stays unread.
        const result = await markRead([item.id]);
        if (!result.ok) return;
        setUnread((previous) => Math.max(0, previous - 1));
      });
    }
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="relative"
          aria-label={unread > 0 ? `Notifications (${unread} unread)` : 'Notifications'}
        >
          <Bell className="size-4" aria-hidden />
          {unread > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex size-4 items-center justify-center rounded-full bg-destructive px-1 text-[10px] font-medium text-destructive-foreground tabular-nums">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </Button>
      </PopoverTrigger>

      <PopoverContent align="end" className="w-88 p-0">
        <div className="flex items-center justify-between px-4 py-3">
          <p className="text-sm font-medium">Notifications</p>
          {unread > 0 && (
            <Button variant="ghost" size="sm" onClick={markAll} disabled={pending}>
              <CheckCheck className="size-3.5" aria-hidden />
              Mark all read
            </Button>
          )}
        </div>
        <Separator />

        {loading && items.length === 0 ? (
          <div className="flex items-center justify-center py-10">
            <Loader2 className="size-5 animate-spin text-muted-foreground" aria-hidden />
          </div>
        ) : items.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <Bell className="mx-auto mb-2 size-8 text-muted-foreground/50" aria-hidden />
            <p className="text-sm text-muted-foreground">You&apos;re all caught up.</p>
          </div>
        ) : (
          <ScrollArea className="max-h-96">
            <ul className="divide-y">
              {items.map((item) => {
                const { icon: Icon, className } = KIND_ICON[item.kind] ?? KIND_ICON.info;

                const body = (
                  <div className="flex items-start gap-3">
                    <Icon className={cn('mt-0.5 size-4 shrink-0', className)} aria-hidden />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p
                        className={cn(
                          'truncate text-sm',
                          item.read_at ? 'text-muted-foreground' : 'font-medium',
                        )}
                      >
                        {item.title}
                      </p>
                      {item.body && (
                        <p className="line-clamp-2 text-sm text-muted-foreground">{item.body}</p>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {formatRelative(item.created_at)}
                      </p>
                    </div>
                  </div>
                );

                return (
                  <li key={item.id} className="group relative">
                    {item.link ? (
                      <Link
                        href={item.link}
                        onClick={() => openItem(item)}
                        className="block px-4 py-3 pr-10 transition-colors hover:bg-accent"
                      >
                        {body}
                      </Link>
                    ) : (
                      <div className="px-4 py-3 pr-10">{body}</div>
                    )}

                    <Button
                      variant="ghost"
                      size="icon"
                      className="absolute top-2 right-2 size-6 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                      onClick={() => dismiss(item.id)}
                      disabled={pending}
                      aria-label={`Dismiss: ${item.title}`}
                    >
                      <X className="size-3.5" aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
          </ScrollArea>
        )}
      </PopoverContent>
    </Popover>
  );
}
