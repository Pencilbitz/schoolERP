import { attendanceCredit } from '@/features/attendance/status-types';
import type { AttendanceStatus } from '@/types/database';

/**
 * How one day's mark is said, coloured and badged — written once because the
 * calendar cell says it in colour on the client and the day list says it in
 * words on the server, and a green square over a badge reading "Absent" is the
 * kind of contradiction a parent rings the office about.
 *
 * A plain module with no directive: both a server component and a client one
 * may import it, and nothing here crosses the boundary as a value.
 */

/**
 * Every value `attendance.status` can hold, in the order the month is read.
 *
 * This is 0008's CHECK constraint written down in TypeScript —
 * `check (status in ('present','absent','late','leave','holiday'))` — and it is
 * the whole vocabulary. Two things it deliberately does NOT contain:
 *
 *  * **A half day.** Not a status of its own. Since 0630 a school may mark a
 *    child with one of its own statuses worth half a day ("Half Day, counts as
 *    present, 50%"); the row's status is still `present` and its `day_value`
 *    says 0.5. `isHalfDay` and `attendanceFigures` below read it. (A short
 *    Saturday — `working_days.is_half_day` — is a different thing: a property
 *    of the school's week, not of a child's mark.)
 *  * **An unmarked day.** A day the teacher never filled has no row at all, so
 *    it is the absence of a status rather than a sixth status. `MonthCalendar`
 *    says that in words ("the class teacher has not filled the register").
 *
 * Exported so that anything reading this register — this page, the home card,
 * or a second client such as the phone app — classifies a day against one
 * written-down list instead of pattern-matching the stored word. Matching on
 * the first letter is what made the Flutter app read `late` as leave: 'l'
 * matches 'leave' first, so every late morning was reported to the family as
 * approved leave and left out of the attendance figure.
 */
export const ATTENDANCE_STATUSES = ['present', 'late', 'leave', 'absent', 'holiday'] as const;

/**
 * Was the child IN CLASS that day — the numerator of every attendance figure
 * the portal quotes.
 *
 * **A late day counts as present.** She was in the room; she arrived after the
 * register was called. The school records that separately because arriving late
 * is worth telling a family about, not because it is a form of absence — and
 * the Late tile on this page is where it gets told. Counting it as anything
 * else would mean a child marked late on ten of a hundred days is reported as
 * having missed ten days she attended.
 *
 * Leave does NOT count. Approved leave is not attendance, and the page says so
 * in `STATUS_MEANING`; it is excluded from the numerator and kept in the
 * denominator, which is the school's own arithmetic.
 */
export function countsAsPresent(status: AttendanceStatus): boolean {
  return status === 'present' || status === 'late';
}

/**
 * Was the day one this child's attendance is measured over — the denominator.
 *
 * Every marked status except `holiday`. A holiday is a day with nothing to
 * attend, so it belongs in neither half of the fraction: counting it in the
 * denominator would drag every school's percentage down by its own calendar,
 * and counting it in the numerator would credit a child for the Diwali week.
 */
export function countsAsWorkingDay(status: AttendanceStatus): boolean {
  return status !== 'holiday';
}

/**
 * How much of the day she was in class: 1, a half, or nothing (0630).
 *
 * `countsAsPresent` decides WHETHER the day counts towards attendance; this
 * says how MUCH, because a status the school set at half a day is half a day
 * attended. The same rule as every school-side report (`attendanceCredit`).
 */
export function dayAttended(row: { status: AttendanceStatus; day_value?: number | null }): number {
  return attendanceCredit(row.status, row.day_value);
}

/** A present (or late) day the school recorded as only half attended — 0630. */
export function isHalfDay(row: { status: AttendanceStatus | null; day_value?: number | null }): boolean {
  return (
    row.status !== null &&
    countsAsPresent(row.status) &&
    row.day_value !== null &&
    row.day_value !== undefined &&
    Number(row.day_value) < 1
  );
}

/**
 * The attendance percentage, from a window of marked days.
 *
 * One function rather than the same two sums re-derived per tile, per month
 * bucket and per surface — the figure a school acts on (this portal warns below
 * 75%) must not depend on which screen worked it out.
 *
 * Null, never 0%, when nothing in the window was marked: an empty register is
 * not a child who attended nothing.
 */
export function attendanceFigures(
  rows: readonly { status: AttendanceStatus; day_value?: number | null }[],
): {
  /** Days in class — a half day counting half (0630), so this may end in .5. */
  attended: number;
  working: number;
  percent: number | null;
} {
  const attended = rows.reduce((sum, row) => sum + dayAttended(row), 0);
  const working = rows.filter((row) => countsAsWorkingDay(row.status)).length;
  return {
    attended,
    working,
    percent: working > 0 ? Math.round((attended / working) * 100) : null,
  };
}

export const STATUS_VARIANT: Record<
  AttendanceStatus,
  'success' | 'warning' | 'outline' | 'info' | 'destructive'
> = {
  present: 'success',
  late: 'warning',
  leave: 'info',
  holiday: 'outline',
  absent: 'destructive',
};

export const STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: 'Present',
  late: 'Late',
  leave: 'On leave',
  holiday: 'Holiday',
  absent: 'Absent',
};

/**
 * What the mark MEANS, in the words a parent would use.
 *
 * The label alone is a register's vocabulary — "On leave" and "Absent" look
 * like the same thing to a family until somebody says which one the school
 * agreed to. The calendar prints this under the date it was tapped.
 */
export const STATUS_MEANING: Record<AttendanceStatus, string> = {
  present: 'In class for the day.',
  late: 'In class, but arrived after the register was called.',
  leave: 'Away with the school’s permission — this is not counted against attendance.',
  holiday: 'The school was closed. Nothing to attend.',
  absent: 'Not in class, and no leave was approved for the day.',
};

/**
 * A half day said to a family (0630): the badge gains " · half day" and this
 * replaces the status's own meaning, because "In class for the day" is exactly
 * what a half day was not.
 */
export const HALF_DAY_MEANING =
  'In class for part of the day — the school counts it as half a day attended.';

/** The calendar cell's own fill — same status colours the rest of the app uses. */
export const STATUS_CELL: Record<AttendanceStatus, string> = {
  present: 'bg-success-subtle text-success-strong',
  late: 'bg-warning-subtle text-warning-foreground',
  leave: 'bg-info-subtle text-info-strong',
  holiday: 'bg-muted text-muted-foreground',
  absent: 'bg-destructive/10 text-destructive',
};

export const STATUS_DOT: Record<AttendanceStatus, string> = {
  present: 'bg-success-strong',
  late: 'bg-warning-strong',
  leave: 'bg-info',
  holiday: 'bg-muted-foreground/50',
  absent: 'bg-destructive',
};

/** Same fill as a declared holiday — a week off is a day with nothing to attend either. */
export const WEEK_OFF_CELL = 'bg-muted text-muted-foreground';
