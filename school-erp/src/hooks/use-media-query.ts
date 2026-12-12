'use client';

import { useCallback, useSyncExternalStore } from 'react';

/**
 * A Tailwind breakpoint, readable from JavaScript.
 *
 * Nearly everything responsive here is a class — `hidden lg:block` — and should
 * stay one: CSS answers before hydration and costs nothing. This is for the
 * cases where the two presentations are not the same DOM: a panel that is a
 * column on a desktop and a Radix sheet on a phone cannot be one element with
 * two sets of classes, because the sheet portals an overlay to `body` that no
 * class on the panel can reach.
 *
 * `useSyncExternalStore` rather than `useState` + `useEffect`: `matchMedia` is
 * exactly the external store it exists for, it reads the real value on the
 * first client render instead of flashing a wrong one, and the server snapshot
 * is `false` — so a component must not render something a momentary `false`
 * would make WRONG, only something it makes absent. A closed sheet is absent.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );

  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}
