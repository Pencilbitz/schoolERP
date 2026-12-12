import type { DuesRow } from '@/features/fees/student-fee-data';

/**
 * The balance filter on the counter list.
 *
 * A PLAIN module for the same reason `dues-standing.ts` is one: the filter bar
 * paints the choices in the browser and the page applies them on the server,
 * and a function exported from the `'use client'` bar would reach a server
 * component as a client reference it cannot call.
 *
 * The words are the dues register's words on purpose. A clerk who has learnt
 * that "Defaulter" means a passed due date on `/fees/dues` should not find it
 * meaning something else one screen away — so the predicates here are the same
 * predicates, and `standingOf` paints the badge in both places.
 */
export const DUES_VIEWS = [
  { key: 'all', label: 'Any balance' },
  { key: 'due', label: 'With dues' },
  { key: 'defaulters', label: 'Defaulters' },
  { key: 'cleared', label: 'Cleared' },
] as const;

export type DuesView = (typeof DUES_VIEWS)[number]['key'];

export function asDuesView(raw: string | undefined): DuesView {
  return DUES_VIEWS.find((view) => view.key === raw)?.key ?? 'all';
}

export function duesViewLabel(view: DuesView): string {
  return DUES_VIEWS.find((entry) => entry.key === view)!.label;
}

/**
 * Balances are only known for a class the page has loaded dues for, so a
 * student with no row is dropped from every narrowing view rather than kept.
 * Keeping them would put children of unknown standing in a list captioned
 * "Defaulters", which is a claim about a family the screen cannot support.
 */
export function keepsDues(view: DuesView, row: DuesRow | undefined): boolean {
  if (view === 'all') return true;
  if (!row) return false;
  switch (view) {
    case 'due':
      return row.outstanding > 0;
    case 'defaulters':
      return row.overdue > 0;
    case 'cleared':
      /*
       * `unpriced` is excluded, and deliberately — the same reason `standingOf`
       * tests it first and calls it "Not priced" rather than "Cleared". A child
       * no fee structure reaches has zero charged and zero received, which
       * arithmetic reads as settled and an office reads as a mistake. Listing
       * them under Cleared tells a bursar their class is collected when nobody
       * has billed part of it.
       *
       * It went unnoticed while the filter was a dropdown: choosing Cleared
       * showed a longer list, and nothing said how long it should have been.
       * The count beside the chip is what made it visible.
       */
      return !row.unpriced && row.outstanding <= 0;
  }
}
