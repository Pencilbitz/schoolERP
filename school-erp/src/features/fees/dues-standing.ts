import type { DuesRow } from '@/features/fees/student-fee-data';

/**
 * Where a family stands, in one word.
 *
 * A PLAIN module because both halves need it: the table paints the badge in the
 * browser and the CSV export writes the same word on the server, and a function
 * exported from the `'use client'` table would reach a server component as a
 * client reference it cannot call. Same reasoning as `sms-template.ts`.
 *
 * Five states rather than a number, because the number is already in the row
 * and a clerk scanning forty lines is looking for the two that need a phone
 * call. "Defaulter" is reserved for a passed due date — a family with a term's
 * fee outstanding two weeks before it falls due has not defaulted on anything,
 * and calling them one is how a school loses a parent's goodwill over its own
 * software's vocabulary.
 *
 * `unpriced` is checked first and deliberately: a child no fee structure
 * reaches has zero charged and zero received, which arithmetic calls Cleared
 * and an office would call a mistake.
 */
export type Standing = {
  label: string;
  variant: 'secondary' | 'destructive' | 'warning' | 'info' | 'success';
};

export function standingOf(row: DuesRow): Standing {
  if (row.unpriced) return { label: 'Not priced', variant: 'secondary' };
  if (row.overdue > 0) return { label: 'Defaulter', variant: 'destructive' };
  if (row.outstanding > 0) return { label: 'Due', variant: 'warning' };
  if (row.outstanding < 0) return { label: 'In credit', variant: 'info' };
  return { label: 'Cleared', variant: 'success' };
}
