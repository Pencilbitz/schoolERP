import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { createClient, createAdminClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import type { AttendanceStatus } from '@/types/database';

/**
 * The school attendance report — one month, read across every class at once.
 *
 * ── The arithmetic is the register's, deliberately ─────────────────────────
 * `register-data.ts` defines it for one class and prints the definition on the
 * screen. This report reuses it verbatim:
 *
 *   attended = present + late          — a child marked late was in the room
 *   working  = present + late + absent + leave
 *   %        = attended / working
 *
 * Since 0630 `attended` is credit rather than a count — a day marked with a
 * 50% status is one working day and half an attended one. The facts carry it
 * per row (`credit`), so the same sum lands here and in the register.
 *
 * Two definitions of "attendance percentage" in one product is how a school
 * ends up with a class register saying 91% and a board report saying 88%, both
 * correct by their own rules and impossible to reconcile in a meeting. If this
 * arithmetic ever changes it must change in both places.
 *
 * ── Why a working day is a day that was MARKED ─────────────────────────────
 * Same reason as the register: there is no calendar of teaching days to check
 * against, so counting every date in the month would make a Sunday an absence.
 * A day nobody marked is a day nobody is punished for.
 *
 * ── Why the defaulter list has a threshold and shows it ────────────────────
 * 75% is the figure Indian schools generally use to decide exam eligibility. It
 * is a convention, not a rule this product invented, so it is a parameter with
 * a default rather than a constant buried in a comparison — and the screen
 * prints the number it used, because a defaulter list without its threshold is
 * an accusation with no standard attached.
 *
 * ── Why the counting happens in Postgres and the arithmetic here ───────────
 * PostgREST caps a response at 1000 rows. A month is several thousand, so
 * selecting the marks and tallying them in TypeScript would silently receive a
 * third of the month and print percentages from it — every figure wrong, none
 * of them visibly so. `attendance_month_facts` (0086) therefore does the
 * counting, and returns counts rather than percentages so the definition above
 * stays the only one in the product.
 *
 * ── Why the computation is split from the fetch ─────────────────────────────
 * `computeAttendanceReport` below touches no database — it turns facts already
 * in hand into the report. That is what lets the scheduled email dispatcher
 * (`report-schedule.ts`, running under the service role with no user session)
 * produce byte-identical arithmetic to this page without a second, driftable
 * copy of the percentage rule above. Only the fetch differs: this file's
 * `loadAttendanceReport` reads through RLS as the signed-in user; the
 * dispatcher reads through the service role and scopes every query by
 * `school_id` itself, because the service role has no RLS to lean on.
 */

/** The convention most Indian schools use for exam eligibility. */
export const DEFAULT_THRESHOLD = 75;

/** A shorter run than this is a bad week, not yet a pattern worth a phone call. */
export const MIN_CONSECUTIVE_DAYS = 3;

interface Tally {
  present: number;
  late: number;
  absent: number;
  leave: number;
  holiday: number;
  /**
   * Present and late as days attended, a half day counting half — 0630. The
   * numerator of every percentage here; the five counts above stay counts.
   */
  credit: number;
}

const EMPTY: Tally = { present: 0, late: 0, absent: 0, leave: 0, holiday: 0, credit: 0 };

/**
 * What one facts row is worth as attendance. `credit` comes from the database
 * (0630); a facts payload from before it existed falls back to the old rule —
 * present and late each a whole day — so the figure never goes blank.
 */
function creditOf(row: { status: string; n: number; credit?: number | string | null }): number {
  if (row.credit !== undefined && row.credit !== null) return Number(row.credit);
  return row.status === 'present' || row.status === 'late' ? row.n : 0;
}

/**
 * What `attendance_month_facts` hands back. Counts, never percentages — the
 * arithmetic above is the only definition of that number in the product.
 */
export interface MonthFacts {
  /** `credit` on each row: what those marks are worth as days attended (0630). */
  by_class: {
    class_name: string | null;
    section: string | null;
    status: AttendanceStatus;
    n: number;
    credit?: number;
  }[];
  class_days: { class_name: string | null; section: string | null; days: number }[];
  by_student: { student_id: string; status: AttendanceStatus; n: number; credit?: number }[];
  by_date: { date: string; status: AttendanceStatus; n: number; credit?: number }[];
  by_source: { source: 'manual' | 'device'; n: number }[];
  staff: { status: 'present' | 'absent' | 'leave' | 'holiday'; n: number; credit?: number }[];
}

/** What `attendance_consecutive_absences` hands back, one row per streak. */
export interface ConsecutiveFact {
  student_id: string;
  start_date: string;
  end_date: string;
  days: number;
}

/** A student on the roll, the fields every report below needs from them. */
export interface RollStudent {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  roll_no: number | null;
  class_name: string | null;
  section: string | null;
}

/**
 * Attended over working, as defined above. Null when nothing was marked.
 * Attended is credit since 0630 — a half day is one working day, half attended.
 */
function percentOf(tally: Tally): number | null {
  const working = tally.present + tally.late + tally.absent + tally.leave;
  if (working === 0) return null;
  return Math.round((tally.credit / working) * 100);
}

export interface ClassAttendance {
  className: string;
  section: string | null;
  /** Children on the roll — not the number who were marked. */
  strength: number;
  present: number;
  late: number;
  absent: number;
  leave: number;
  /** Distinct dates this class-section has non-holiday marks for. */
  workingDays: number;
  percent: number | null;
}

/** One student's month, used both for the defaulter list and the full roll. */
export interface StudentAttendance {
  studentId: string;
  name: string;
  admissionNo: string | null;
  rollNo: number | null;
  className: string | null;
  section: string | null;
  /** Days attended — present and late, a half day counting half (0630). */
  present: number;
  absent: number;
  marked: number;
  percent: number;
}

export interface ConsecutiveAbsence {
  studentId: string;
  name: string;
  admissionNo: string | null;
  rollNo: number | null;
  className: string | null;
  section: string | null;
  days: number;
  startDate: string;
  endDate: string;
}

export interface DailyPoint {
  date: string;
  present: number;
  absent: number;
  percent: number | null;
}

export interface StaffSummary {
  headcount: number;
  present: number;
  absent: number;
  leave: number;
  percent: number | null;
  /** Staff with no biometric PIN — they can never be recorded by a terminal. */
  unenrolled: number;
}

export interface AttendanceReport {
  month: string;
  monthLabel: string;
  threshold: number;
  minConsecutiveDays: number;
  classes: ClassAttendance[];
  school: {
    strength: number;
    present: number;
    late: number;
    absent: number;
    leave: number;
    percent: number | null;
    /** How much of the month came from a terminal rather than a hand. */
    fromDevice: number;
    marked: number;
  };
  daily: DailyPoint[];
  /** Below the threshold — a subset of `allStudents`. */
  defaulters: StudentAttendance[];
  /** Every child on the roll this month was measured for, not only defaulters. */
  allStudents: StudentAttendance[];
  /** Runs of `minConsecutiveDays` or more absences in a row, longest first. */
  consecutiveAbsences: ConsecutiveAbsence[];
  staff: StaffSummary;
}

export function monthBounds(month: string) {
  const [year, mon] = month.split('-').map(Number);
  const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  return {
    from: `${month}-01`,
    to: `${month}-${String(last).padStart(2, '0')}`,
    label: new Date(Date.UTC(year, mon - 1, 1)).toLocaleDateString('en-IN', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }),
  };
}

