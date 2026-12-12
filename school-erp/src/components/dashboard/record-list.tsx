import Link from 'next/link';
import type { ReactNode } from 'react';

import { cn } from '@/lib/utils';

export interface RecordItem {
  id: string;
  /** The line somebody scans for — a child's name, a receipt number, an item. */
  title: string;
  /** The supporting line. Join the parts with ' · ' before passing them in. */
  meta?: string;
  /** Right-hand slot — an amount, a badge, a date. */
  trailing?: ReactNode;
  href?: string;
}

/**
 * The "latest six" list every dashboard needs.
 *
 * Six rows, not twenty. A dashboard's recent list answers "has anything happened
 * that I should look at", and the moment it becomes scrollable it has turned into
 * a worse version of the module's own register — which is what the panel's footer
 * link is for.
 *
 * Rows are links wherever there is somewhere to go, and the whole row is the
 * target rather than the title inside it: a 13px name is a poor thing to ask
 * somebody to hit, and a row of "open" buttons is a column of noise.
 */
export function RecordList({ items, className }: { items: RecordItem[]; className?: string }) {
  if (items.length === 0) return null;

  return (
    <ul className={cn('divide-y divide-border/60 overflow-hidden rounded-md border border-border/60', className)}>
      {items.map((item) => {
        const body = (
          <>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{item.title}</p>
              {item.meta && <p className="truncate text-xs text-muted-foreground">{item.meta}</p>}
            </div>
            {item.trailing && (
              <div className="flex shrink-0 items-center gap-2 text-sm">{item.trailing}</div>
            )}
          </>
        );

        return (
          <li key={item.id}>
            {item.href ? (
              <Link
                href={item.href}
                prefetch={false}
                className="flex items-center justify-between gap-3 px-3 py-2.5 transition-colors hover:bg-accent/45 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
              >
                {body}
              </Link>
            ) : (
              <div className="flex items-center justify-between gap-3 px-3 py-2.5">{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
