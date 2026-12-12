import 'server-only';

import { requirePage } from '@/lib/auth/session';
import { signOn } from '@/lib/storage/signed';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { attendanceCredit } from '@/features/attendance/status-types';
import {
  NO_RECORD,
  STAFF_MARK_CODE,
  type StaffDayStatus,
  type StaffMark,
  type StaffMarkCode,
} from '@/features/attendance/staff-marks';

/**
 * Staff attendance, read for the day and for the month.
 *
 * ── What "present" means here, and why it is not a default ─────────────────
 * The student register defaults an unmarked child to present, because a teacher
 * fills it in from a room they can see. Staff attendance is the other way
 * round: nobody sits and marks it, the hardware does, and a staff member with
 * no row for a date has not been marked present — they have not been *seen*.
 *
 * That distinction is the whole screen. An unmarked day is rendered as "no
 * record", not as an absence and not as attendance, because until somebody
 * closes the day it is genuinely unknown whether they were on leave, off site,
 * or simply walked past a terminal that was unplugged. Turning silence into an
 * absence is how a payroll deduction gets made for a day somebody worked.
 *
 * ── Hours are shown, never totalled into pay ───────────────────────────────
 * `first_in` to `last_out` is a span, not a shift: it counts the lunch hour,
 * and on a terminal configured for a single daily punch it is zero because
 * first and last are the same event. It is printed because it is what the
 * office wants to glance at, and it is deliberately not summed into a monthly
 * "hours worked" figure that somebody would then pay against.
 */

/**
 * An approved or pending leave covering the day being looked at.
 *
 * The reason "no record" exists is that nobody knows why the terminal saw
 * nothing. Very often the school already knows: the person applied, somebody
 * approved it, and the answer has been sitting in the leave module all along.
 * Carrying it onto the row turns a question into an answer the office can
 * accept with one click.
 */
export interface StaffLeave {
  id: string;
  status: 'pending' | 'approved';
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string | null;
}

export interface StaffDayRow {
  staffId: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  /** Shown on the marking tiles, the same as the children's register. */
  photoUrl: string | null;
  /** Null when nobody is enrolled — the office should see who cannot punch. */
  devicePin: string | null;
  mark: StaffMark;
  /** Which of the school's own staff statuses (0627) the day was marked with, if any. */
  statusTypeId: string | null;
  firstIn: string | null;
  lastOut: string | null;
  punches: number;
  remark: string | null;
  /** Minutes between the first and last punch. Null when there is one or none. */
  spanMinutes: number | null;
  /** What the leave module already says about this date, if anything. */
  leave: StaffLeave | null;
  /**
   * The shift in force on this date — 0382. Null throughout for a person with
   * no roster, which is the state every school starts in and a perfectly
   * legitimate one: without a shift a punch still says they were here, it just
   * cannot say whether they were late.
   */
  shiftName: string | null;
  /** When they were due in, as an instant. Null on a weekly off. */
  expectedIn: string | null;
  /** Grace already taken off. Zero means on time; null means nothing to judge. */
  lateMinutes: number | null;
  earlyMinutes: number | null;
  /** The span less the shift's break. Null with one punch or none. */
  workedMinutes: number | null;
  isWeeklyOff: boolean;
  /** 1, 0.5 or 0. Null is "the question does not apply", never zero. */
  dayValue: number | null;
}

export interface StaffDay {
  date: string;
  rows: StaffDayRow[];
  totals: Record<StaffMark, number>;
  /**
   * People who arrived after their own shift's grace ran out — 0382.
   *
   * Beside the mark totals rather than among them, because lateness is not a
   * fifth status: these people ARE present, and folding them into the mark
   * counts would make the column stop adding up to the staffroom.
   */
  late: number;
  /**
   * People with a record today and no shift to judge it against.
   *
   * Surfaced rather than left implicit: it is the difference between "nobody
   * was late" and "nothing here can tell whether anybody was", and those read
   * identically until somebody says so.
   */
  unrostered: number;
}

function spanMinutes(first: string | null, last: string | null): number | null {
  if (!first || !last) return null;
  const minutes = Math.round((new Date(last).getTime() - new Date(first).getTime()) / 60000);
  return minutes > 0 ? minutes : null;
}