function reportMonth(requested?: string | null): string {
  return /^\d{4}-\d{2}$/.test(requested ?? '') ? requested! : schoolToday().slice(0, 7);
}

/**
 * The class-section key.
 *
 * A tab separator rather than a space, because section names are free text and
 * a class called "6 A" with no section would otherwise split into class "6" and
 * section "A" on the way back out. Tab cannot appear in either field.
 */
const SEP = '\t';
const keyOf = (className: string | null, section: string | null) =>
  `${className ?? '—'}${SEP}${section ?? ''}`;

/** Every class-section's tally for one month, from `attendance_month_facts`. */
function tallyByClass(facts: MonthFacts): Map<string, Tally> {
  const byClass = new Map<string, Tally>();
  for (const row of facts.by_class) {
    const k = keyOf(row.class_name, row.section);
    const tally = byClass.get(k) ?? { ...EMPTY };
    tally[row.status] += row.n;
    tally.credit += creditOf(row);
    byClass.set(k, tally);
  }
  return byClass;
}

/**
 * The pure arithmetic: facts already in hand, turned into the report.
 *
 * No Supabase calls in here — see the header comment above for why that
 * matters. `roll` must already be scoped to the right school (RLS for the
 * interactive caller, an explicit `.eq('school_id', …)` for the dispatcher).
 */
