'use client';

/**
 * A stable per-browser identifier.
 *
 * This identifies a *device*, not a session: signing in again from the same
 * browser updates that device's row rather than adding another, which is what
 * makes "active sessions" a list a person recognises ("my laptop, my phone")
 * instead of a growing pile of token rows.
 *
 * It is deliberately not a fingerprint — it is a random value this browser
 * minted about itself, so clearing site data resets it. That is the correct
 * trade-off: it exists to help a user spot a session they don't recognise, not
 * to track them.
 */

import { useSyncExternalStore } from 'react';

const STORAGE_KEY = 'school-erp:device-id';

/**
 * The device id as React state.
 *
 * `useSyncExternalStore` rather than `useState` + an effect: localStorage is an
 * external store, and this is the API that reads one without a synchronous
 * setState during hydration. The server snapshot is `null`, so the first render
 * matches the server and the real id arrives on the client pass.
 */
export function useDeviceId(): string | null {
  return useSyncExternalStore(subscribe, getDeviceId, getServerSnapshot);
}

// The id is minted once and never changes for the life of the browser profile,
// so there is nothing to subscribe to.
function subscribe(): () => void {
  return () => {};
}

function getServerSnapshot(): string | null {
  return null;
}

export function getDeviceId(): string | null {
  if (typeof window === 'undefined') return null;

  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing) return existing;

    const minted = crypto.randomUUID();
    window.localStorage.setItem(STORAGE_KEY, minted);
    return minted;
  } catch {
    // Private browsing or a blocked storage partition. The device list simply
    // stays empty rather than the app failing to load.
    return null;
  }
}