export async function loadStaffDay(requestedDate?: string | null): Promise<StaffDay> {
  await requirePage('staff');
  const supabase = await createClient();

  const date = /^\d{4}-\d{2}-\d{2}$/.test(requestedDate ?? '') ? requestedDate! : schoolToday();

  /**
   * The leave read is gated by `leave_management`, not by `staff` — a head of
   * department sees their own reports' requests and nothing else. So this comes
   * back empty for plenty of legitimate callers, and the screen is built to
   * work without it: an unannotated row is exactly the screen as it was.
   */
  const [{ data: staff }, { data: days }, { data: enrolments }, { data: roster }, { data: leaves }] =
    await Promise.all([
      supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no, department, photo_url')
        .eq('status', 'active')
        .order('first_name'),
      supabase
        .from('staff_attendance_days')
        .select(
          'staff_id, status, status_type_id, first_in, last_out, punches, remark, shift_id, expected_in, late_minutes, early_minutes, worked_minutes, is_weekly_off, day_value',
        )
        .eq('date', date),
      supabase.from('biometric_enrolments').select('staff_id, device_pin').not('staff_id', 'is', null),
      /*
       * The roster in force on this date — 0382.
       *
       * Not only for the names behind `staff_attendance_days.shift_id`: a
       * person the terminal never saw has no day row at all, so there is no id
       * to look up, and reading the shift off the day alone made every
       * unrecorded row say "no shift" when the whole staffroom was rostered.
       * "Due in at nine, nothing recorded" is the actionable state; "no shift"
       * sends the office to a settings screen that is already correct.
       */
      supabase
        .from('staff_shift_assignments')
        .select('staff_id, weekday, effective_from, staff_shifts(id, name, starts_at, weekly_offs, is_active)')
        .lte('effective_from', date)
        .or(`effective_to.is.null,effective_to.gte.${date}`),
      supabase
        .from('leave_requests')
        .select('id, staff_id, leave_type, start_date, end_date, status, reason')
        .lte('start_date', date)
        .gte('end_date', date)
        .in('status', ['approved', 'pending']),
    ]);

  const dayByStaff = new Map((days ?? []).map((row) => [row.staff_id, row]));
  const pinByStaff = new Map(
    (enrolments ?? []).map((row) => [row.staff_id as string, row.device_pin]),
  );
  /**
   * Which shift each person was on, resolved the way the database resolves it.
   *
   * A weekday-specific assignment beats the general one for that date, and
   * among equals the one that started most recently wins — the same two rules
   * `derive_staff_attendance_day` applies, because a screen that disagreed with
   * the trigger would be showing one shift and reporting lateness against
   * another.
   */
  type RosterRowJoin = {
    staff_id: string;
    weekday: number | null;
    effective_from: string;
    staff_shifts: {
      id: string;
      name: string;
      starts_at: string;
      weekly_offs: number[];
      is_active: boolean;
    } | null;
  };

  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay();
  const rosterByStaff = new Map<string, NonNullable<RosterRowJoin['staff_shifts']>>();
  const rankByStaff = new Map<string, string>();

  for (const row of (roster ?? []) as unknown as RosterRowJoin[]) {
    const shift = row.staff_shifts;
    if (!shift || !shift.is_active) continue;
    if (row.weekday !== null && row.weekday !== weekday) continue;

    // Sorts correctly as a string: a weekday-specific row leads with '1', and
    // ISO dates compare lexicographically.
    const rank = `${row.weekday !== null ? '1' : '0'}${row.effective_from}`;
    if ((rankByStaff.get(row.staff_id) ?? '') > rank) continue;
    rankByStaff.set(row.staff_id, rank);
    rosterByStaff.set(row.staff_id, shift);
  }

  const shiftById = new Map(
    [...rosterByStaff.values()].map((shift) => [shift.id, shift.name] as const),
  );

  // Approved wins over pending, the same rule the student register applies:
  // one is the school's answer, the other is still a question.
  const leaveByStaff = new Map<string, StaffLeave>();
  for (const row of leaves ?? []) {
    if (leaveByStaff.get(row.staff_id)?.status === 'approved') continue;
    leaveByStaff.set(row.staff_id, {
      id: row.id,
      status: row.status as 'pending' | 'approved',
      leaveType: row.leave_type,
      startDate: row.start_date,
      endDate: row.end_date,
      reason: row.reason,
    });
  }

  const totals: Record<StaffMark, number> = {
    present: 0,
    absent: 0,
    leave: 0,
    holiday: 0,
    [NO_RECORD]: 0,
  };

  // A path since 0394. Signed for the whole register in one call — the roll is
  // the entire active staffroom, and one call per face is exactly the round
  // trip pattern 0376 was written to take out of these screens.
  const rows = (await signOn('staff-docs', staff ?? [], 'photo_url')).map<StaffDayRow>((person) => {
    const day = dayByStaff.get(person.id);
    const rostered = rosterByStaff.get(person.id);
    const mark: StaffMark = day?.status ?? NO_RECORD;
    totals[mark] += 1;

    return {
      staffId: person.id,
      name: fullName(person.first_name, person.last_name),
      employeeNo: person.employee_no,
      department: person.department,
      photoUrl: person.photo_url,
      devicePin: pinByStaff.get(person.id) ?? null,
      mark,
      statusTypeId: day?.status_type_id ?? null,
      firstIn: day?.first_in ?? null,
      lastOut: day?.last_out ?? null,
      punches: day?.punches ?? 0,
      remark: day?.remark ?? null,
      spanMinutes: spanMinutes(day?.first_in ?? null, day?.last_out ?? null),
      leave: leaveByStaff.get(person.id) ?? null,
      /*
        The day's own answer wins where there is one: it records what this
        person was judged against ON THAT DATE, and it must not be re-derived
        from a roster that may have changed since. The roster fills in only for
        a date with no row at all, where there is nothing to contradict.
      */
      shiftName: day?.shift_id
        ? (shiftById.get(day.shift_id) ?? null)
        : (rostered?.name ?? null),
      expectedIn:
        day?.expected_in ??
        (rostered && !rostered.weekly_offs.includes(weekday)
          ? new Date(`${date}T${rostered.starts_at.slice(0, 5)}:00+05:30`).toISOString()
          : null),
      lateMinutes: day?.late_minutes ?? null,
      earlyMinutes: day?.early_minutes ?? null,
      workedMinutes: day?.worked_minutes ?? null,
      isWeeklyOff: day?.is_weekly_off ?? rostered?.weekly_offs.includes(weekday) ?? false,
      dayValue: day?.day_value ?? null,
    };
  });

  return {
    date,
    rows,
    totals,
    late: rows.filter((row) => (row.lateMinutes ?? 0) > 0).length,
    // Everybody on today's roll with nothing to be judged against, whether or
    // not the terminal saw them: a person with no shift AND no punch is exactly
    // as unmeasurable as one with a punch, and the office has to fix the same
    // thing in both cases.
    unrostered: rows.filter((row) => row.shiftName === null).length,
  };
}

