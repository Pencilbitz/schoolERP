'use client';

import { useEffect } from 'react';

import { firebaseWebConfig } from '@/lib/env';

/**
 * Keeps this browser's push registration current, and asks for nothing.
 *
 * Mounted once in the dashboard layout, so it runs on every sign-in and every
 * full page load. It renders no markup and shows no message: if the browser has
 * not already been granted notification permission it does nothing at all, and
 * if it has, the FCM token is refreshed and stored against the signed-in
 * profile without anybody visiting a settings page.
 *
 * ── Why a component and not a call in the layout ─────────────────────────
 * The layout is a server component — it cannot touch `Notification`,
 * `navigator.serviceWorker` or the Firebase web SDK, all of which exist only in
 * the browser. This is the smallest possible client island: one effect, no
 * state, no DOM.
 *
 * ── Why it does not prompt ───────────────────────────────────────────────
 * Deliberately. The grant is the user's decision to make once, from the button
 * on Settings → Profile, and a prompt fired on page load is both rude and
 * penalised by Chrome's abusive-notification heuristics. This handles every
 * visit AFTER that decision — which is where the registration was being lost.
 *
 * ── Why the Firebase SDK is imported here, late, and only sometimes ─────────
 * This component is in the dashboard, parent and student layouts, so whatever
 * it imports statically is downloaded before EVERY page in the product is
 * usable. Importing `push.ts` at the top put the Firebase app and messaging SDK
 * on that path — for a registration that most browsers skip, because most
 * have never granted permission. The two gates below are the same first two
 * checks `syncPushRegistration` makes, done before the SDK is fetched, so a
 * browser that is going to be skipped never downloads it.
 */
export function PushSync() {
  useEffect(() => {
    if (!firebaseWebConfig().enabled) return;
    if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

    // Fire and forget. Nothing on this page depends on the outcome, and a
    // rejected promise here must never surface as an error to the reader.
    void import('@/features/communication/push')
      .then(({ syncPushRegistration }) => syncPushRegistration())
      .catch((error) => console.debug('[push] registration failed:', error));
  }, []);

  return null;
}