export function computeAttendanceReport(input: {
  month: string;
  monthLabel: string;
  threshold: number;
  minConsecutiveDays: number;
  facts: MonthFacts;
  consecutive: ConsecutiveFact[];
  roll: RollStudent[];
  staffCount: number;
  enrolledStaffIds: Set<string>;
}): AttendanceReport {
  const { month, monthLabel, threshold, minConsecutiveDays, facts: f, consecutive, roll, staffCount, enrolledStaffIds } =
    input;

  /* ---------------------------------------------------------------------- */
  /* By class-section                                                        */
  /* ---------------------------------------------------------------------- */

  const strength = new Map<string, number>();
  for (const student of roll) {
    const k = keyOf(student.class_name, student.section);
    strength.set(k, (strength.get(k) ?? 0) + 1);
  }

  const byClass = tallyByClass(f);
  const schoolTally: Tally = { ...EMPTY };
  for (const tally of byClass.values()) {
    schoolTally.present += tally.present;
    schoolTally.late += tally.late;
    schoolTally.absent += tally.absent;
    schoolTally.leave += tally.leave;
    schoolTally.holiday += tally.holiday;
    schoolTally.credit += tally.credit;
  }

  const workingDays = new Map(
    f.class_days.map((row) => [keyOf(row.class_name, row.section), row.days]),
  );

  const classes = [...new Set([...strength.keys(), ...byClass.keys()])]
    .map<ClassAttendance>((k) => {
      const [className, section] = k.split(SEP);
      const tally = byClass.get(k) ?? { ...EMPTY };
      return {
        className,
        section: section || null,
        strength: strength.get(k) ?? 0,
        present: tally.present,
        late: tally.late,
        absent: tally.absent,
        leave: tally.leave,
        workingDays: workingDays.get(k) ?? 0,
        percent: percentOf(tally),
      };
    })
    .sort(
      (a, b) =>
        a.className.localeCompare(b.className, undefined, { numeric: true }) ||
        (a.section ?? '').localeCompare(b.section ?? ''),
    );

  const fromDevice = f.by_source.find((row) => row.source === 'device')?.n ?? 0;

  /* ---------------------------------------------------------------------- */
  /* The trend                                                               */
  /* ---------------------------------------------------------------------- */

  const daily = new Map<string, { present: number; absent: number; working: number; credit: number }>();
  for (const row of f.by_date) {
    const point = daily.get(row.date) ?? { present: 0, absent: 0, working: 0, credit: 0 };
    // "How full was the school that day", so late counts as attendance exactly
    // as it does everywhere else here. `present` is a headcount; the
    // percentage is credit, so a half day fills half a seat (0630).
    if (row.status === 'present' || row.status === 'late') point.present += row.n;
    else if (row.status === 'absent') point.absent += row.n;
    point.working += row.n;
    point.credit += creditOf(row);
    daily.set(row.date, point);
  }

  const byStudent = new Map<string, Tally>();
  for (const row of f.by_student) {
    const tally = byStudent.get(row.student_id) ?? { ...EMPTY };
    tally[row.status] += row.n;
    tally.credit += creditOf(row);
    byStudent.set(row.student_id, tally);
  }

  /* ---------------------------------------------------------------------- */
  /* Every child, and who is below the line                                  */
  /* ---------------------------------------------------------------------- */

  const studentById = new Map(roll.map((student) => [student.id, student]));

  const allStudents = [...byStudent.entries()]
    .flatMap<StudentAttendance>(([studentId, tally]) => {
      const percent = percentOf(tally);
      // A child with nothing marked is not measured — listing them with a
      // percent would be a figure built from no data.
      if (percent === null) return [];

      const student = studentById.get(studentId);
      if (!student) return [];

      return [
        {
          studentId,
          name: fullName(student.first_name, student.last_name),
          admissionNo: student.admission_no,
          rollNo: student.roll_no,
          className: student.class_name,
          section: student.section,
          // Days attended, a half day counting half (0630).
          present: tally.credit,
          absent: tally.absent,
          marked: tally.present + tally.late + tally.absent + tally.leave,
          percent,
        },
      ];
    })
    .sort((a, b) => a.percent - b.percent || a.name.localeCompare(b.name));

  const defaulters = allStudents
    .filter((row) => row.percent < threshold)
    .sort((a, b) => a.percent - b.percent || a.name.localeCompare(b.name));

  /* ---------------------------------------------------------------------- */
  /* Consecutive absences                                                    */
  /* ---------------------------------------------------------------------- */

  const consecutiveAbsences = consecutive
    .filter((row) => row.days >= minConsecutiveDays)
    .flatMap<ConsecutiveAbsence>((row) => {
      const student = studentById.get(row.student_id);
      if (!student) return [];
      return [
        {
          studentId: row.student_id,
          name: fullName(student.first_name, student.last_name),
          admissionNo: student.admission_no,
          rollNo: student.roll_no,
          className: student.class_name,
          section: student.section,
          days: row.days,
          startDate: row.start_date,
          endDate: row.end_date,
        },
      ];
    })
    .sort((a, b) => b.days - a.days || b.endDate.localeCompare(a.endDate));

  /* ---------------------------------------------------------------------- */
  /* Staff                                                                   */
  /* ---------------------------------------------------------------------- */

  const staffTally = { present: 0, absent: 0, leave: 0, credit: 0 };
  for (const row of f.staff) {
    if (row.status === 'present') staffTally.present += row.n;
    else if (row.status === 'absent') staffTally.absent += row.n;
    else if (row.status === 'leave') staffTally.leave += row.n;
    // A present day worth less than a whole one — a Half Day status or the
    // shift rules (0382) — counts for what it was worth. 0630.
    staffTally.credit += creditOf(row);
  }
  const staffRecorded = staffTally.present + staffTally.absent + staffTally.leave;

  return {
    month,
    monthLabel,
    threshold,
    minConsecutiveDays,
    classes,
    school: {
      strength: roll.length,
      present: schoolTally.present,
      late: schoolTally.late,
      absent: schoolTally.absent,
      leave: schoolTally.leave,
      percent: percentOf(schoolTally),
      fromDevice,
      marked: f.by_source.reduce((total, row) => total + row.n, 0),
    },
    daily: [...daily.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, point]) => ({
        date,
        present: point.present,
        absent: point.absent,
        percent: point.working > 0 ? Math.round((point.credit / point.working) * 100) : null,
      })),
    defaulters,
    allStudents,
    consecutiveAbsences,
    staff: {
      headcount: staffCount,
      present: staffTally.present,
      absent: staffTally.absent,
      leave: staffTally.leave,
      percent: staffRecorded > 0 ? Math.round((staffTally.credit / staffRecorded) * 100) : null,
      unenrolled: staffCount - enrolledStaffIds.size,
    },
  };
}

