'use client';

import type { LucideIcon } from 'lucide-react';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';

import { DialogIconProvider } from '@/components/ui/dialog';
import { MODULE_SECTIONS, PRIMARY_NAV, SETTINGS_GROUPS } from '@/lib/navigation';

/**
 * Gives every popup on a screen that screen's icon.
 *
 * A popup's header band has a tile for a glyph (see `DialogHeader`), and the
 * one that belongs in it is the subject's — the route glyph on "Add New Route".
 * The menu already decided that glyph for every screen: it is the icon on the
 * row the reader clicked to get here. So the shell looks the current address up
 * in the menu and hands that icon down, and a header that names none wears it.
 *
 * ── Which row wins ──────────────────────────────────────────────────────────
 * A screen's own row (a submenu link, or a settings entry) beats its module's
 * row, and among rows of the same rank the longest address wins, so
 * /transport/vehicles takes Vehicles' bus rather than the module's. "Owns" is
 * the sidebar's rule (`isActiveRoute`): an `exact` row owns only its own
 * address, any other row its subtree too. A record page under an exact index —
 * /students/[id] under "All Students" — falls through to the module's icon,
 * which is the right answer there: the reader is in Students, not in the list.
 */

interface Candidate {
  href: string;
  exact: boolean;
  icon: LucideIcon;
  /** 1 for a screen's own row, 0 for a module's. */
  rank: 0 | 1;
}

const bare = (href: string) => href.split(/[?#]/)[0] || '/';

const CANDIDATES: readonly Candidate[] = (() => {
  const out: Candidate[] = [];

  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) {
        if (!link.icon) continue;
        out.push({ href: bare(link.href), exact: !!link.exact, icon: link.icon, rank: 1 });
        for (const extra of link.match ?? []) {
          out.push({ href: bare(extra), exact: false, icon: link.icon, rank: 1 });
        }
      }
    }
  }

  for (const group of SETTINGS_GROUPS) {
    for (const entry of group.entries) {
      out.push({ href: bare(entry.href), exact: false, icon: entry.icon, rank: 1 });
    }
  }

  // The module rows are the fallback for everything under them, so they own
  // their subtree whatever their own `exact` says about menu highlighting.
  for (const item of PRIMARY_NAV) {
    for (const href of [item.href, ...(item.covers ?? [])]) {
      if (bare(href) === '/') continue;
      out.push({ href: bare(href), exact: false, icon: item.icon, rank: 0 });
    }
  }

  return out;
})();

/** The icon of the menu row that owns this address, or null when none does. */
export function screenIcon(pathname: string): LucideIcon | null {
  let best: Candidate | null = null;
  for (const candidate of CANDIDATES) {
    const owns = candidate.exact
      ? pathname === candidate.href
      : pathname === candidate.href || pathname.startsWith(`${candidate.href}/`);
    if (!owns) continue;
    if (
      !best ||
      candidate.rank > best.rank ||
      (candidate.rank === best.rank && candidate.href.length > best.href.length)
    ) {
      best = candidate;
    }
  }
  return best?.icon ?? null;
}

export function ScreenDialogIcon({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  return <DialogIconProvider icon={screenIcon(pathname ?? '')}>{children}</DialogIconProvider>;
}
