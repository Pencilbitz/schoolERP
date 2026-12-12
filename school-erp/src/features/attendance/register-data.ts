import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import type { AttendanceStatus } from '@/types/database';
import { attendanceCredit } from '@/features/attendance/status-types';

import { applyStudentOrder } from '@/lib/students/order';
/**
 * The monthly register, and what it is honest to compute from it.
 *
 * ── The arithmetic, stated once ────────────────────────────────────────────
 * A percentage is the number every parent reads and nobody defines, so it is
 * defined here and printed on the screen:
 *
 *   attended = present + late          — a child marked late was in the room
 *   working  = present + late + absent + leave
 *   %        = attended / working
 *
 * Since 0630 `attended` is a sum of credit, not a count: a day marked with a
 * 50% status (Half Day) is one working day and half an attended one. The P and
 * L columns stay counts, because they have to agree with the grid of cells.
 *
 * Days marked `holiday` are excluded from both. Leave counts against the
 * percentage but is reported in its own column, because "away with permission"
 * and "did not turn up" are different conversations with a parent even though
 * they are the same figure in the total.
 *
 * ── Why a working day is a day that was MARKED ─────────────────────────────
 * There is no school calendar of teaching days that attendance is checked
 * against. Counting every date in the month would make a Sunday an absence and
 * turn a school that closed for a fortnight into a room full of defaulters.
 *
 * So a working day is a date on which this class-section actually has non-
 * holiday marks. It follows the register rather than an ideal calendar, which
 * means a day nobody marked is a day nobody is punished for — the right way
 * round for a figure that decides whether a child sits an exam.
 *
 * ── Why joiners are not counted absent for the term before they arrived ────
 * The obvious implementation gives every student the class's working-day count.
 * A child admitted in November then reads as 8% for the year, and the report
 * says the school has a catastrophe rather than a joiner. Each student's
 * working days therefore start at their date of admission when one is recorded.
 */

export type MarkCode = 'P' | 'A' | 'L' | 'V' | 'H';

const CODE: Record<AttendanceStatus, MarkCode> = {
  present: 'P',
  absent: 'A',
  late: 'L',
  leave: 'V',
  holiday: 'H',
};

export const MARK_LABEL: Record<MarkCode, string> = {
  P: 'Present',
  A: 'Absent',
  L: 'Late',
  V: 'Leave',
  H: 'Holiday',
};

/**
 * One column of the grid.
 *
 * Weekdays are resolved on the server, because the range is a run of school
 * dates in IST and a browser in another timezone deciding for itself which of
 * them is a Sunday shades the wrong column.
 */
export interface RegisterDay {
  /** `2026-08-12` — the key everything else on the row is stored under. */
  date: string;
  /** Day of the month, which is all the column is wide enough to print. */
  day: number;
  /** Single letter — S M T W T F S. */
  weekday: string;
  isSunday: boolean;
  isToday: boolean;
  /** Marked, non-holiday: a day this class-section actually ran. */
  isWorking: boolean;
  isHoliday: boolean;
  /** True on the 1st, so a range crossing a month can be ruled. */
  startsMonth: boolean;
  /** `Aug` — printed above the 1st of each month a multi-month range covers. */
  monthLabel: string;
}

export interface RegisterStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  rollNo: number | null;
  /** Keyed by ISO date. Absent from the map means nothing was marked. */
  marks: Record<string, MarkCode>;
  present: number;
  late: number;
  absent: number;
  leave: number;
  /**
   * Days attended — present and late, a half day counting half (0630). Equal
   * to present + late on a register with no half days. The percentage's
   * numerator; `present` and `late` stay counts so they match the grid.
   */
  attended: number;
  /** Days this student could have attended — never before they joined. */
  working: number;
  /** Null when they had no working days at all, which is not zero per cent. */
  percent: number | null;
  /** Admitted inside the range, so their count differs from the class's. */
  joinedMidMonth: boolean;
}

export interface MonthlyRegister {
  /** The resolved range — what was READ, which is not always what was asked. */
  from: string;
  to: string;
  /** `1 – 31 August 2026`, or `12 Aug – 3 Sep 2026` across a boundary. */
  rangeLabel: string;
  /** The month `from` falls in, so the presets and the filename have one. */
  month: string;
  monthLabel: string;
  /** Set when the request was longer than `MAX_SPAN_DAYS` and was clamped. */
  clampedFrom: string | null;
  className: string | null;
  section: string | null;
  /** Every date in the range, so the grid has a stable width. */
  days: RegisterDay[];
  /** The dates this class-section was actually marked, non-holiday. */
  workingDays: string[];
  holidays: string[];
  students: RegisterStudent[];
  totals: {
    present: number;
    absent: number;
    late: number;
    leave: number;
    /** Present + late, a half day counting half (0630). */
    attended: number;
    percent: number | null;
  };
}