/**
 * Which slice of the roll a report covers.
 *
 * `className`/`section` scope the per-student lists (defaulters, consecutive
 * absences, the full roll) because those are joined against `roll` after the
 * fact — see `computeAttendanceReport`. They do NOT scope `classes`, `school`
 * or `daily`, which come straight out of `attendance_month_facts` for the
 * whole school; narrowing those would need the RPC itself to accept a class
 * filter, which it does not.
 */
export interface AttendanceReportFilters {
  threshold?: number;
  minConsecutiveDays?: number;
  className?: string | null;
  section?: string | null;
  /** Off by default — a defaulter list is about the current roll, not who left. */
  includeInactive?: boolean;
}

export async function loadAttendanceReport(
  requestedMonth?: string | null,
  filters: AttendanceReportFilters = {},
): Promise<AttendanceReport> {
  const {
    threshold = DEFAULT_THRESHOLD,
    minConsecutiveDays = MIN_CONSECUTIVE_DAYS,
    className = null,
    section = null,
    includeInactive = false,
  } = filters;

  await requirePage('attendance');
  const supabase = await createClient();

  const month = reportMonth(requestedMonth);
  const { from, to, label } = monthBounds(month);

  /**
   * The year the sidebar is on. `class_name` is a string on both `students`
   * and `attendance`, so "UKG" names a different set of children in each year
   * the school has run one, and `promoted = false` does not separate them — a
   * child enrolled straight into next year is not a promotion copy. The roll
   * and the counts are scoped together or the percentage is the ratio of two
   * different questions.
   */
  const sessionId = (await getAcademicYear()).selected?.id ?? null;

  let rollQuery = supabase
    .from('students')
    .select('id, first_name, last_name, admission_no, roll_no, class_name, section')
    .eq('promoted', false);
  if (!includeInactive) rollQuery = rollQuery.eq('status', 'active');
  if (className) rollQuery = rollQuery.eq('class_name', className);
  if (section) rollQuery = rollQuery.eq('section', section);
  if (sessionId) rollQuery = rollQuery.eq('academic_session_id', sessionId);

  const [{ data: facts }, { data: consecutive }, { data: students }, { data: staff }, { data: pins }] =
    await Promise.all([
      supabase.rpc('attendance_month_facts', { p_from: from, p_to: to, p_session_id: sessionId }),
      supabase.rpc('attendance_consecutive_absences', {
        p_from: from,
        p_to: to,
        p_min_days: minConsecutiveDays,
        p_session_id: sessionId,
      }),
      rollQuery,
      supabase.from('staff').select('id').eq('status', 'active'),
      supabase.from('biometric_enrolments').select('staff_id').not('staff_id', 'is', null),
    ]);

  // The RPCs return jsonb, which the generated types cannot describe further
  // than `unknown`. This is the one place that knows the shape, which is why
  // it is declared beside the arithmetic that consumes it.
  const f = (facts ?? {
    by_class: [],
    class_days: [],
    by_student: [],
    by_date: [],
    by_source: [],
    staff: [],
  }) as MonthFacts;

  return computeAttendanceReport({
    month,
    monthLabel: label,
    threshold,
    minConsecutiveDays,
    facts: f,
    consecutive: (consecutive ?? []) as ConsecutiveFact[],
    roll: students ?? [],
    staffCount: (staff ?? []).length,
    enrolledStaffIds: new Set((pins ?? []).map((row) => row.staff_id as string)),
  });
}

