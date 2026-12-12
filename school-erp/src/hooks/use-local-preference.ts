'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * Reads a UI preference out of `localStorage` without a setState-in-effect.
 *
 * `localStorage` is an external store, so `useSyncExternalStore` is the right
 * primitive: React renders `serverValue` during SSR and hydration, then swaps
 * to the real value in a single commit. Doing this with `useState` + `useEffect`
 * works but triggers a cascading render on every mount, which React 19's
 * compiler lint flags — correctly, since a sidebar that reflows after paint is
 * visible to the user.
 */

const listeners = new Set<() => void>();

function emitChange() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  // Keeps two tabs of the console in step.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

export function useLocalPreference(
  key: string,
  serverValue: string | null = null,
): readonly [string | null, (next: string | null) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => window.localStorage.getItem(key),
    () => serverValue,
  );

  const setValue = useCallback(
    (next: string | null) => {
      if (next === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, next);
      emitChange();
    },
    [key],
  );

  return [value, setValue] as const;
}
