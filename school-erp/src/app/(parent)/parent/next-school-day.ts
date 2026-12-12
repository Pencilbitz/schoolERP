import type { HolidayRow } from '@/types/database';
import type { Weekday } from '@/types/database';

/**
 * When the school next opens.
 *
 * ── The two things that close a school ─────────────────────────────────────
 * A **week off** (`working_days.is_working`, which is per-school — a great many
 * schools here work Saturdays) and a **school-wide closure** on the calendar.
 * The second is `closes_school`, NOT `holiday_type`: since 0322 the type is a
 * label and a colour, so a sports day or a parent-teacher meeting is on the
 * calendar with the register still running. Reading the type would have shut the
 * school for its own open day.
 *
 * `is_school_wide` is the other half of that test — an entry naming one class is
 * a closure for that class and not for the building — and it is maintained by
 * trigger, so this never has to join `holiday_classes` to ask.
 *
 * ── Dates as strings ───────────────────────────────────────────────────────
 * Every date here is `YYYY-MM-DD` in the school's own day, and the arithmetic
 * is done through `Date.UTC` rather than the local constructor. A `new
 * Date('2026-09-12')` is midnight UTC, which in IST is already the 12th at
 * half past five in the morning — and `toISOString()` on a local-midnight date
 * hands back YESTERDAY. Building and reading in UTC keeps the string that goes
 * in the same as the string that comes out.
 */
export interface SchoolDay {
  /** `YYYY-MM-DD`. */
  date: string;
  /** "Tomorrow", "Monday", "22 Sep 2026" — what to print. */
  label: string;
}

const WEEKDAY_NAME = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function addDays(date: string, days: number): string {
  const [y, m, d] = date.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

function weekdayOf(date: string): Weekday {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay() as Weekday;
}

export function nextSchoolDay(
  today: string,
  holidays: HolidayRow[],
  /**
   * The seven-day pattern. EMPTY is a real case — `working_days` is gated on a
   * staff page key in some tenants, so a family's own read can come back with
   * nothing — and the fallback is the same default `is_working_day()` uses:
   * Sunday off, everything else on. Guessing the common pattern is better than
   * showing nothing, and it is only ever a label.
   */
  workingDays: { weekday: Weekday; is_working: boolean }[],
): SchoolDay | null {
  const working = new Map(workingDays.map((row) => [row.weekday, row.is_working]));
  const isWorkingWeekday = (weekday: Weekday) => working.get(weekday) ?? weekday !== 0;

  const closures = holidays.filter((row) => row.closes_school && row.is_school_wide);
  const isClosed = (date: string) =>
    closures.some((row) => row.start_date <= date && date <= row.end_date);

  /* A fortnight is the horizon, not a year: past that the answer is either a
     long vacation the calendar already names on its own page, or a school with
     no working days configured at all. Either way a wrong confident date is
     worse than no card. */
  for (let ahead = 1; ahead <= 14; ahead += 1) {
    const date = addDays(today, ahead);
    if (!isWorkingWeekday(weekdayOf(date))) continue;
    if (isClosed(date)) continue;

    return {
      date,
      label:
        ahead === 1
          ? 'Tomorrow'
          : ahead <= 7
            ? WEEKDAY_NAME[weekdayOf(date)]
            : new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
                day: 'numeric',
                month: 'short',
                timeZone: 'UTC',
              }),
    };
  }

  return null;
}
