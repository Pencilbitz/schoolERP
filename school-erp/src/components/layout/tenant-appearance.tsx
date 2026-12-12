'use client';

import { useTheme } from 'next-themes';
import { useEffect } from 'react';

/**
 * The school's default appearance, applied only to people who have not chosen
 * one for themselves.
 *
 * ── Why this defers rather than forces ─────────────────────────────────────
 * "Always dark" on this screen is a school saying what a *new* member of staff
 * should see, not a school overruling the person who found the light/dark
 * switch in the header and used it. `forcedTheme` would make that switch a
 * control that visibly does nothing, which is worse than not offering it.
 *
 * `next-themes` writes the reader's own choice to `localStorage` under
 * `storageKey`, and writes nothing at all until they make one — so the absence
 * of that key is exactly the question this needs answered, and reading it
 * directly is the only way to ask it. `theme` alone cannot: it reports
 * `defaultTheme` for a reader who has never chosen, which is indistinguishable
 * from a reader who chose light.
 *
 * Runs once per mount, and the write it makes is the same one the header's
 * switch makes — so from the second visit on this component finds a key and
 * does nothing.
 */
export function TenantAppearance({ mode }: { mode: 'light' | 'dark' }) {
  const { setTheme } = useTheme();

  useEffect(() => {
    let chosen: string | null = null;
    try {
      chosen = window.localStorage.getItem('theme');
    } catch {
      // Storage can throw outright in a locked-down browser. A school default
      // is not worth taking the shell down for.
      return;
    }

    if (!chosen) setTheme(mode);
  }, [mode, setTheme]);

  return null;
}
