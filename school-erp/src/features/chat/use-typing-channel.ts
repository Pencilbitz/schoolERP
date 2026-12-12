'use client';

import { useEffect, useRef, useState } from 'react';

import { createClient } from '@/lib/supabase/client';

/** How long a "typing" signal is shown for before it's assumed stale (the other tab went away without sending a stop). */
const TYPING_TIMEOUT_MS = 3000;
/** Minimum gap between outgoing typing broadcasts — every keystroke would otherwise open a socket message each time. */
const NOTIFY_THROTTLE_MS = 2000;

/**
 * Ephemeral typing signal for one conversation. Realtime Broadcast, not
 * `postgres_changes` — nothing about "is typing" belongs in a table.
 */
export function useTypingChannel(conversationId: string, currentProfileId: string) {
  const [otherTyping, setOtherTyping] = useState(false);
  const channelRef = useRef<ReturnType<ReturnType<typeof createClient>['channel']> | null>(null);
  const clearTimer = useRef<number | null>(null);
  const lastSentAt = useRef(0);

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`typing:${conversationId}`)
      .on('broadcast', { event: 'typing' }, ({ payload }) => {
        if (payload?.profileId === currentProfileId) return;
        setOtherTyping(true);
        if (clearTimer.current) window.clearTimeout(clearTimer.current);
        clearTimer.current = window.setTimeout(() => setOtherTyping(false), TYPING_TIMEOUT_MS);
      })
      .subscribe();

    channelRef.current = channel;
    return () => {
      if (clearTimer.current) window.clearTimeout(clearTimer.current);
      channelRef.current = null;
      supabase.removeChannel(channel);
    };
  }, [conversationId, currentProfileId]);

  function notifyTyping() {
    const now = Date.now();
    if (now - lastSentAt.current < NOTIFY_THROTTLE_MS) return;
    lastSentAt.current = now;
    channelRef.current?.send({ type: 'broadcast', event: 'typing', payload: { profileId: currentProfileId } });
  }

  return { otherTyping, notifyTyping };
}
