'use client';

import type { RealtimeChannel } from '@supabase/supabase-js';

import type { createClient } from '@/lib/supabase/client';

type BrowserClient = ReturnType<typeof createClient>;

/**
 * Open a Realtime channel only once the socket is carrying this user's JWT.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * `RealtimeChannel.subscribe()` copies the access token into its join payload
 * only if the socket already has one (`socket.accessTokenValue`), and that
 * token arrives asynchronously: `setAuth()` awaits the session, which on a
 * cold page load is still being read out of the auth cookie. So a channel
 * opened in a mount effect usually wins that race and joins as `anon`.
 *
 * Nothing about that looks broken. Realtime accepts the join, the channel
 * reports SUBSCRIBED, and the `postgres_changes` subscription is recorded
 * under the anon role — at which point every row these tables' RLS reserves
 * for the signed-in user is dropped before it is sent. The feed is simply
 * silent, and the conversation looks quiet rather than broken. It then starts
 * working after any hot reload or remount, because by then the token is
 * cached on the socket, which is what made it look intermittent.
 *
 * Awaiting `setAuth()` first closes the race. Called with no argument it uses
 * the client's own `accessToken` callback (so the token stays "automatic" and
 * keeps refreshing), and it is cheap once the socket has a token.
 *
 * ── Why the client is imported inside the call ────────────────────────────
 * `notification-live.tsx` calls this from the dashboard layout, so a static
 * import here put the whole Supabase browser SDK — 65 KB gzipped — on the
 * critical path of every page, including the many that never use it for
 * anything but this background feed. Loaded here, it arrives after the page
 * is already interactive. Nothing is lost by the wait: the channel was
 * already joined asynchronously, after `setAuth()`, and the cleanup below
 * handles an unmount that lands before the import does.
 */
export function subscribeWhenAuthenticated(
  build: (supabase: BrowserClient) => RealtimeChannel,
): () => void {
  let supabase: BrowserClient | null = null;
  let channel: RealtimeChannel | null = null;
  let cancelled = false;

  void import('@/lib/supabase/client')
    .then(({ createClient }) => {
      if (cancelled) return;
      const client = createClient();
      supabase = client;
      return client.realtime
        .setAuth()
        .catch((error: unknown) => {
          // Join anyway — an unauthenticated channel still delivers anything
          // RLS makes public, and failing closed here would take the feed
          // down for good over a transient token refresh.
          console.warn('[chat] realtime auth failed; live updates may not arrive', error);
        })
        .then(() => {
          if (cancelled) return;
          channel = build(client);
        });
    })
    .catch((error: unknown) => {
      console.warn('[chat] realtime client failed to load; live updates will not arrive', error);
    });

  return () => {
    cancelled = true;
    if (supabase && channel) void supabase.removeChannel(channel);
  };
}
