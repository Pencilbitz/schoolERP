import { format, formatDistanceToNowStrict, isValid, parseISO } from 'date-fns';

// The alias, not a relative path: the unit-test loader resolves '@/…' and would
// not find an extensionless './school-time' under Node's ESM resolver.
import { onSchoolClock } from '@/lib/school-time';

/** yyyy-MM-dd — the wire format for every `date` column. */
export const ISO_DATE = 'yyyy-MM-dd';

export function toISODate(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  const date = typeof value === 'string' ? parseISO(value) : value;
  return isValid(date) ? format(date, ISO_DATE) : null;
}

/**
 * Does this wire value name an INSTANT — a moment that happened, carrying the
 * zone it is quoted in — or is it already a wall clock?
 *
 * Three shapes arrive at `formatDate`, and only one of them may be moved:
 *
 *  - '2026-04-15'                    a `date` column. A calendar date, no
 *                                    instant at all. Must be printed exactly as
 *                                    written, in any runtime zone.
 *  - '2026-04-15T10:30:00'           a `timestamp without time zone`. Already
 *                                    somebody's wall clock; shifting it would
 *                                    invent an offset nobody recorded.
 *  - '2026-04-15T10:30:00+00:00'     a `timestamptz`, which is what every
 *    '2026-04-15T10:30:00Z'          `sent_at`, `paid_on`, `created_at` is.
 *    '2026-04-15 10:30:00+00'        THIS is the one that has to be re-pointed
 *                                    onto the school's clock before it is read.
 *
 * The time component is part of the match on purpose. A regex that looked only
 * for a trailing `[+-]HH(:MM)?` matches the '-15' at the end of a bare
 * '2026-04-15', and would have shifted every plain date in the system by five
 * and a half hours — which on a `dd MMM yyyy` pattern is invisible until it
 * lands on a date near midnight and moves the day.
 */
const ZONED_INSTANT = /[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:Z|[+-]\d{2}(?::?\d{2})?)$/i;

/**
 * A date or a timestamp, on the school's calendar.
 *
 * `pattern` is a date-fns pattern, and callers pass their own — including the
 * school's configured `date_format`. See `onSchoolClock` in `lib/school-time.ts`
 * for why a zoned instant is moved rather than read through `Intl`, and for the
 * parent-portal defect that made it necessary: the same `sent_at` row printed
 * "8:52 AM" on a developer's machine and "3:22 AM" on Vercel, and a notice sent
 * after 18:30 IST was dated to the previous day there.
 */
export function formatDate(value: string | null | undefined, pattern = 'dd MMM yyyy'): string {
  if (!value) return '—';
  const parsed = parseISO(value);
  if (!isValid(parsed)) return '—';
  const date = ZONED_INSTANT.test(value) ? onSchoolClock(parsed) : parsed;
  return format(date, pattern);
}

export function formatDateTime(value: string | null | undefined): string {
  return formatDate(value, 'dd MMM yyyy, h:mm a');
}

/*
 * Deliberately NOT put on the school's clock.
 *
 * "two hours ago" is the distance between two instants, and a distance has no
 * timezone — it is the same number in Chennai and in Reykjavik. Shifting the
 * instant here would move it away from `now` and make every relative age five
 * and a half hours wrong, which is the mirror of the bug `formatDate` has.
 */
export function formatRelative(value: string | null | undefined): string {
  if (!value) return '—';
  const date = parseISO(value);
  return isValid(date) ? `${formatDistanceToNowStrict(date)} ago` : '—';
}

const currencyFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 2,
});

/**
 * Zero, with no sign on it.
 *
 * ── The defect ────────────────────────────────────────────────────────────
 * `Intl` keeps the sign of NEGATIVE ZERO: `format(-0)` is "-₹0.00", and so is
 * `format(-0.004)` once two decimal places have swallowed the rest of it. Both
 * arrive here honestly — a balance is `billed - paid`, a variance is
 * `actual - budget`, and `0 - 0` is -0 the moment either side is multiplied by
 * -1 on the way (a reversal, a credit note, a write-off row flipped for
 * display). What a family then reads on a settled bill is "-₹0.00", which in a
 * money column means a credit the school owes them.
 *
 * `-0 === 0` is true in JavaScript, so the comparison below catches both and
 * returns the positive zero literal; every other value, negative ones
 * included, passes through untouched. A real negative figure must keep its
 * minus — that is a refund or an advance, and hiding it would be the worse bug.
 */
function unsignedZero(amount: number | null | undefined): number {
  const value = amount ?? 0;
  return value === 0 ? 0 : value;
}

export function formatCurrency(amount: number | null | undefined): string {
  return currencyFormatter.format(unsignedZero(amount));
}