/* -------------------------------------------------------------------------- */
/* The month                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One cell of the grid.
 *
 * The grid carried a bare letter per day, which answers "was this person in"
 * and nothing else — and the next question is always the same one: in at what
 * time. Those times are already on the day row the letter is rolled up from,
 * so carrying them costs three more columns on a query that was being made
 * anyway, and saves opening thirty day views to read thirty numbers.
 */
export interface StaffMonthCell {
  code: StaffMarkCode;
  firstIn: string | null;
  lastOut: string | null;
  punches: number;
  /** Minutes between the first and last punch. Null when there is one or none. */
  spanMinutes: number | null;
  /** Grace already taken off — 0382. Null where no shift governed the day. */
  lateMinutes: number | null;
  /** 1, 0.5 or 0. Null is "the question does not apply", never zero. */
  dayValue: number | null;
}

/**
 * One column of the grid.
 *
 * Which numbers are Sundays is decided here rather than in the browser,
 * because this is an IST month: a client in another timezone working it out
 * for itself shades the wrong column. `isFuture` matters for the same sort of
 * reason — an empty cell on the 28th of a month that is on its 12th day is not
 * a gap in the record, and a grid that draws it like one sends the office
 * looking for a terminal fault that has not happened yet.
 */
export interface StaffMonthDay {
  day: number;
  date: string;
  /** Single letter — S M T W T F S. */
  weekday: string;
  isSunday: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface StaffMonthRow {
  staffId: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  /** Keyed by day-of-month. Absent from the map means nothing was recorded. */
  marks: Record<number, StaffMonthCell>;
  present: number;
  absent: number;
  leave: number;
  holiday: number;
  /**
   * Days this person has a non-holiday record for. Deliberately NOT every date
   * in the month: the student register makes the same choice, and for the same
   * reason — there is no calendar of working days to check against, so counting
   * every date would make a Sunday an absence.
   */
  recorded: number;
  /**
   * Present days, a half day counting half — 0630. The numerator of `percent`;
   * `present` stays the count of cells marked present.
   */
  attended: number;
  /** Null when nothing was recorded at all, which is not zero per cent. */
  percent: number | null;
  /**
   * Days this person arrived after their own shift's grace ran out — 0382.
   *
   * Counted, not averaged: "three late mornings in March" is the sentence a
   * head of department acts on, and a mean delay of four minutes hides both the
   * person who is four minutes late every day and the one who was an hour late
   * once.
   */
  lateDays: number;
  /**
   * Days valued at less than a whole one — by the shift's own thresholds
   * (0382) or by a half-day status (0630).
   *
   * Payroll reads `day_value` since 0630 and loses the unworked part of these
   * days; `attended` above is the same arithmetic the percentage uses.
   */
  partDays: number;
  /**
   * Mean first-to-last span across the days that have one.
   *
   * Averaged rather than summed, and still not a payable figure — see the
   * header. A total invites multiplication by a rate; an average reads as what
   * it is, a typical day, and is the shape the office actually compares
   * against ("she is usually here six hours, last month she was here three").
   */
  avgSpanMinutes: number | null;
}

/**
 * The month as one line.
 *
 * Every figure counts *cells*, not people: 42 absences may be one person for
 * six weeks or six people for a week. That is why the grid is still the answer
 * and this is only the way in.
 */
export interface StaffMonthTotals {
  staff: number;
  present: number;
  absent: number;
  leave: number;
  holiday: number;
  recorded: number;
  /** Present days across the staffroom, a half day counting half (0630). */
  attended: number;
  percent: number | null;
  /** People with no record at all this month — nobody has said anything yet. */
  unrecordedStaff: number;
}

export interface StaffMonth {
  month: string;
  monthLabel: string;
  days: StaffMonthDay[];
  rows: StaffMonthRow[];
  /** Every department with an active member, for the filter. */
  departments: string[];
  totals: StaffMonthTotals;
  prevMonth: string;
  /** Null in the current month — there is nothing to read ahead into. */
  nextMonth: string | null;
}

function daysInMonth(month: string): number {
  const [year, mon] = month.split('-').map(Number);
  return new Date(Date.UTC(year, mon, 0)).getUTCDate();
}

export function currentMonth(): string {
  return schoolToday().slice(0, 7);
}

/** `2026-03` + 1 → `2026-04`. Rolls the year for itself. */
export function shiftMonth(month: string, by: number): string {
  const [year, mon] = month.split('-').map(Number);
  const date = new Date(Date.UTC(year, mon - 1 + by, 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

const WEEKDAY_LETTER = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export async function loadStaffMonth(requestedMonth?: string | null): Promise<StaffMonth> {
  await requirePage('staff');
  const supabase = await createClient();

  const month = /^\d{4}-\d{2}$/.test(requestedMonth ?? '') ? requestedMonth! : currentMonth();
  const total = daysInMonth(month);
  const from = `${month}-01`;
  const to = `${month}-${String(total).padStart(2, '0')}`;

  const [{ data: staff }, { data: days }] = await Promise.all([
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department')
      .eq('status', 'active')
      .order('first_name'),
    supabase
      .from('staff_attendance_days')
      .select('staff_id, date, status, first_in, last_out, punches, late_minutes, day_value')
      .gte('date', from)
      .lte('date', to),
  ]);

  type MonthDayRow = {
    date: string;
    status: StaffDayStatus;
    first_in: string | null;
    last_out: string | null;
    punches: number | null;
    late_minutes: number | null;
    day_value: number | null;
  };

  const byStaff = new Map<string, MonthDayRow[]>();
  for (const row of days ?? []) {
    byStaff.set(row.staff_id, [...(byStaff.get(row.staff_id) ?? []), row]);
  }

  const totals: StaffMonthTotals = {
    staff: staff?.length ?? 0,
    present: 0,
    absent: 0,
    leave: 0,
    holiday: 0,
    recorded: 0,
    attended: 0,
    percent: null,
    unrecordedStaff: 0,
  };

  const rows = (staff ?? []).map<StaffMonthRow>((person) => {
    const marks: Record<number, StaffMonthCell> = {};
    let present = 0;
    let absent = 0;
    let leave = 0;
    let holiday = 0;
    let spanTotal = 0;
    let spanDays = 0;
    let lateDays = 0;
    let partDays = 0;
    let attended = 0;

    for (const row of byStaff.get(person.id) ?? []) {
      const day = Number(row.date.slice(8, 10));
      const span = spanMinutes(row.first_in, row.last_out);

      marks[day] = {
        code: STAFF_MARK_CODE[row.status],
        firstIn: row.first_in,
        lastOut: row.last_out,
        punches: row.punches ?? 0,
        spanMinutes: span,
        lateMinutes: row.late_minutes,
        dayValue: row.day_value,
      };

      if ((row.late_minutes ?? 0) > 0) lateDays += 1;
      if (row.day_value !== null && row.day_value < 1 && row.status === 'present') partDays += 1;

      attended += attendanceCredit(row.status, row.day_value);
      if (row.status === 'present') present += 1;
      else if (row.status === 'absent') absent += 1;
      else if (row.status === 'leave') leave += 1;
      else if (row.status === 'holiday') holiday += 1;

      if (span !== null) {
        spanTotal += span;
        spanDays += 1;
      }
    }

    // Leave counts against the percentage and is reported in its own column —
    // the same arithmetic the student register states, so the two figures on
    // one report mean the same thing.
    const recorded = present + absent + leave;

    totals.present += present;
    totals.absent += absent;
    totals.leave += leave;
    totals.holiday += holiday;
    totals.recorded += recorded;
    totals.attended += attended;
    if (recorded === 0 && holiday === 0) totals.unrecordedStaff += 1;

    return {
      staffId: person.id,
      name: fullName(person.first_name, person.last_name),
      employeeNo: person.employee_no,
      department: person.department,
      marks,
      present,
      absent,
      leave,
      holiday,
      recorded,
      attended,
      // A half day counts half (0630) — the same rule the staff reports and
      // payroll apply, so this column agrees with both.
      percent: recorded > 0 ? Math.round((attended / recorded) * 100) : null,
      lateDays,
      partDays,
      avgSpanMinutes: spanDays > 0 ? Math.round(spanTotal / spanDays) : null,
    };
  });

  totals.percent = totals.recorded > 0 ? Math.round((totals.attended / totals.recorded) * 100) : null;

  const [year, mon] = month.split('-').map(Number);
  const today = schoolToday();
  const thisMonth = currentMonth();

  return {
    month,
    monthLabel: new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }),
    days: Array.from({ length: total }, (_, index) => {
      const day = index + 1;
      const date = `${month}-${String(day).padStart(2, '0')}`;
      const weekday = new Date(Date.UTC(year, mon - 1, day)).getUTCDay();
      return {
        day,
        date,
        weekday: WEEKDAY_LETTER[weekday],
        isSunday: weekday === 0,
        isToday: date === today,
        isFuture: date > today,
      };
    }),
    rows,
    departments: [
      ...new Set((staff ?? []).map((person) => person.department).filter(Boolean) as string[]),
    ].sort(),
    totals,
    prevMonth: shiftMonth(month, -1),
    nextMonth: month < thisMonth ? shiftMonth(month, 1) : null,
  };
}

/* -------------------------------------------------------------------------- */
/* One person's punches                                                       */
/* -------------------------------------------------------------------------- */

export interface PunchRow {
  id: string;
  punchedAt: string;
  punchType: string;
  verifyMode: string | null;
  deviceSerial: string | null;
  source: 'device' | 'manual';
  note: string | null;
  /** Seconds the terminal's clock was behind ours. Large means look at the box. */
  clockSkewSeconds: number | null;
}

/**
 * Every punch behind one person's day.
 *
 * This is what makes the append-only design usable rather than merely correct:
 * a correction does not replace the punch it corrects, so the only way to see
 * what actually happened is to read the claims in order.
 */
export async function loadPunches(staffId: string, date: string): Promise<PunchRow[]> {
  await requirePage('staff');
  const supabase = await createClient();

  const { data } = await supabase
    .from('staff_attendance_punches')
    .select('id, punched_at, punch_type, verify_mode, device_serial, source, note, clock_skew_seconds')
    .eq('staff_id', staffId)
    .gte('punched_at', `${date}T00:00:00+05:30`)
    .lte('punched_at', `${date}T23:59:59+05:30`)
    .order('punched_at');

  return (data ?? []).map((row) => ({
    id: row.id,
    punchedAt: row.punched_at,
    punchType: row.punch_type,
    verifyMode: row.verify_mode,
    deviceSerial: row.device_serial,
    source: row.source,
    note: row.note,
    clockSkewSeconds: row.clock_skew_seconds,
  }));
}
