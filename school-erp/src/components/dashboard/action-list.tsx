import { ChevronRight } from '@/components/icon-set';
import Link from 'next/link';

import { STATUS, vizColor } from './palette';
import { formatNumber } from '@/lib/format';

export interface ActionRow {
  label: string;
  hint: string;
  value: number;
  href: string;
  /** Already failed, as opposed to merely waiting. Drives order, not severity. */
  late: boolean;
  /** The verb on the row's own affordance — "Review", "Mark", "Chase". */
  action?: string;
}

/**
 * The page's to-do list: everything across the school that is waiting for
 * somebody, in one column, each row a doorway to the screen that clears it.
 *
 * ── Why this is deliberately not a bar chart ────────────────────────────────
 * Every other ranked list on this dashboard shares a unit — children by class,
 * rupees by mode — so a common baseline means something. These rows do not.
 * Five children without a fee category and seven hundred refused deliveries are
 * both "one thing to do", and drawing them against each other would rank the
 * school's morning by whichever row happens to count the smallest objects.
 *
 * So the count rides the row and the ORDER carries the priority: late before
 * waiting, biggest backlog within each half. That is the only ranking that
 * survives the units being different.
 *
 * ── And why each row states its verb ────────────────────────────────────────
 * A count that is also a link is still only a number until the reader guesses
 * what clicking it does. "Review" on the row says where it goes before it is
 * clicked, which is the difference between a report and a worklist.
 */
export function ActionList({ rows }: { rows: ActionRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        Nothing is waiting for anyone. Every queue across the school is clear.
      </p>
    );
  }

  return (
    <ul className="space-y-0.5">
      {rows.map((row) => (
        <li key={row.label}>
          <Link
            href={row.href}
            prefetch={false}
            className="group -mx-2 flex items-center gap-2.5 rounded-md px-2 py-2 transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span
              className="size-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: vizColor(row.late ? STATUS.critical : STATUS.warning) }}
              aria-hidden
            />

            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-foreground">{row.label}</span>
              <span className="block truncate text-xs text-muted-foreground">{row.hint}</span>
            </span>

            <span className="shrink-0 text-sm font-semibold tabular-nums">
              {formatNumber(row.value)}
            </span>

            <span className="flex shrink-0 items-center gap-0.5 rounded-md border border-border/70 px-1.5 py-0.5 text-[0.6875rem] font-medium text-muted-foreground transition-colors group-hover:border-primary/40 group-hover:text-primary-strong">
              {row.action ?? 'Review'}
              <ChevronRight
                className="size-3 transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
