import { differenceInCalendarDays, parseISO } from 'date-fns';

import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The small shared parts of the family's fee screens.
 *
 * ── Why this module exists ─────────────────────────────────────────────────
 * `/parent/fees` was one 1195-line route holding eight panels and 7193px of
 * phone scroll. It is now an options menu and five pages — "Pay fees", "What
 * your fees are for", "Your fee bills", "Payments and receipts" and "Fee
 * certificates" — because a family arrives with one question and should not
 * have to scroll past seven answers to the wrong ones to reach it.
 *
 * Splitting a page into six is how a vocabulary drifts. A status pill that is
 * amber on the bills page and grey on the receipts page, two spellings of
 * "3 days late", an itemised box that lists heads one way under a bill and
 * another way under a receipt — none of those would be a bug anybody filed,
 * and all of them would make the six screens read as six products. So the
 * pieces that appear on more than one of them are written down once, here.
 *
 * ── No directive, deliberately ─────────────────────────────────────────────
 * Not `'use client'`, not `import 'server-only'` — exactly as
 * `features/parents/portal-panel.tsx` is written, and for the same reason.
 * Everything here is pure, hook-free and icon-free, so it renders inside a
 * server component today and stays importable by a client island the day one
 * of these screens grows one. A `'use client'` here would drag every page that
 * imports it across the boundary to render a `<span>`.
 */

/** The four states a bill or an instalment can be in, as the family sees them. */
export type DueTone = 'late' | 'soon' | 'calm' | 'paid';

/** The tinted status pills. Plain words, and never colour alone. */
export const CHIP: Record<DueTone, string> = {
  late: 'bg-destructive-subtle text-destructive',
  soon: 'bg-warning-subtle text-warning-strong',
  calm: 'bg-muted text-muted-foreground',
  paid: 'bg-success-subtle text-success-strong',
};

export function Chip({ tone, children }: { tone: DueTone; children: React.ReactNode }) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-semibold',
        CHIP[tone],
      )}
    >
      {children}
    </span>
  );
}

/**
 * What a bill demands, or what a receipt settled — head by head.
 *
 * The same object for both, because they are the same question asked at two
 * moments, and a family comparing the slip against the receipt should not have
 * to compare two different-looking lists to do it. Now that the bills and the
 * receipts live on two different pages, that is no longer a matter of taste:
 * the two lists can no longer be seen side by side, so they have to be
 * memorable instead.
 */
export function ForWhat({
  title,
  lines,
}: {
  title: string;
  lines: { head: string; note: string | null; amount: number }[];
}) {
  if (lines.length === 0) return null;

  return (
    <div className="rounded-lg bg-muted/50 p-2.5">
      <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{title}</p>
      <ul className="space-y-1">
        {lines.map((line, index) => (
          <li
            key={`${line.head}-${line.note ?? ''}-${index}`}
            className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm"
          >
            <span className="min-w-0 flex-1 basis-32">
              {line.head}
              {line.note ? <span className="text-muted-foreground"> · {line.note}</span> : null}
            </span>
            <span className="shrink-0 tabular-nums">{formatCurrency(line.amount)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The heads a bill or a receipt names, as one short label.
 *
 * The row's FIRST line, above the figure. The itemised box underneath says it
 * properly, but a family scrolling a list should not have to open anything to
 * learn whether a row is the bus fare or a broken window — "only due and paid,
 * and no sign of what for" was the complaint that put this here.
 *
 * Two names in full, then a count. "Tuition Fee, Transport Fee +2" fits a
 * 390px row; the four spelled out does not, and a clipped list of heads is
 * worse than an honest count of the ones it could not show.
 */
export function headSummary(names: (string | null | undefined)[]): string | null {
  const unique = [...new Set(names.filter((name): name is string => Boolean(name)))];
  if (unique.length === 0) return null;
  if (unique.length <= 2) return unique.join(', ');
  return `${unique.slice(0, 2).join(', ')} +${unique.length - 2}`;
}

/**
 * How late, or how long is left — in words a parent can act on.
 *
 * Counted in CALENDAR days off `schoolToday()`, so "today" means the school's
 * today and not the server's: in IST the plain UTC form names yesterday until
 * half past five, which is long enough to tell a family a bill due today was
 * due yesterday.
 */
export function dueWords(validTill: string | null, today: string): { text: string; tone: DueTone } {
  if (!validTill) return { text: 'No last date', tone: 'calm' };

  const days = differenceInCalendarDays(parseISO(validTill), parseISO(today));
  if (days < 0) return { text: days === -1 ? '1 day late' : `${-days} days late`, tone: 'late' };
  if (days === 0) return { text: 'Pay today', tone: 'soon' };
  if (days === 1) return { text: 'Pay by tomorrow', tone: 'soon' };
  if (days <= 7) return { text: `${days} days left`, tone: 'soon' };
  return { text: `${days} days left`, tone: 'calm' };
}

/** The sentence under the big figure. One instruction, never a bare date. */
export function dueSentence(validTill: string | null, today: string): string {
  if (!validTill) return 'The school has not given a last date for this.';

  const days = differenceInCalendarDays(parseISO(validTill), parseISO(today));
  if (days < 0) {
    return `This was to be paid by ${formatDate(validTill)}. It is ${days === -1 ? '1 day' : `${-days} days`} late.`;
  }
  if (days === 0) return `Today is the last date to pay — ${formatDate(validTill)}.`;
  return `Please pay before ${formatDate(validTill)}.`;
}

/**
 * What a bill that is no longer open actually says.
 *
 * Three different endings under one list, and the difference matters to a
 * family holding the paper: a cancelled bill was withdrawn by the school, a
 * superseded one was reissued with different figures, and a paid one is simply
 * finished. "Replaced by a new bill" is the one that stops a parent paying a
 * retired challan they still have in the drawer.
 */
export const CLOSED_WORDS: Record<string, { text: string; tone: DueTone }> = {
  paid: { text: 'Paid', tone: 'paid' },
  cancelled: { text: 'Cancelled by the school', tone: 'calm' },
  superseded: { text: 'Replaced by a new bill', tone: 'calm' },
};
