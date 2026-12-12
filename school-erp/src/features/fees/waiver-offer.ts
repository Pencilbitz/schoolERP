import type { PayableLine } from '@/features/fees/collect-fee-dialog';

/**
 * Which half of a line a write-off is aimed at.
 *
 * A fee waiver reduces what was demanded; a fine waiver forgives the penalty
 * standing beside it and never touches the fee. They are the same act against
 * two different figures, which is why one dialog serves both.
 */
export type WaiverKind = 'fee' | 'fine';

/** The most this line could have written off under this kind. */
export function waiverCeiling(line: PayableLine, kind: WaiverKind): number {
  return kind === 'fine' ? (line.fine ?? 0) : line.outstanding;
}

/**
 * The lines a write-off of this kind can actually act on.
 *
 * A settled line, and a line carrying no fine, are not lines the dialog can do
 * anything with — the alternative is a list of instalments that all refuse on
 * submit. An adhoc charge is excluded for the reason `waiver-request-dialog`
 * gives at length: `fee_waivers` points at a head and an instalment and a
 * charge has neither, so a waiver offered against one would look like it worked
 * and change nothing. It is withdrawn from its own register instead.
 *
 * ── Why this is not inside the dialog ──────────────────────────────────────
 * The dialog renders no trigger when nothing is offered — "nothing to act on is
 * not an empty dialog, it is no button at all" — which is right, and leaves the
 * page around it laying out a heading and an explanation for a button that will
 * not appear. The fee card asks the same question before it draws the row, so
 * the rule is here, in a plain module both can read. A predicate written twice
 * is one that can be widened in one place and not the other, and this one
 * decides whether a school is offered a way to give money away.
 */
export function waiverOffers(lines: PayableLine[], kind: WaiverKind): PayableLine[] {
  return lines.filter((line) => waiverCeiling(line, kind) > 0 && !line.adhocChargeId);
}
