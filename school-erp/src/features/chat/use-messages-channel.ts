'use client';

import { useEffect, useRef } from 'react';

import { subscribeWhenAuthenticated } from '@/features/chat/realtime';
import type { MessageRow } from '@/types/database';

/**
 * Live INSERT/UPDATE on `messages` for one conversation.
 *
 * The first Supabase Realtime consumer in this codebase — `postgres_changes`
 * over the browser client's shared socket (`lib/supabase/client.ts`), which is
 * why there is no custom WebSocket server here: Realtime already is one, and
 * was enabled (`supabase/config.toml`) but unused until this feature.
 */
export function useMessagesChannel(
  conversationId: string,
  handlers: {
    onInsert?: (message: MessageRow) => void;
    onUpdate?: (message: MessageRow) => void;
    /**
     * The channel has (re)joined after having been up before — a dropped
     * socket that healed itself.
     *
     * Realtime resumes from the present, never from where it stopped, so
     * whatever was said while the laptop was shut simply never arrives and
     * the thread reads as quiet rather than stale. This is the caller's cue
     * to ask for it. Not fired on the first join: the page has just loaded
     * its own history.
     */
    onReconnect?: () => void;
  },
) {
  // A ref so the subscription effect below does not need `handlers` in its
  // dependency array — resubscribing on every render would drop and reopen
  // the socket subscription each time the caller's inline callbacks are
  // recreated. Written from its own effect rather than during render: a ref
  // mutated while rendering is not guaranteed to survive a discarded render.
  const handlersRef = useRef(handlers);
  useEffect(() => {
    handlersRef.current = handlers;
  });

  // Whether this channel has ever been up. A SUBSCRIBED that follows an error
  // or a silent drop is a RE-join, and the only signal the client gets that it
  // may have missed something.
  const hasJoined = useRef(false);

  useEffect(() => {
    hasJoined.current = false;
    return subscribeWhenAuthenticated((supabase) =>
      supabase
      .channel(`messages:${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => handlersRef.current.onInsert?.(payload.new as MessageRow),
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        (payload) => handlersRef.current.onUpdate?.(payload.new as MessageRow),
      )
      .subscribe((status, error) => {
        // `subscribe()` swallows its own failures, and a channel that never
        // joins is indistinguishable from a quiet conversation — which is how
        // a dead live feed goes unnoticed until someone refreshes and finds a
        // backlog. CLOSED is normal on unmount, so it is not worth a warning.
        if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          console.warn(`[chat] live messages for ${conversationId}: ${status}`, error);
          hasJoined.current = true;
          return;
        }
        if (status !== 'SUBSCRIBED') return;
        if (hasJoined.current) handlersRef.current.onReconnect?.();
        hasJoined.current = true;
      }),
    );
  }, [conversationId]);
}
