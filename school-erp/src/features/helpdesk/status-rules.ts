import {
  findStatus,
  isTerminalStatus,
  type TicketStatusOption,
} from '@/features/helpdesk/vocabulary';

/**
 * Which moves are legal, and what they do to the progress bar.
 *
 * Application code, shared by the server action and the UI, for the reason
 * `features/student-leave` splits the same way: transition LEGALITY is a rule
 * both sides must agree on, while the TRAIL a transition leaves is written by a
 * database trigger (0547) and cannot be bypassed.
 *
 * Two things this deliberately does not do.
 *
 * It does not name a fixed path. An early version of the desk this is modelled
 * on only allowed the next step along one line, so a ticket answered and
 * finished in one sitting could not be marked resolved without being walked
 * through two statuses it was never in. Every active status is reachable from
 * every other.
 *
 * And it never compares against the word 'reopened'. A status carries
 * `isTerminal`, and LEAVING a terminal status is what a reopen is — so a school
 * that renames Reopened to "Back With Us", or deletes it and moves straight to
 * In Progress, gets the same behaviour without touching this file.
 */

/**
 * Moving off a finished status.
 *
 * Gated more tightly than an ordinary move in the action, because it puts work
 * back on somebody's plate and `reopened_count` is a reported number.
 */
export function isReopenTransition(
  statuses: readonly TicketStatusOption[],
  from: string,
  to: string,
): boolean {
  const a = findStatus(statuses, from);
  const b = findStatus(statuses, to);
  return Boolean(a?.isTerminal) && b !== null && !b.isTerminal;
}

/**
 * Every other status that is still switched on.
 *
 * A disabled status is not offered, but a ticket already sitting on one is not
 * trapped there — `from` is simply excluded from its own list.
 */
export function allowedNextStatuses(
  statuses: readonly TicketStatusOption[],
  from: string,
): TicketStatusOption[] {
  return statuses.filter((s) => s.isActive && s.slug !== from);
}

export function canTransition(
  statuses: readonly TicketStatusOption[],
  from: string,
  to: string,
): boolean {
  if (from === to) return false;
  return allowedNextStatuses(statuses, from).some((s) => s.slug === to);
}

/**
 * Per cent complete, in tens.
 *
 * Set by hand; a status only imposes a FLOOR, so the bar can never read 10% on a
 * finished ticket or 100% on one nobody has picked up. Between those ends the
 * agent's own number always wins, which is the point of having the field at all.
 */
export const PROGRESS_STEPS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100] as const;

export function clampProgress(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, Math.round(value)));
}

/**
 * What progress becomes when a ticket moves to `to` while sitting at `current`.
 *
 * Mirrors `tickets_before_write()` exactly. The trigger is the authority — it
 * runs whoever writes the row — and this exists so the select the clerk is
 * looking at shows the number the trigger is about to store, rather than
 * flickering to a different one after the round trip.
 */
export function progressForStatus(
  statuses: readonly TicketStatusOption[],
  from: string,
  to: string,
  current: number,
): number {
  const now = clampProgress(current);
  const target = findStatus(statuses, to);

  if (target?.isTerminal) return 100;

  // Reopening work that was called finished: 100% is no longer true, but a
  // half-finished number is, and it is a better starting point than zero.
  if (isReopenTransition(statuses, from, to)) return now >= 100 ? 50 : now;

  return Math.max(now, clampProgress(target?.progressFloor ?? 0));
}

/** A finished ticket is complete by definition; the select is read-only there. */
export function progressIsEditable(
  statuses: readonly TicketStatusOption[],
  status: string,
): boolean {
  return !isTerminalStatus(status, statuses);
}

/** A stored 47% has to land on one of the eleven options or the select shows nothing. */
export function nearestProgressStep(value: number): number {
  return Math.round(clampProgress(value) / 10) * 10;
}
