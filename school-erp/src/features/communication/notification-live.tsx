'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { Bell } from '@/components/icon-set';
import { toast } from 'sonner';

import { subscribeWhenAuthenticated } from '@/features/chat/realtime';

/**
 * A notification that arrives while the tab is open should APPEAR.
 *
 * ── What this is for, and what push is for ────────────────────────────────
 * They are different moments and both are needed. A push wakes a device whose
 * browser is closed, and it costs the reader a one-time permission grant that
 * many will never give. This is the other half: the reader is already here,
 * looking at the page, and until now a message landing a second after the
 * layout rendered stayed invisible until they happened to navigate. The badge
 * was counted once, on the server, and never moved again.
 *
 * So the toast is not a lesser substitute for push — it is the only thing that
 * reaches somebody who is *using the app right now*, which is exactly when a
 * system notification would have been suppressed by the operating system
 * anyway for being redundant with a focused window.
 *
 * ── Why the row is trusted ────────────────────────────────────────────────
 * Realtime applies RLS before it sends, and `notifications` has been
 * `user_id = auth.uid() AND school_id = current_school_id()` since 0508. A row
 * that arrives here is this reader's own, raised in the school this session is
 * standing in — the filter below is belt-and-braces on top of that, not the
 * thing keeping it honest.
 *
 * ── Why `subscribeWhenAuthenticated` ──────────────────────────────────────
 * Because a channel opened in a mount effect usually beats the auth token onto
 * the socket, joins as `anon`, reports SUBSCRIBED, and then silently receives
 * nothing — RLS drops every row on the way out. `features/chat/realtime.ts`
 * documents that trap at length; this is the same one, and the same fix.
 */
export function NotificationLive({ profileId }: { profileId: string }) {
  const router = useRouter();

  useEffect(() => {
    if (!profileId) return;

    return subscribeWhenAuthenticated((supabase) =>
      supabase
        // Per person, so two tabs of two accounts on one machine never share a
        // channel name and therefore never share a payload.
        .channel(`notifications:${profileId}`)
        .on(
          'postgres_changes',
          {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${profileId}`,
          },
          (payload) => {
            const row = payload.new as {
              title?: string | null;
              body?: string | null;
              link?: string | null;
            };
            if (!row?.title) return;

            toast(row.title, {
              // The message itself, under the heading — which is what a person
              // means by "show the message below the notification".
              description: row.body ?? undefined,
              icon: <Bell className="size-4" aria-hidden />,
              // Long enough to read a sentence and reach for it, short enough
              // not to sit over the screen. A campaign is not an alert.
              duration: 8000,
              action: row.link
                ? { label: 'Open', onClick: () => router.push(row.link as string) }
                : undefined,
            });

            /**
             * The badge is rendered on the server, so the number beside the
             * bell is whatever it was when the layout was built. Refreshing
             * the server components is what moves it — without this the toast
             * appears and the count behind it still reads one fewer, which is
             * the sort of small dishonesty people stop trusting a bell over.
             */
            router.refresh();
          },
        )
        .subscribe(),
    );
  }, [profileId, router]);

  return null;
}
