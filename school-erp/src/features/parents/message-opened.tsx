'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

import { markRead } from '@/features/notifications/actions';

/**
 * Opening a notification is what marks it read.
 *
 * ── Why a component and not a call in the page ────────────────────────────
 * The page is a server component and marking read is a WRITE. Doing it there
 * would make a GET mutate — which Next refuses outright for `revalidatePath`
 * during render, and which would also fire on every prefetch, so hovering the
 * list would quietly clear the bell without anybody reading anything.
 *
 * So it happens in the browser, once the page is actually on screen, which is
 * the only moment that honestly means "they opened it".
 *
 * ── Why the ref ──────────────────────────────────────────────────────────
 * React runs an effect twice in development's strict mode, and `router.refresh()`
 * re-renders this subtree. Neither is harmful — `mark_notifications_read` is
 * idempotent — but both would fire a second write for nothing, and the second
 * one arriving after the refresh would start another refresh.
 */
export function MessageOpened({ id }: { id: string }) {
  const router = useRouter();
  const done = useRef(false);

  useEffect(() => {
    if (done.current) return;
    done.current = true;

    void markRead([id]).then((result) => {
      // Only when something actually changed — the bell in the header reads
      // its count from the layout, so it needs the re-render to catch up.
      if (result.ok && result.data > 0) router.refresh();
    });
  }, [id, router]);

  return null;
}
