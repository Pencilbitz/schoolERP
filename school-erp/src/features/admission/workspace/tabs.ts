/**
 * The tabs of an admission record, in the order they are drawn.
 *
 * ── Why this is its own module ─────────────────────────────────────────────
 * The record page has to check a `?tab=` against this list before handing it
 * to the workspace, and the workspace is a client component. A plain `const`
 * exported from a `'use client'` module does not cross back: the server sees a
 * client REFERENCE, not an array, so `ENQUIRY_TABS.includes(tab)` compiles,
 * type-checks, and throws "includes is not a function" the moment a record is
 * opened. Only functions survive that boundary, and only in the other
 * direction.
 *
 * So the list lives in a module with no directive on it, which both sides may
 * import — the same arrangement `readiness.ts` has with the setup workspace.
 */
export const ENQUIRY_TABS = [
  'record',
  'documents',
  'fees',
  'evaluation',
  'followups',
  'messages',
  'history',
] as const;

export type EnquiryTabKey = (typeof ENQUIRY_TABS)[number];

/**
 * The tab a link asked for, or the record.
 *
 * An unknown value falls back rather than 404ing: it arrives from links and
 * bookmarks, and landing on the record is the right answer to "that tab is not
 * called that any more".
 */
export function enquiryTabFrom(value: string | undefined): EnquiryTabKey {
  return ENQUIRY_TABS.includes(value as EnquiryTabKey) ? (value as EnquiryTabKey) : 'record';
}
