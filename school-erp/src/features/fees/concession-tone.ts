import type { ConcessionKind, ConcessionStatus, FeeColour } from '@/types/database';

import { formatCurrency } from '@/lib/format';

/**
 * The concession module's colour, in one place.
 *
 * Three screens read the same records — the master grid, the assignment table
 * and the approval queue — and until now each painted them from its own map.
 * A Staff concession was amber on one screen, violet-ish on another and plain
 * text on the third, which is the one thing colour must not do: if the hue does
 * not survive the move between tabs, the reader stops trusting it and goes back
 * to reading names.
 *
 * Two families, kept apart on purpose:
 *
 *  · KIND is *what the discount is* — painted from the fee module's own palette
 *    (the same six hues the heads and categories use), so a concession card
 *    looks like it belongs beside a fee type card.
 *
 *  · STATUS is *where the request has got to* — painted from the semantic
 *    tokens, because amber-means-waiting and green-means-agreed are the ERP's
 *    words for those states everywhere else, and a discount is not the place to
 *    invent new ones.
 */
export const CONCESSION_COLOUR: Record<ConcessionKind, FeeColour> = {
  general: 'sky',
  staff: 'violet',
  sibling: 'emerald',
  smart_pay: 'amber',
};

/**
 * The kind, as a tinted chip.
 *
 * It is the first thing read on a card because it is the thing that decides who
 * may receive the concession — a Staff card and a General card with the same
 * name and the same 50% are two different rules, and the colour is what stops
 * them being mistaken for each other in a grid of twenty.
 */
export const CONCESSION_CHIP: Record<ConcessionKind, string> = {
  general: 'bg-sky-100 text-sky-900 dark:bg-sky-500/20 dark:text-sky-100',
  staff: 'bg-violet-100 text-violet-900 dark:bg-violet-500/20 dark:text-violet-100',
  sibling: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-500/20 dark:text-emerald-100',
  smart_pay: 'bg-amber-100 text-amber-950 dark:bg-amber-500/20 dark:text-amber-100',
};

/**
 * What each status looks like.
 *
 * Pending is amber rather than grey on purpose: it is not a neutral state, it
 * is a promise somebody has made to a family and the school has not agreed to.
 */
export const STATUS_PILL: Record<ConcessionStatus, string> = {
  pending: 'bg-warning-subtle text-warning-strong',
  approved: 'bg-success-subtle text-success-strong',
  rejected: 'bg-destructive-subtle text-destructive',
  // Grey, unlike the other three: a withdrawn request is the one status nobody
  // needs to act on or argue with. It is kept because 0126 refuses to delete it.
  withdrawn: 'bg-muted text-muted-foreground',
};

/** The same four states as a dot, for a legend or the head of a row. */
export const STATUS_DOT: Record<ConcessionStatus, string> = {
  pending: 'bg-warning',
  approved: 'bg-success',
  rejected: 'bg-destructive',
  withdrawn: 'bg-muted-foreground/50',
};

export const STATUS_LABEL: Record<ConcessionStatus, string> = {
  pending: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Refused',
  withdrawn: 'Withdrawn',
};

/**
 * The value with its unit. "50" alone is a rupee or a percentage depending on a
 * field nobody re-reads, so no screen in this module prints it bare.
 */
export function describeConcessionValue(percent: boolean, value: number): string {
  return percent ? `${value}%` : formatCurrency(value);
}

/**
 * How long an approval may sit before the queue calls it out.
 *
 * A week, because that is roughly the point at which a family has stopped
 * expecting an answer and started telephoning the office about it. Shared with
 * the server, which is where the comparison against "now" is made — a clock
 * read during render disagrees with the one read on the server, and the row it
 * disagrees about is one somebody is being asked to sign for.
 */
export const CONCESSION_STALE_DAYS = 7;