/**
 * How many columns a grid can carry before it stops being one.
 *
 * A term is roughly this. Beyond it the header is unreadable at any zoom and
 * the browser is laying out tens of thousands of cells to no purpose; a reader
 * who wants a year wants the summary report, not the register.
 */
export const MAX_SPAN_DAYS = 92;

const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

function daysInMonth(month: string): number {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

function monthLabel(month: string): string {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString('en-IN', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The month a register opens on, in the school's own timezone. */
export function currentMonth(): string {
  return schoolToday().slice(0, 7);
}

/** `2026-08` → `2026-08-01` … `2026-08-31`. The preset behind every month. */
export function monthRange(month: string): { from: string; to: string } {
  return {
    from: `${month}-01`,
    to: `${month}-${String(daysInMonth(month)).padStart(2, '0')}`,
  };
}

/** `2026-08` + 1 → `2026-09`. Rolls the year for itself. */
export function shiftMonth(month: string, by: number): string {
  const [year, mon] = month.split('-').map(Number);
  const at = new Date(Date.UTC(year, mon - 1 + by, 1));
  return `${at.getUTCFullYear()}-${String(at.getUTCMonth() + 1).padStart(2, '0')}`;
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function addDays(date: string, by: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
}

function spanDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

/**
 * `1 – 31 August 2026`, or `12 Aug – 3 Sep 2026` across a boundary.
 *
 * The year is printed once, at the end, because a register header that repeats
 * it twice reads as two different years at a glance.
 */
function rangeLabel(from: string, to: string): string {
  const fmt = (date: string, pattern: Intl.DateTimeFormatOptions) =>
    new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', { ...pattern, timeZone: 'UTC' });

  if (from === to) return fmt(from, { day: 'numeric', month: 'long', year: 'numeric' });

  const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  if (sameMonth) {
    return `${fmt(from, { day: 'numeric' })} – ${fmt(to, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  }

  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${fmt(from, { day: 'numeric', month: 'short', ...(sameYear ? {} : { year: 'numeric' }) })} – ${fmt(
    to,
    { day: 'numeric', month: 'short', year: 'numeric' },
  )}`;
}

/**
 * What was actually asked for, made safe to query and to draw.
 *
 * Every branch here is a thing a URL can genuinely say: a missing date, a
 * `to` before its `from` (two date inputs and a moment's inattention), a range
 * a term long. None of them should be an error page — a register that refuses
 * to render is worse than one that says which range it settled on, which is
 * why the resolved pair goes back onto the screen.
 */
export function resolveRange(
  requestedFrom?: string | null,
  requestedTo?: string | null,
  requestedMonth?: string | null,
): { from: string; to: string; clampedFrom: string | null } {
  const month = /^\d{4}-\d{2}$/.test(requestedMonth ?? '') ? requestedMonth! : null;
  const fallback = monthRange(month ?? currentMonth());

  let from = ISO.test(requestedFrom ?? '') ? requestedFrom! : fallback.from;
  let to = ISO.test(requestedTo ?? '') ? requestedTo! : fallback.to;
  if (from > to) [from, to] = [to, from];

  // Clamp from the FAR end: somebody who asked for a year and got a term wants
  // the recent end of it, not January.
  const asked = from;
  if (spanDays(from, to) > MAX_SPAN_DAYS) from = addDays(to, -(MAX_SPAN_DAYS - 1));

  return { from, to, clampedFrom: from === asked ? null : asked };
}

export async function loadMonthlyRegister(
  className: string | null,
  section: string | null,
  requestedFrom?: string | null,
  requestedTo?: string | null,
  requestedMonth?: string | null,
): Promise<MonthlyRegister> {
  await requirePage('attendance');
  const supabase = await createClient();
  /**
   * The register belongs to a year, and so does everything it is built from.
   *
   * `class_name` is a STRING on both tables, not a foreign key into `classes`,
   * so "UKG" names a different set of children in each year the school has run
   * a UKG. Without this filter the grid was the union of every year's UKG: on
   * the demo tenant, three 2026-27 children and one enrolled for 2027-28 in one
   * register, whichever year the sidebar said. `promoted` does not catch it
   * either — a child enrolled directly into next year is not a promotion copy
   * and carries `promoted = false` like everybody else.
   */
  const sessionId = (await getAcademicYear()).selected?.id ?? null;

  const { from: first, to: last, clampedFrom } = resolveRange(
    requestedFrom,
    requestedTo,
    requestedMonth,
  );
  const month = first.slice(0, 7);
  const today = schoolToday();

  const dates = Array.from({ length: spanDays(first, last) }, (_, index) => addDays(first, index));

  const describe = (date: string, working: Set<string>, holidays: Set<string>): RegisterDay => {
    const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
    return {
      date,
      day: Number(date.slice(8, 10)),
      weekday: WEEKDAY_LETTER[weekday],
      isSunday: weekday === 0,
      isToday: date === today,
      isWorking: working.has(date),
      isHoliday: holidays.has(date),
      startsMonth: date.slice(8, 10) === '01',
      monthLabel: new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
        month: 'short',
        timeZone: 'UTC',
      }),
    };
  };

  const none = new Set<string>();

  const empty: MonthlyRegister = {
    from: first,
    to: last,
    rangeLabel: rangeLabel(first, last),
    month,
    monthLabel: monthLabel(month),
    clampedFrom,
    className,
    section,
    days: dates.map((date) => describe(date, none, none)),
    workingDays: [],
    holidays: [],
    students: [],
    totals: { present: 0, absent: 0, late: 0, leave: 0, attended: 0, percent: null },
  };

  if (!className) return empty;

  let roll = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, roll_no, date_of_admission')
    .eq('class_name', className)
    .eq('status', 'active');
  if (section) roll = roll.eq('section', section);
  if (sessionId) roll = roll.eq('academic_session_id', sessionId);

  let marked = supabase
    .from('attendance')
    .select('student_id, date, status, day_value')
    .eq('class_name', className)
    .gte('date', first)
    .lte('date', last);
  if (section) marked = marked.eq('section', section);
  if (sessionId) marked = marked.eq('academic_session_id', sessionId);

  const [{ data: students }, { data: rows }] = await Promise.all([
    applyStudentOrder(roll),
    marked,
  ]);

  if (!students || students.length === 0) return empty;

  /* ---- Which days the class actually ran -------------------------------- */
  const holidaySet = new Set<string>();
  const workingSet = new Set<string>();

  for (const row of rows ?? []) {
    if (row.status === 'holiday') holidaySet.add(row.date);
    else workingSet.add(row.date);
  }
  // A day with both a holiday mark and real marks is a working day: somebody
  // was taught, whatever the calendar said.
  for (const date of workingSet) holidaySet.delete(date);

  const workingDays = [...workingSet].sort();

  /* ---- Per student ------------------------------------------------------ */
  const byStudent = new Map<string, Map<string, MarkCode>>();
  /** What each marked day was worth as attendance — 1, or 0.5 for a half day (0630). */
  const creditByStudent = new Map<string, Map<string, number>>();
  for (const row of rows ?? []) {
    const marks = byStudent.get(row.student_id) ?? new Map<string, MarkCode>();
    marks.set(row.date, CODE[row.status as AttendanceStatus] ?? 'A');
    byStudent.set(row.student_id, marks);

    const credit = creditByStudent.get(row.student_id) ?? new Map<string, number>();
    credit.set(row.date, attendanceCredit(row.status, row.day_value));
    creditByStudent.set(row.student_id, credit);
  }

  const register: RegisterStudent[] = students.map((student) => {
    const marks = byStudent.get(student.id) ?? new Map<string, MarkCode>();
    const credit = creditByStudent.get(student.id) ?? new Map<string, number>();

    // A student's own working days begin the day they were admitted. Without
    // this a November joiner reads as a year-long defaulter.
    const joinedOn = student.date_of_admission;
    const joinedInside = Boolean(joinedOn && joinedOn >= first && joinedOn <= last);
    const startsFrom = joinedOn && joinedOn > first ? joinedOn : first;

    const mine = workingDays.filter((date) => date >= startsFrom);

    let present = 0;
    let late = 0;
    let absent = 0;
    let leave = 0;
    let attended = 0;

    for (const date of mine) {
      switch (marks.get(date)) {
        case 'P':
          present += 1;
          attended += credit.get(date) ?? 1;
          break;
        case 'L':
          late += 1;
          attended += credit.get(date) ?? 1;
          break;
        case 'V':
          leave += 1;
          break;
        case 'A':
          absent += 1;
          break;
        default:
          // Marked for the class but not for this child — treat as unmarked
          // rather than absent. Inventing an absence is how a register becomes
          // something a parent can disprove.
          break;
      }
    }

    const working = present + late + absent + leave;

    return {
      id: student.id,
      name: fullName(student.first_name, student.last_name),
      admissionNo: student.admission_no,
      rollNo: student.roll_no,
      marks: Object.fromEntries(marks) as Record<string, MarkCode>,
      present,
      late,
      absent,
      leave,
      attended,
      working,
      percent: working > 0 ? (attended / working) * 100 : null,
      joinedMidMonth: joinedInside,
    };
  });

  const present = register.reduce((sum, row) => sum + row.present, 0);
  const late = register.reduce((sum, row) => sum + row.late, 0);
  const absent = register.reduce((sum, row) => sum + row.absent, 0);
  const leave = register.reduce((sum, row) => sum + row.leave, 0);
  const attended = register.reduce((sum, row) => sum + row.attended, 0);
  const working = present + late + absent + leave;

  return {
    ...empty,
    days: dates.map((date) => describe(date, workingSet, holidaySet)),
    workingDays,
    holidays: [...holidaySet].sort(),
    students: register,
    totals: {
      present,
      absent,
      late,
      leave,
      attended,
      percent: working > 0 ? (attended / working) * 100 : null,
    },
  };
}
