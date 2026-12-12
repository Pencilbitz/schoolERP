'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

import type { RealtimeChannel } from '@supabase/supabase-js';

import type { createClient } from '@/lib/supabase/client';

const OnlineContext = createContext<Set<string>>(new Set());

/**
 * Stamps `profiles.last_seen_at` through `/api/chat/seen`.
 *
 * A route handler, not a server action: an action re-renders the page it was
 * called from whenever the proxy refreshes a cookie on the way in, so the old
 * `touchLastSeen` action cost a full page render per heartbeat — see the note
 * on the route. Fire and forget; a lost stamp only makes "last seen" older.
 */
function touchLastSeen() {
  void fetch('/api/chat/seen', { method: 'POST', keepalive: true }).catch(() => {});
}

/** How often the tab renews its own presence on the channel. Realtime only — no database. */
const HEARTBEAT_MS = 60_000;

/**
 * How often the tab writes `profiles.last_seen_at`.
 *
 * Not on every heartbeat. That value is only ever read as "Last seen N minutes
 * ago" for somebody Presence already says is gone, so five-minute grain is
 * invisible — while a write every minute from every open tab was a request, a
 * session check and an UPDATE per tab per minute (60k a minute for 60k open
 * tabs) for a number nobody reads at that resolution.
 */
const LAST_SEEN_EVERY_MS = 5 * 60_000;

/**
 * One school-wide Presence channel per signed-in tab, mounted in the
 * dashboard and portal shells so "online" is accurate everywhere, not only
 * while a chat thread happens to be open.
 *
 * Presence membership (who's on the channel right now) answers "online".
 * `profiles.last_seen_at`, touched on the same heartbeat, answers "how long
 * ago" once they're gone — Presence itself carries no history.
 */
export function ChatPresenceProvider({
  schoolId,
  profileId,
  children,
}: {
  schoolId: string;
  profileId: string;
  children: ReactNode;
}) {
  const [online, setOnline] = useState<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    let channel: RealtimeChannel | null = null;
    let supabase: ReturnType<typeof createClient> | null = null;

    /*
     * The Supabase browser SDK is imported HERE, not at the top of the file.
     * This provider wraps every page under the dashboard layout, so a static
     * import made all 65 KB (gzipped) of it part of every page's first load —
     * for a presence dot that is fine arriving a moment after the page is
     * usable. The cleanup handles an unmount that beats the import.
     */
    void import('@/lib/supabase/client').then(({ createClient: create }) => {
      if (cancelled) return;
      const client = create();
      const joined = client.channel(`presence:${schoolId}`, {
        config: { presence: { key: profileId } },
      });
      supabase = client;
      channel = joined;

      joined
        .on('presence', { event: 'sync' }, () => {
          setOnline(new Set(Object.keys(joined.presenceState())));
        })
        .subscribe(async (status) => {
          if (status === 'SUBSCRIBED') await joined.track({ online_at: new Date().toISOString() });
        });
    });

    touchLastSeen();
    let lastTouched = Date.now();
    const heartbeat = window.setInterval(() => {
      channel?.track({ online_at: new Date().toISOString() });
      if (Date.now() - lastTouched >= LAST_SEEN_EVERY_MS) {
        lastTouched = Date.now();
        touchLastSeen();
      }
    }, HEARTBEAT_MS);

    return () => {
      cancelled = true;
      window.clearInterval(heartbeat);
      if (supabase && channel) supabase.removeChannel(channel);
    };
  }, [schoolId, profileId]);

  return <OnlineContext.Provider value={online}>{children}</OnlineContext.Provider>;
}

/** The set of profile ids currently online in this school. */
export function useOnlineProfiles(): Set<string> {
  return useContext(OnlineContext);
}