/* -------------------------------------------------------------------------- */
/* Trend — the same month facts, called once per month                       */
/* -------------------------------------------------------------------------- */

export interface TrendMonth {
  month: string;
  monthLabel: string;
  classes: { className: string; section: string | null; percent: number | null }[];
}

/**
 * Attendance % by class, for each of the last `monthsBack` months (this one
 * included).
 *
 * One `attendance_month_facts` call per month rather than a new RPC: each call
 * is a cheap aggregate, this runs on a reports page rather than a hot path,
 * and it means the trend can never disagree with the month-by-month numbers
 * above about what a class's percentage was — same facts, same `percentOf`.
 */
export async function loadAttendanceTrend(monthsBack = 6): Promise<TrendMonth[]> {
  await requirePage('attendance');
  const supabase = await createClient();
  const sessionId = (await getAcademicYear()).selected?.id ?? null;

  const anchor = schoolToday().slice(0, 7);
  const [anchorYear, anchorMon] = anchor.split('-').map(Number);

  const months = Array.from({ length: monthsBack }, (_, i) => {
    const offset = monthsBack - 1 - i;
    const date = new Date(Date.UTC(anchorYear, anchorMon - 1 - offset, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  });

  const results = await Promise.all(
    months.map(async (month) => {
      const { from, to, label } = monthBounds(month);
      /* Scoped to the selected year (0546), like the month report above it.
         The trend looks back six months, which for anything after April
         crosses a year boundary — unscoped, the first columns were last
         year's classes with this year's names on them. */
      const { data: facts } = await supabase.rpc('attendance_month_facts', {
        p_from: from,
        p_to: to,
        p_session_id: sessionId,
      });
      const byClass = tallyByClass((facts ?? { by_class: [] }) as MonthFacts);
      const classes = [...byClass.entries()]
        .map(([k, tally]) => {
          const [className, section] = k.split(SEP);
          return { className, section: section || null, percent: percentOf(tally) };
        })
        .sort(
          (a, b) =>
            a.className.localeCompare(b.className, undefined, { numeric: true }) ||
            (a.section ?? '').localeCompare(b.section ?? ''),
        );

      return { month, monthLabel: label, classes };
    }),
  );

  return results;
}

/* -------------------------------------------------------------------------- */
/* The admin-scoped render — the scheduled dispatcher's entry point          */
/* -------------------------------------------------------------------------- */

/**
 * Same report, rendered under the service role for one named school.
 *
 * There is no user session behind a scheduled email, so this cannot go
 * through `loadAttendanceReport` (which calls `requirePage`, expecting one)
 * or lean on RLS the way that function does. Every query here is filtered by
 * `school_id` explicitly instead — see the header comment at the top of this
 * file for why that is not optional once the service role is involved.
 */
export async function renderScheduledAttendanceReport(
  schoolId: string,
  month: string,
  threshold = DEFAULT_THRESHOLD,
  minConsecutiveDays = MIN_CONSECUTIVE_DAYS,
): Promise<AttendanceReport> {
  const admin = createAdminClient();
  const { from, to, label } = monthBounds(month);

  /**
   * The school's ACTIVE year, read rather than selected.
   *
   * There is no sidebar behind a scheduled email and no cookie to read, so
   * the year the interactive report takes from `getAcademicYear()` has to be
   * looked up here — by the same rule that makes every other query in this
   * function name its school explicitly. The active year is the right one:
   * the email is about the month that has just ended in the year the school
   * is currently teaching.
   *
   * Null if the school has no active year, which falls back to counting every
   * year exactly as this function did before. A missing flag should not stop
   * the month's report going out.
   */
  const { data: session } = await admin
    .from('academic_sessions')
    .select('id')
    .eq('school_id', schoolId)
    .eq('is_active', true)
    .maybeSingle();
  const sessionId = session?.id ?? null;

  const [{ data: facts }, { data: consecutive }, { data: students }, { data: staff }, { data: pins }] =
    await Promise.all([
      admin.rpc('attendance_month_facts', {
        p_from: from,
        p_to: to,
        p_school_id: schoolId,
        p_session_id: sessionId,
      }),
      admin.rpc('attendance_consecutive_absences', {
        p_from: from,
        p_to: to,
        p_min_days: minConsecutiveDays,
        p_school_id: schoolId,
        p_session_id: sessionId,
      }),
      (() => {
        const roll = admin
          .from('students')
          .select('id, first_name, last_name, admission_no, roll_no, class_name, section')
          .eq('school_id', schoolId)
          .eq('status', 'active')
          .eq('promoted', false);
        return sessionId ? roll.eq('academic_session_id', sessionId) : roll;
      })(),
      admin.from('staff').select('id').eq('school_id', schoolId).eq('status', 'active'),
      admin
        .from('biometric_enrolments')
        .select('staff_id')
        .eq('school_id', schoolId)
        .not('staff_id', 'is', null),
    ]);

  const f = (facts ?? {
    by_class: [],
    class_days: [],
    by_student: [],
    by_date: [],
    by_source: [],
    staff: [],
  }) as MonthFacts;

  return computeAttendanceReport({
    month,
    monthLabel: label,
    threshold,
    minConsecutiveDays,
    facts: f,
    consecutive: (consecutive ?? []) as ConsecutiveFact[],
    roll: students ?? [],
    staffCount: (staff ?? []).length,
    enrolledStaffIds: new Set((pins ?? []).map((row) => row.staff_id as string)),
  });
}
