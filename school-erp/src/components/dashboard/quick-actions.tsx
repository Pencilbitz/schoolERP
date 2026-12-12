import Link from 'next/link';
import type { AppIcon } from '@/components/icon-set';

import { cn } from '@/lib/utils';

export interface QuickAction {
  label: string;
  href: string;
  icon: AppIcon;
  /** The token the tile is toned with — the same hue its module wears elsewhere. */
  tone: string;
}

/**
 * The handful of things somebody opens this page to START, rather than to read.
 *
 * ── Why the list is short, and gated on `edit` ──────────────────────────────
 * A wall of twenty shortcuts is a second navigation menu with worse labels, and
 * the sidebar is already a better one. These are the operations a school does
 * many times a day — take a payment, admit a child, mark a register — where the
 * cost of two extra clicks is paid over and over.
 *
 * Each is gated on the caller's EDIT grant rather than view: offering "Collect
 * fee" to somebody who may only read the fee module is a button that exists to
 * refuse them, which is worse than no button. The caller does that filtering,
 * because it is the one holding the access context.
 */
export function QuickActions({ actions }: { actions: QuickAction[] }) {
  if (actions.length === 0) return null;

  return (
    <ul className="grid grid-cols-2 gap-2">
      {actions.map((action) => {
        const Icon = action.icon;
        return (
          <li key={action.href}>
            <Link
              href={action.href}
              prefetch={false}
              style={{ '--tile-tone': action.tone } as React.CSSProperties}
              className={cn(
                'glass-tile glass-tile-interactive',
                'flex h-full items-center gap-2 rounded-md border border-border/60 px-2.5 py-2 text-sm',
                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
              )}
            >
              <Icon className="size-4 shrink-0" style={{ color: action.tone }} aria-hidden />
              <span className="truncate">{action.label}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
