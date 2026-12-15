'use client';

import { usePathname } from 'next/navigation';
import { useMemo } from 'react';

import type { AppIcon } from '@/components/icon-set';
import { statChip } from '@/components/shared/stat-tones';
import { MODULE_SECTIONS, PRIMARY_NAV, type NavTone } from '@/lib/navigation';
import { cn } from '@/lib/utils';

interface Found {
  icon: AppIcon;
  tone: NavTone;
}

/**
 * The menu entry that owns this address: the longest href that is the address
 * or a parent of it. A page link wins over its module, so `/exams/marks`
 * shows the pen and `/students/abc-123` falls back to the Students glyph. A
 * link marked `exact` only owns its own address; `match` and `covers` add the
 * further addresses the menu itself treats as inside the entry.
 */
function find(pathname: string): Found | null {
  let best: (Found & { length: number }) | null = null;
  const consider = (hrefs: readonly string[], exact: boolean, icon: AppIcon, tone: NavTone | undefined) => {
    for (const raw of hrefs) {
      const href = raw.split('?')[0];
      const owns = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
      if (owns && (!best || href.length > best.length)) best = { icon, tone: tone ?? 'primary', length: href.length };
    }
  };

  for (const item of PRIMARY_NAV) consider([item.href, ...(item.covers ?? [])], false, item.icon, item.tone);
  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) {
        if (link.icon) consider([link.href, ...(link.match ?? [])], link.exact ?? false, link.icon, link.tone);
      }
    }
  }
  return best;
}

/**
 * The page's chip (VisionBitz, 2026-12-15): the glyph of the menu entry you
 * are on, in a gradient tile of its tone, beside the page title — so a page
 * says which module it belongs to before its title is read. Draws nothing on
 * an address the menu does not know.
 */
export function PageChip({ className }: { className?: string }) {
  const pathname = usePathname();
  const found = useMemo(() => find(pathname ?? ''), [pathname]);
  if (!found) return null;
  const Icon = found.icon;

  return (
    <span
      aria-hidden
      className={cn(
        'grid size-11 shrink-0 place-items-center rounded-xl bg-gradient-to-br text-white shadow-md',
        statChip(found.tone),
        className,
      )}
    >
      <Icon className="size-5" />
    </span>
  );
}
