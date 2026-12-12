import { addMonths, addWeeks, addYears, differenceInCalendarDays, format, parseISO } from 'date-fns';

import { MAX_OCCURRENCES } from '@/features/calendar/constants';
import type { HolidayRecurrence } from '@/types/database';

/** One generated date range. `yyyy-MM-dd`, the form every date column takes. */
export interface Occurrence {
  start_date: string;
  end_date: string;
}

/**
 * `Date` → `yyyy-MM-dd` from the LOCAL fields.
 *
 * `toISOString().slice(0, 10)` is the obvious version and it is wrong here: in
 * IST a local midnight serialises to the previous day, so a Founder's Day on
 * the 14th is written to the calendar as the 13th. Every date this module emits
 * goes through here.
 */
const iso = (date: Date): string => format(date, 'yyyy-MM-dd');

/**
 * A rule, expanded into the rows that will actually be written.
 *
 * ── Why every occurrence is measured from the first ─────────────────────────
 * The cheap implementation advances a cursor — add a month to the last one you
 * made. Do that from the 31st of January and the second occurrence clamps to
 * 28 February, the third becomes 28 March, and a monthly meeting has silently
 * walked three days down the month. Offsetting from the ORIGINAL start instead
 * means a clamp affects only the month that needed clamping.
 *
 * The span is preserved, not the end date: a three-day event that repeats
 * yearly is three days long every year.
 *
 * Returns the FIRST occurrence too, because the parent row is occurrence one —
 * there is no template row that is not also a date on the calendar.
 */
export function expandRecurrence(
  startDate: string,
  endDate: string,
  recurrence: HolidayRecurrence,
  until: string | null,
): Occurrence[] {
  const start = parseISO(startDate);
  const end = parseISO(endDate);
  const span = Math.max(0, differenceInCalendarDays(end, start));

  if (recurrence === 'none' || !until) return [{ start_date: iso(start), end_date: iso(end) }];

  const horizon = parseISO(until);
  const step = (index: number): Date => {
    if (recurrence === 'weekly') return addWeeks(start, index);
    if (recurrence === 'monthly') return addMonths(start, index);
    return addYears(start, index);
  };

  const out: Occurrence[] = [];
  for (let index = 0; index < MAX_OCCURRENCES; index += 1) {
    const occurrenceStart = step(index);
    // The horizon bounds the START of the last occurrence. An event that opens
    // on the horizon and runs three days is not truncated — a school that sets
    // "until 31 December" means the last one starts in December, not that
    // December's event is cut short.
    if (occurrenceStart > horizon) break;

    const occurrenceEnd = new Date(occurrenceStart);
    occurrenceEnd.setDate(occurrenceEnd.getDate() + span);
    out.push({ start_date: iso(occurrenceStart), end_date: iso(occurrenceEnd) });
  }

  // A horizon before the first date is a mistake the form should have caught,
  // but a series with no dates at all would be a row nobody can see or delete.
  return out.length > 0 ? out : [{ start_date: iso(start), end_date: iso(end) }];
}

/**
 * How many rows a rule would write, without building them.
 *
 * The form shows this live ("writes 24 dates") so the horizon is understood
 * before the Save, rather than after a hundred rows appear on the grid.
 */
export function countOccurrences(
  startDate: string,
  endDate: string,
  recurrence: HolidayRecurrence,
  until: string | null,
): number {
  if (!startDate || !endDate) return 0;
  try {
    return expandRecurrence(startDate, endDate, recurrence, until).length;
  } catch {
    return 0;
  }
}