/**
 * The same rupees, without the paise when there are none — "₹7,800", not
 * "₹7,800.00".
 *
 * ── Why this is a second formatter and not a wider first one ───────────────
 * `formatCurrency` sets only `maximumFractionDigits`, and INR's own default for
 * the minimum is 2, so every figure it returns carries ".00". That is CORRECT on
 * a receipt, a challan and a ledger row — printed paper states paise, and the
 * counter's arithmetic is checked against it — and 190-odd files rely on it.
 * Widening it would change what the school's documents say.
 *
 * What it is wrong for is a summary read at a glance on a phone. ".00" is three
 * characters of noise on every figure, and in a narrow column it is the three
 * characters that push "₹12,34,560.00" past the width it has and clip it — a
 * truncated amount of money being the one thing a fee screen must never render.
 *
 * So: paper and ledgers keep `formatCurrency`; headline figures, menu captions
 * and summary tiles use this. Paise still print when a figure actually has them,
 * because a rounded ₹1,234.50 would be a different number.
 */
const rupeeFormatterWhole = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/*
  Paise are all-or-nothing.

  One formatter with `minimumFractionDigits: 0, maximumFractionDigits: 2` was
  rendering ₹10,903.20 as "₹10,903.2" — a single decimal place, which is not
  how money is written anywhere, and which made a column of invoice totals look
  like a column of typos. So a figure with paise takes BOTH digits and a figure
  without takes neither.
*/
const rupeeFormatterPaise = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function formatRupees(amount: number | null | undefined): string {
  const value = amount ?? 0;
  // Rounded first: 10903.199999 is 10903.20 to a reader, and the formatter's
  // own rounding would otherwise print paise the test below said were absent.
  // Unsigned second, and in that order: a residue of -0.004 only becomes -0
  // once it has been rounded, and the whole formatter prints that as "-₹0".
  const rounded = unsignedZero(Math.round(value * 100) / 100);
  return Number.isInteger(rounded)
    ? rupeeFormatterWhole.format(rounded)
    : rupeeFormatterPaise.format(rounded);
}

export function formatNumber(value: number | null | undefined): string {
  // Same sign guard as the money formatters: "-0" on a count or a difference
  // reads as a mistake in the figure rather than as the zero it is.
  return new Intl.NumberFormat('en-IN').format(unsignedZero(value));
}

export function fullName(
  first: string | null | undefined,
  last?: string | null,
): string {
  return [first, last].filter(Boolean).join(' ').trim() || '—';
}

// Kept dependency-free in their own module so a light page can import them
// without date-fns — see `lib/name-format.ts`.
export { initials, titleCase } from '@/lib/name-format';

/** Age in whole years, used by the admission form's "age as on" field. */
export function ageInYears(dob: string | null | undefined, asOf = new Date()): number | null {
  if (!dob) return null;
  const birth = parseISO(dob);
  if (!isValid(birth)) return null;
  let age = asOf.getFullYear() - birth.getFullYear();
  const monthDiff = asOf.getMonth() - birth.getMonth();
  if (monthDiff < 0 || (monthDiff === 0 && asOf.getDate() < birth.getDate())) age -= 1;
  return age >= 0 ? age : null;
}

/**
 * Indian-numbering amount in words, for printed fee receipts.
 * 1500 -> "One Thousand Five Hundred Rupees Only"
 */
export function amountInWords(amount: number): string {
  const n = Math.round(amount);
  if (n === 0) return 'Zero Rupees Only';
  if (n < 0) return `Minus ${amountInWords(-n)}`;

  const ones = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
    'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
    'Seventeen', 'Eighteen', 'Nineteen',
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  const twoDigits = (v: number): string =>
    v < 20 ? ones[v] : `${tens[Math.floor(v / 10)]}${v % 10 ? ` ${ones[v % 10]}` : ''}`;

  const threeDigits = (v: number): string => {
    const hundreds = Math.floor(v / 100);
    const rest = v % 100;
    return [hundreds ? `${ones[hundreds]} Hundred` : '', rest ? twoDigits(rest) : '']
      .filter(Boolean)
      .join(' ');
  };

  const crore = Math.floor(n / 10_000_000);
  const lakh = Math.floor((n % 10_000_000) / 100_000);
  const thousand = Math.floor((n % 100_000) / 1_000);
  const hundred = n % 1_000;

  const parts = [
    crore ? `${twoDigits(crore)} Crore` : '',
    lakh ? `${twoDigits(lakh)} Lakh` : '',
    thousand ? `${twoDigits(thousand)} Thousand` : '',
    hundred ? threeDigits(hundred) : '',
  ].filter(Boolean);

  return `${parts.join(' ')} Rupees Only`;
}

/** Stable, URL- and email-safe slug used for synthesized staff logins. */
export function slugify(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}
