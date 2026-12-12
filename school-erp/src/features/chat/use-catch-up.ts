'use client';

import { useCallback, useEffect, useRef } from 'react';

/**
 * The three moments a live feed has to assume it missed something.
 *
 * A Realtime socket does not replay. It reconnects at the present, so the gap
 * it was away for is simply never delivered — the thread looks quiet, and the
 * backlog only appears on a reload. The channel's own re-join is one of the
 * signals (see `useMessagesChannel`'s `onReconnect`); the other two are the
 * ones the browser gives directly, and they fire in the cases the socket
 * itself does not notice:
 *
 *   * `visibilitychange` — a backgrounded tab is throttled hard, and on mobile
 *     it is frozen outright. Coming back is the single most common way to
 *     arrive at a thread that has been out of date for an hour.
 *   * `online` — the network returned. The socket will reconnect on its own,
 *     but that takes a moment and this makes the catch-up immediate.
 *
 * Calls are collapsed to one every `MIN_GAP_MS`: all three can fire within a
 * few hundred milliseconds of each other (unlock a phone on a train and you
 * get all of them), and each one is a query.
 */
const MIN_GAP_MS = 2000;

export function useCatchUp(onCatchUp: () => void): () => void {
  const handlerRef = useRef(onCatchUp);
  useEffect(() => {
    handlerRef.current = onCatchUp;
  });

  const lastRunAt = useRef(0);

  const run = useCallback(() => {
    const now = Date.now();
    if (now - lastRunAt.current < MIN_GAP_MS) return;
    lastRunAt.current = now;
    handlerRef.current();
  }, []);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') run();
    };
    const onOnline = () => run();

    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
    };
  }, [run]);

  // Handed back so a channel's own reconnect can go through the same throttle
  // rather than racing the two listeners above.
  return run;
}
