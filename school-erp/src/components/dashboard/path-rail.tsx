import Link from 'next/link';

import { ArrowRight } from '@/components/icons';
import type { DashboardPath } from '@/features/dashboard/paths';
import { cn } from '@/lib/utils';

/**
 * The desks this reader is allowed to walk up to.
 *
 * ── Why the dashboard needs this when there is a sidebar ────────────────────
 * The sidebar lists sixteen modules and is arranged for somebody who already
 * knows which one they want. This is arranged for somebody who has just read
 * their own board and is deciding where to go next — so the rows carry a line
 * of what is behind the door, and there are only ever as many of them as the
 * reader actually has.
 *
 * That last part is the point of gating it on `view` upstream rather than
 * greying the tiles here. A greyed-out tile is a door with a lock on it, which
 * invites somebody to go and ask for the key; an absent tile is a door that was
 * never part of their building. For a clerk who works two modules, the second
 * is both truer and shorter.
 *
 * ── The tone comes from the module, not from this row ──────────────────────
 * Each tile wears the colour its module wears in the sidebar, the settings hub
 * and the widget gallery. Four surfaces, one colour per module, is what lets
 * somebody find Fees by colour before they have read a word — and it is why
 * these tones live in `DASHBOARD_PATHS` rather than being handed out here in
 * whatever order the list happens to be in.
 */
export function PathRail({ paths, className }: { paths: DashboardPath[]; className?: string }) {
  if (paths.length === 0) return null;

  return (
    <ul
      className={cn('grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4', className)}
      aria-label="Dashboards you can open"
    >
      {paths.map((path) => {
        const Icon = path.icon;
        return (
          <li key={path.href}>
            <Link
              href={path.href}
              /* Twelve module dashboards, all in the first viewport of the page
                 every sign-in lands on. A mounted <Link> is prefetched, so the
                 home board built twelve more boards nobody had opened — 44 RSC
                 requests in a real browser on 2026-11-10, each through
                 `my_session_gate()`. Same fix as `hub-desks.tsx`; every link on
                 the boards now waits for the click. See `hover-prefetch.ts`. */
              prefetch={false}
              style={{ '--tile-tone': path.tone, '--crown': path.tone } as React.CSSProperties}
              className={cn(
                'glass glass-tile glass-lift group flex h-full items-center gap-3 px-3.5 py-3',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              )}
            >
              {/* The VisionBitz chip (2026-12-15): a gradient of the module's
                  tone, light at the top-left and deep at the bottom-right,
                  with a white glyph. */}
              <span
                aria-hidden
                className="flex size-9 shrink-0 items-center justify-center rounded-xl text-white shadow-md transition-transform duration-200 group-hover:scale-105"
                style={{
                  backgroundImage: `linear-gradient(135deg, color-mix(in oklab, ${path.tone} 82%, white), color-mix(in oklab, ${path.tone} 78%, black))`,
                }}
              >
                <Icon className="size-4.5" />
              </span>

              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold">{path.label}</span>
                <span className="block truncate text-xs text-muted-foreground">{path.blurb}</span>
              </span>

              <ArrowRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
