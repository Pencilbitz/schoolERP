import 'server-only';

import { getAcademicYear } from '@/lib/academic-year';
import { fullName } from '@/lib/format';
import { selectAll } from '@/lib/supabase/select-all';
import { SCHOOL_OFFSET_MS, schoolToday, startOfMonth } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import type { AttendanceStatus } from '@/types/database';
import type { MonthFacts } from '@/features/attendance/reports';
import { attendanceCredit } from '@/features/attendance/status-types';
import { shiftNames } from '@/features/attendance/shifts';
import { findAttendanceReport } from './definitions';

/**
 * Every attendance report, read on the server.
 *
 * ── Three rules everything in here follows ─────────────────────────────────
 *
 * 1. **The percentage is the register's.** `attended = present + late`,
 *    `working = present + late + absent + leave`, `% = attended / working`.
 *    Attended is credit since 0630 — a 50% status is half a day attended.
 *    That definition lives in `features/attendance/reports.ts` and is printed
 *    on the class register itself. Two definitions of "attendance percentage"
 *    in one product is how a school ends up with a register saying 91% and a
 *    board report saying 88%, both right by their own rules. `percentOf` below
 *    is the only place it is spelled out here, and it matches.
 *
 * 2. **A working day is a day that was MARKED.** There is no calendar of
 *    teaching days to check against, so counting every date in a range would
 *    turn Sundays into absences.
 *
 * 3. **Nothing truncates silently.** PostgREST caps a response at 1,000 rows.
 *    Anything that could exceed that either goes through the
 *    `attendance_month_facts` aggregate (which counts in Postgres) or through
 *    `fetchAll` below, which pages to exhaustion and throws rather than
 *    quietly answering with a third of the month.
 *
 * ── Why some reports offer fewer filters than you would expect ─────────────
 * `attendance_month_facts` aggregates the whole school and takes no class
 * argument. So a report built straight off `by_date` — Day-wise, and the
 * staff-side equivalents — cannot honour a class filter, and therefore is not
 * offered one. A control that silently changes nothing is worse than a missing
 * one: somebody sets it, the numbers hold still, and they stop trusting the
 * whole bar.
 */

/* -------------------------------------------------------------------------- */
/*  Shapes                                                                     */
/* -------------------------------------------------------------------------- */

export interface AttendanceReportColumn {
  key: string;
  label: string;
  /** Right-aligned and totalled. Declared by the query, not guessed from rows. */
  numeric?: boolean;
}

export type AttendanceReportRow = Record<string, string | number | null>;

export interface AttendanceReportResult {
  reportType: 'table';
  columns: AttendanceReportColumn[];
  rows: AttendanceReportRow[];
  totalRecords: number;
  /** The headline figures above the table. */
  highlights: { label: string; value: string }[];
  /** The strip under it. Empty on reports that do not add up. */
  totals: { label: string; value: string }[];
  /** What the report does not say on its face. */
  caveats: string[];
  /** What was actually queried, echoed back so the screen shows that, not what it hoped. */
  period: { from: string; to: string; label: string } | null;
}

/** Everything any attendance report may filter on. A key a report never sends filters nothing. */
export interface AttendanceFilters {
  /** Inclusive date window. Defaults to the current month to date. */
  from?: string;
  to?: string;
  /** A single date, for the reports that are about one morning. */
  date?: string;
  className?: string;
  section?: string;
  gender?: string;
  /** 'active' | 'inactive' | 'any'. Defaults to the children on the roll. */
  studentStatus?: string;
  /** Eligibility percentage, 1–100. */
  threshold?: string;
  /** Consecutive absent days before a run counts. */
  minDays?: string;
  /** Days a child must have been measured for before they can be honoured. */
  minMarked?: string;
  /** 'manual' | 'device'. */
  source?: string;
  /** An `AttendanceStatus`, or 'absent-leave' for the absentee list's default pair. */
  status?: string;
  /** How many months the trend looks back over. */
  monthsBack?: string;
  /** 'yes' | 'no' | 'any' — whether the person has a biometric PIN. */
  enrolled?: string;
  /** 'students' | 'staff' | 'both'. */
  who?: string;
  /** 'active' | 'inactive' | 'any', for the terminal roster. */
  deviceStatus?: string;
  /* Staff-side. */
  departmentId?: string;
  staffId?: string;
  /** 'HH:MM' in school time. A first punch after this is late. */
  lateAfter?: string;
}

/** What the caller is allowed to see, resolved from the session by the API route. */
export interface AttendanceScope {
  /** Whether the staffroom's own register may be read. */
  staff: boolean;
}

export interface AttendanceFilterOption {
  key: string;
  label: string;
}

export interface AttendanceFilterOptions {
  classes: AttendanceFilterOption[];
  /** Section names per class name, so the section picker narrows with the class. */
  sectionsByClass: Record<string, string[]>;
  /** Every section name in the school, for when no class is chosen. */
  sections: AttendanceFilterOption[];
  departments: AttendanceFilterOption[];
  staff: AttendanceFilterOption[];
  genders: AttendanceFilterOption[];
  studentStatuses: AttendanceFilterOption[];
  sources: AttendanceFilterOption[];
  absenteeStatuses: AttendanceFilterOption[];
  thresholds: AttendanceFilterOption[];
  minDays: AttendanceFilterOption[];
  minMarked: AttendanceFilterOption[];
  monthsBack: AttendanceFilterOption[];
  enrolments: AttendanceFilterOption[];
  audiences: AttendanceFilterOption[];
  deviceStatuses: AttendanceFilterOption[];
  /** Today in school time, and the window every report starts on. */
  today: string;
  defaultFrom: string;
  defaultTo: string;
}

/* -------------------------------------------------------------------------- */
/*  The bits every query shares                                                */
/* -------------------------------------------------------------------------- */

const ALL = 'ALL';

/** Set, and not the 'no filter' sentinel. */
const given = (value?: string): value is string =>
  Boolean(value) && value !== ALL && value !== 'all' && value !== '';

/**
 * Something the reader asked for that this report cannot answer — too wide a
 * window, chiefly. Marked as its own class so the API can answer 400 rather
 * than 500: a 500 says "this app is broken", and the fix here is a date box.
 */
export class AttendanceReportInputError extends Error {
  readonly kind = 'input';
}

const PAGE = 1000;
const MAX_PAGES = 60;

interface Pageable<T> {
  range(
    from: number,
    to: number,
  ): PromiseLike<{ data: T[] | null; error: { message: string } | null }>;
}

/**
 * Every row a filter matches, however many pages that takes.
 *
 * `make()` must impose an order — an unordered PostgREST page is not stable
 * between requests, so paging one would drop and duplicate rows at the seams.
 */
async function fetchAll<T>(make: () => Pageable<T>): Promise<T[]> {
  /**
   * One tested walk, shared (`@/lib/supabase/select-all`), instead of a fourth
   * copy of it. Behaviour is deliberately unchanged: `orderBy: null` keeps
   * these queries sorted exactly as they sort themselves today. Giving them a
   * stable tiebreak is a real improvement and a separate decision — paging an
   * unordered query can repeat and lose rows, and that is a change to what a
   * report prints, not a de-duplication.
   */
  return selectAll(make, {
    orderBy: null,
    maxRows: MAX_PAGES * PAGE,
    label: 'attendance report',
    ceilingMessage: `This report covers more than ${MAX_PAGES * PAGE} records. Narrow the dates and run it again.`,
  });
}

/**
 * The year every report in this file is filed under — the sidebar's, not the
 * school's current one.
 *
 * ── Why the date window is not enough ──────────────────────────────────────
 * It is tempting to argue that a report over April–June 2026 can only be about
 * 2026-27, so the year filter is implied by the dates. It is not, on either
 * half of the query:
 *
 *   The ROLL has no dates at all. `loadRoll` asks for the children in a class,
 *   and `class_name` is a string rather than a foreign key into `classes`, so
 *   "UKG" names a different set of children in each year the school ran one.
 *   Unscoped, every report's denominator was the union of every year's UKG.
 *   `promoted = false` does not stand in for this: a child enrolled straight
 *   into next year is not a promotion copy and carries `promoted = false`.
 *
 *   The MARKS carry `academic_session_id` because the register writes it, and
 *   a school preparing next year can mark a day in a year that is not the one
 *   the reader selected.
 *
 * Null when the school has no sessions at all, in which case nothing is
 * filtered — the same "fall back rather than fail" rule `getAcademicYear`
 * itself follows. `getAcademicYear` is `cache()`d, so the handful of calls
 * below cost one resolution per request.
 */
async function reportSessionId(): Promise<string | null> {
  return (await getAcademicYear()).selected?.id ?? null;
}

/**
 * The longest window a report that reads individual register rows will accept.
 *
 * The aggregate reports have no such limit — Postgres counts them. These are
 * the ones where a row travels per child per day, and a year of that is a
 * million rows nobody asked for by choosing a date in 2019 by accident.
 */
const MAX_ROW_DAYS = 92;

interface Period {
  from: string;
  to: string;
  label: string;
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

const isDate = (value?: string): value is string => /^\d{4}-\d{2}-\d{2}$/.test(value ?? '');

function formatDay(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

function weekday(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString('en-IN', {
    weekday: 'short',
    timeZone: 'UTC',
  });
}

/** The window a report ran over. Defaults to this month so far. */
function resolvePeriod(filters: AttendanceFilters): Period {
  const today = schoolToday();
  const to = isDate(filters.to) ? filters.to : today;
  const from = isDate(filters.from) ? filters.from : startOfMonth(to);
  const ordered = from <= to ? { from, to } : { from: to, to: from };
  return {
    ...ordered,
    label: `${formatDay(ordered.from)} – ${formatDay(ordered.to)}`,
  };
}

/** A window a row-level report will read, or an error naming the limit. */
function resolveRowPeriod(filters: AttendanceFilters): Period {
  const period = resolvePeriod(filters);
  const span = daysBetween(period.from, period.to);
  if (span > MAX_ROW_DAYS) {
    throw new AttendanceReportInputError(
      `This report reads the register day by day and covers at most ${MAX_ROW_DAYS} days. You asked for ${span}.`,
    );
  }
  return period;
}

/** One date, defaulting to today in school time. */
function resolveDate(filters: AttendanceFilters): Period {
  const date = isDate(filters.date) ? filters.date : schoolToday();
  return { from: date, to: date, label: formatDay(date) };
}

interface Tally {
  present: number;
  late: number;
  absent: number;
  leave: number;
  holiday: number;
  /**
   * Present and late as days attended, a half day counting half — 0630. The
   * numerator of every percentage; the five counts above stay counts.
   */
  credit: number;
}

const EMPTY_TALLY: Tally = { present: 0, late: 0, absent: 0, leave: 0, holiday: 0, credit: 0 };

/**
 * What one facts row is worth as attendance. `credit` comes from the database
 * (0630); a payload without it falls back to the old rule — present and late a
 * whole day each — so a percentage is never blank for want of the field.
 */
function creditOf(row: { status: string; n: number; credit?: number | string | null }): number {
  if (row.credit !== undefined && row.credit !== null) return Number(row.credit);
  return row.status === 'present' || row.status === 'late' ? row.n : 0;
}

/**
 * Attended over working — the register's own definition, and the only one.
 * Null when nothing was marked: an unmeasured child is not a 0%. Attended is
 * credit since 0630: a half day is one working day, half of it attended.
 */
function percentOf(tally: Tally): number | null {
  const working = tally.present + tally.late + tally.absent + tally.leave;
  if (working === 0) return null;
  return Math.round((tally.credit / working) * 1000) / 10;
}

/** Class and section as one label, the way a front office writes it. */
const classSection = (className: string | null, section: string | null): string =>
  [className, section].filter(Boolean).join(' - ') || '—';

/**
 * A tab separator, not a space: section names are free text and a class called
 * "6 A" with no section would otherwise split back out as class 6 section A.
 */
const SEP = '\t';
const keyOf = (className: string | null, section: string | null) =>
  `${className ?? '—'}${SEP}${section ?? ''}`;

const number = (value: number) => value;
const pct = (value: number | null) => (value === null ? null : value);

/** A percentage as text, for a highlight tile. */
const pctText = (value: number | null) => (value === null ? '—' : `${value}%`);

/** Minutes past school midnight, or null. `first_in` is an instant, not a clock. */
function schoolMinutes(instant: string | null): number | null {
  if (!instant) return null;
  const at = Date.parse(instant);
  if (Number.isNaN(at)) return null;
  const local = new Date(at + SCHOOL_OFFSET_MS);
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}

function clockTime(instant: string | null): string | null {
  if (!instant) return null;
  const at = Date.parse(instant);
  if (Number.isNaN(at)) return null;
  return new Date(at).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

/** 'HH:MM' as minutes past midnight. Falls back to the default when unparseable. */
function cutOffMinutes(value: string | undefined, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallback;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes < 24 * 60 ? minutes : fallback;
}

/** 09:15 — a quarter of an hour's grace on a nine o'clock assembly. */
const DEFAULT_LATE_AFTER = 9 * 60 + 15;

const minutesAsClock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/* -------------------------------------------------------------------------- */
/*  The roll                                                                   */
/* -------------------------------------------------------------------------- */

interface RollRow {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  roll_no: number | null;
  class_name: string | null;
  section: string | null;
  gender: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  phone: string | null;
  status: string;
}

const ROLL_COLUMNS =
  'id, first_name, last_name, admission_no, roll_no, class_name, section, gender, guardian_name, guardian_phone, phone, status';

/**
 * The children a report is about.
 *
 * `promoted = false` throughout: a promoted row is last year's copy of the same
 * child, and counting both would double every class's strength.
 */
async function loadRoll(
  supabase: Awaited<ReturnType<typeof createClient>>,
  filters: AttendanceFilters,
): Promise<RollRow[]> {
  const sessionId = await reportSessionId();

  return fetchAll<RollRow>(() => {
    let query = supabase
      .from('students')
      .select(ROLL_COLUMNS)
      .eq('promoted', false)
      .order('id');

    // The selected year, not every year that has had a class of this name.
    if (sessionId) query = query.eq('academic_session_id', sessionId);

    const status = filters.studentStatus;
    if (status === 'inactive') query = query.eq('status', 'inactive');
    else if (status !== 'any') query = query.eq('status', 'active');

    if (given(filters.className)) query = query.eq('class_name', filters.className);
    if (given(filters.section)) query = query.eq('section', filters.section);
    if (given(filters.gender)) query = query.eq('gender', filters.gender);

    return query as unknown as Pageable<RollRow>;
  });
}

const displayName = (student: RollRow) => fullName(student.first_name, student.last_name);

/* -------------------------------------------------------------------------- */
/*  The aggregate                                                              */
/* -------------------------------------------------------------------------- */

const NO_FACTS: MonthFacts = {
  by_class: [],
  class_days: [],
  by_student: [],
  by_date: [],
  by_source: [],
  staff: [],
};

/**
 * The counts, tallied in Postgres.
 *
 * The RPC is named for a month but takes a window — it is the same aggregate
 * over whatever `p_from`/`p_to` say, which is what lets a term or a year be
 * reported without a second function that could disagree with this one.
 */
async function loadFacts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  period: Period,
): Promise<MonthFacts> {
  const { data, error } = await supabase.rpc('attendance_month_facts', {
    p_from: period.from,
    p_to: period.to,
    // 0546. The roll these counts are divided by is scoped to the selected
    // year, so the counts have to be too — a year-correct denominator over a
    // year-agnostic numerator is a percentage that is wrong in a new way.
    p_session_id: await reportSessionId(),
  });
  if (error) throw new Error(error.message);
  return (data ?? NO_FACTS) as MonthFacts;
}

/** Per-student counts out of the aggregate, keyed by student id. */
function tallyByStudent(facts: MonthFacts): Map<string, Tally> {
  const byStudent = new Map<string, Tally>();
  for (const row of facts.by_student) {
    const tally = byStudent.get(row.student_id) ?? { ...EMPTY_TALLY };
    tally[row.status] += row.n;
    tally.credit += creditOf(row);
    byStudent.set(row.student_id, tally);
  }
  return byStudent;
}

interface MeasuredStudent {
  student: RollRow;
  tally: Tally;
  marked: number;
  percent: number;
}

/**
 * Every child the period measured, joined to the roll the filters narrowed.
 *
 * A child with nothing marked is left out rather than shown at 0% — that
 * figure would be built from no data, and it is the difference between "was
 * away" and "was never asked about".
 */
function measured(facts: MonthFacts, roll: RollRow[]): MeasuredStudent[] {
  const byId = new Map(roll.map((student) => [student.id, student]));
  const out: MeasuredStudent[] = [];

  for (const [studentId, tally] of tallyByStudent(facts)) {
    const student = byId.get(studentId);
    if (!student) continue;
    const percent = percentOf(tally);
    if (percent === null) continue;
    out.push({
      student,
      tally,
      marked: tally.present + tally.late + tally.absent + tally.leave,
      percent,
    });
  }

  return out.sort(
    (a, b) => a.percent - b.percent || displayName(a.student).localeCompare(displayName(b.student)),
  );
}

/** The columns every per-child list starts with. */
const STUDENT_COLUMNS: AttendanceReportColumn[] = [
  { key: 'name', label: 'Student' },
  { key: 'admissionNo', label: 'Adm No.' },
  { key: 'rollNo', label: 'Roll No.', numeric: true },
  { key: 'classSection', label: 'Class-Section' },
];

type StudentCells = {
  name: string;
  admissionNo: string | null;
  rollNo: number | null;
  classSection: string;
};

const studentCells = (student: RollRow): StudentCells => ({
  name: displayName(student),
  admissionNo: student.admission_no,
  rollNo: student.roll_no,
  classSection: classSection(student.class_name, student.section),
});

/** The two columns a front office rings people from. */
const CONTACT_COLUMNS: AttendanceReportColumn[] = [
  { key: 'guardian', label: 'Guardian' },
  { key: 'phone', label: 'Phone' },
];

type ContactCells = { guardian: string | null; phone: string | null };

const contactCells = (student: RollRow): ContactCells => ({
  guardian: student.guardian_name,
  phone: student.guardian_phone || student.phone,
});

/** The sentence every percentage on every one of these reports is computed by. */
const PERCENT_CAVEAT =
  'Attendance % is (present + late) ÷ (present + late + absent + leave). A child marked late was in the room, and a day marked with a 50% status counts as half a day attended.';

const WORKING_DAY_CAVEAT =
  'A working day is a day somebody marked the register. There is no calendar of teaching days here, so an unmarked Sunday is not an absence.';

/* -------------------------------------------------------------------------- */
/*  1.1  Class Attendance Summary                                              */
/* -------------------------------------------------------------------------- */

async function classSummary(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const [facts, roll] = await Promise.all([loadFacts(supabase, period), loadRoll(supabase, filters)]);

  const strength = new Map<string, number>();
  for (const student of roll) {
    const key = keyOf(student.class_name, student.section);
    strength.set(key, (strength.get(key) ?? 0) + 1);
  }

  const tallies = new Map<string, Tally>();
  for (const row of facts.by_class) {
    const key = keyOf(row.class_name, row.section);
    const tally = tallies.get(key) ?? { ...EMPTY_TALLY };
    tally[row.status] += row.n;
    tally.credit += creditOf(row);
    tallies.set(key, tally);
  }

  const workingDays = new Map(
    facts.class_days.map((row) => [keyOf(row.class_name, row.section), row.days]),
  );

  /*
   * The aggregate covers the whole school; the roll was narrowed by the
   * filters. Intersecting on the class filter rather than on the union is
   * what keeps a class filter honest here — see the header note about
   * `attendance_month_facts` taking no class argument.
   */
  const wanted = (key: string) => {
    const [className, section] = key.split(SEP);
    if (given(filters.className) && className !== filters.className) return false;
    if (given(filters.section) && (section || null) !== filters.section) return false;
    return true;
  };

  const keys = [...new Set([...strength.keys(), ...tallies.keys()])].filter(wanted);

  const rows = keys
    .map((key) => {
      const [className, section] = key.split(SEP);
      const tally = tallies.get(key) ?? { ...EMPTY_TALLY };
      return {
        className,
        section: section || null,
        strength: strength.get(key) ?? 0,
        workingDays: workingDays.get(key) ?? 0,
        present: tally.present,
        late: tally.late,
        absent: tally.absent,
        leave: tally.leave,
        holiday: tally.holiday,
        percent: pct(percentOf(tally)),
      };
    })
    .sort(
      (a, b) =>
        a.className.localeCompare(b.className, undefined, { numeric: true }) ||
        (a.section ?? '').localeCompare(b.section ?? ''),
    );

  const school: Tally = { ...EMPTY_TALLY };
  for (const key of keys) {
    const tally = tallies.get(key);
    if (!tally) continue;
    school.present += tally.present;
    school.late += tally.late;
    school.absent += tally.absent;
    school.leave += tally.leave;
    school.holiday += tally.holiday;
    school.credit += tally.credit;
  }

  const headcount = rows.reduce((running, row) => running + row.strength, 0);
  const worst = rows.filter((row) => row.percent !== null).sort((a, b) => a.percent! - b.percent!)[0];

  return {
    reportType: 'table',
    columns: [
      { key: 'className', label: 'Class' },
      { key: 'section', label: 'Section' },
      { key: 'strength', label: 'Strength', numeric: true },
      { key: 'workingDays', label: 'Working days', numeric: true },
      { key: 'present', label: 'Present', numeric: true },
      { key: 'late', label: 'Late', numeric: true },
      { key: 'absent', label: 'Absent', numeric: true },
      { key: 'leave', label: 'Leave', numeric: true },
      { key: 'holiday', label: 'Holiday', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Class-sections', value: String(rows.length) },
      { label: 'On the roll', value: String(headcount) },
      { label: 'School attendance', value: pctText(percentOf(school)) },
      {
        label: 'Lowest class',
        value: worst ? `${classSection(worst.className, worst.section)} · ${worst.percent}%` : '—',
      },
    ],
    totals: [
      { label: 'Present', value: String(school.present) },
      { label: 'Late', value: String(school.late) },
      { label: 'Absent', value: String(school.absent) },
      { label: 'Leave', value: String(school.leave) },
    ],
    caveats: [
      PERCENT_CAVEAT,
      WORKING_DAY_CAVEAT,
      'Strength is the children on the roll now, not the number who were marked. A class that admitted a child mid-period shows the higher figure.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  1.2  Day-wise Attendance                                                   */
/* -------------------------------------------------------------------------- */

async function dayWise(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const facts = await loadFacts(supabase, period);

  const byDate = new Map<string, Tally>();
  for (const row of facts.by_date) {
    const tally = byDate.get(row.date) ?? { ...EMPTY_TALLY };
    tally[row.status] += row.n;
    tally.credit += creditOf(row);
    byDate.set(row.date, tally);
  }

  const rows = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, tally]) => ({
      date: formatDay(date),
      weekday: weekday(date),
      present: tally.present,
      late: tally.late,
      absent: tally.absent,
      leave: tally.leave,
      marked: tally.present + tally.late + tally.absent + tally.leave,
      percent: pct(percentOf(tally)),
    }));

  const measuredDays = rows.filter((row) => row.percent !== null);
  const best = [...measuredDays].sort((a, b) => b.percent! - a.percent!)[0];
  const worst = [...measuredDays].sort((a, b) => a.percent! - b.percent!)[0];
  const average =
    measuredDays.length > 0
      ? Math.round((measuredDays.reduce((sum, row) => sum + row.percent!, 0) / measuredDays.length) * 10) / 10
      : null;

  return {
    reportType: 'table',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'weekday', label: 'Day' },
      { key: 'present', label: 'Present', numeric: true },
      { key: 'late', label: 'Late', numeric: true },
      { key: 'absent', label: 'Absent', numeric: true },
      { key: 'leave', label: 'Leave', numeric: true },
      /* No Holiday column. `by_date` filters `status <> 'holiday'` in the
         database (0176), so the count could only ever be zero — and a column
         of zeroes reads as "the school never had a holiday", which is a
         stronger and wronger claim than saying nothing. */
      { key: 'marked', label: 'Marked', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Days marked', value: String(rows.length) },
      { label: 'Average of the days', value: pctText(average) },
      { label: 'Best day', value: best ? `${best.date} · ${best.percent}%` : '—' },
      { label: 'Worst day', value: worst ? `${worst.date} · ${worst.percent}%` : '—' },
    ],
    totals: [
      { label: 'Present', value: String(rows.reduce((sum, row) => sum + row.present, 0)) },
      { label: 'Absent', value: String(rows.reduce((sum, row) => sum + row.absent, 0)) },
      { label: 'Marked', value: String(rows.reduce((sum, row) => sum + row.marked, 0)) },
    ],
    caveats: [
      PERCENT_CAVEAT,
      'Whole-school figures only. The data behind this report has no class breakdown, which is why there is no class filter on it. Use the Class Attendance Summary for that.',
      'A date the school marked as a holiday and nothing else does not appear at all. The report drops holiday rows, so "days marked" counts teaching days rather than every date somebody touched the register.',
      'The average is the mean of the daily percentages. So every day counts once, no matter how many children were marked on it.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  1.3  Student Attendance Ledger                                             */
/* -------------------------------------------------------------------------- */

async function studentLedger(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const [facts, roll] = await Promise.all([loadFacts(supabase, period), loadRoll(supabase, filters)]);

  const list = measured(facts, roll);
  const threshold = resolveThreshold(filters);

  const rows = list.map((entry) => ({
    ...studentCells(entry.student),
    present: entry.tally.present,
    late: entry.tally.late,
    absent: entry.tally.absent,
    leave: entry.tally.leave,
    marked: entry.marked,
    percent: entry.percent,
  }));

  const average =
    list.length > 0
      ? Math.round((list.reduce((sum, entry) => sum + entry.percent, 0) / list.length) * 10) / 10
      : null;

  return {
    reportType: 'table',
    columns: [
      ...STUDENT_COLUMNS,
      { key: 'present', label: 'Present', numeric: true },
      { key: 'late', label: 'Late', numeric: true },
      { key: 'absent', label: 'Absent', numeric: true },
      { key: 'leave', label: 'Leave', numeric: true },
      { key: 'marked', label: 'Days measured', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Children measured', value: String(list.length) },
      { label: 'Average attendance', value: pctText(average) },
      {
        label: `Below ${threshold}%`,
        value: String(list.filter((entry) => entry.percent < threshold).length),
      },
      {
        label: 'Full attendance',
        value: String(list.filter((entry) => entry.percent === 100).length),
      },
    ],
    totals: [
      { label: 'Present marks', value: String(list.reduce((sum, e) => sum + e.tally.present, 0)) },
      { label: 'Absent marks', value: String(list.reduce((sum, e) => sum + e.tally.absent, 0)) },
    ],
    caveats: [
      PERCENT_CAVEAT,
      'Only children with at least one mark in the period appear. A child with nothing marked is unmeasured, not a 0%.',
      'Sorted lowest first, so the children who need chasing are on the first page.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  1.4  Month-wise Trend                                                      */
/* -------------------------------------------------------------------------- */

function monthWindow(anchor: string, offset: number): { month: string; from: string; to: string; label: string } {
  const [year, mon] = anchor.split('-').map(Number);
  const start = new Date(Date.UTC(year, mon - 1 - offset, 1));
  const month = `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, '0')}`;
  const lastDay = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
  return {
    month,
    from: `${month}-01`,
    to: `${month}-${String(lastDay).padStart(2, '0')}`,
    label: start.toLocaleDateString('en-IN', { month: 'short', year: '2-digit', timeZone: 'UTC' }),
  };
}

async function monthlyTrend(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();

  const requested = Number(filters.monthsBack);
  const monthsBack = Number.isFinite(requested) && requested >= 2 && requested <= 24 ? Math.round(requested) : 6;

  const anchorDate = isDate(filters.to) ? filters.to : schoolToday();
  const anchor = anchorDate.slice(0, 7);

  const windows = Array.from({ length: monthsBack }, (_, index) =>
    monthWindow(anchor, monthsBack - 1 - index),
  );

  /*
   * One aggregate call per month rather than a new RPC. Each is a cheap
   * count, this is a report page rather than a hot path, and it means the
   * trend can never disagree with the Class Summary about what a class's
   * percentage was — same facts, same `percentOf`.
   */
  const perMonth = await Promise.all(
    windows.map(async (window) => {
      const facts = await loadFacts(supabase, { from: window.from, to: window.to, label: window.label });
      const tallies = new Map<string, Tally>();
      for (const row of facts.by_class) {
        const key = keyOf(row.class_name, row.section);
        const tally = tallies.get(key) ?? { ...EMPTY_TALLY };
        tally[row.status] += row.n;
        tally.credit += creditOf(row);
        tallies.set(key, tally);
      }
      return { window, tallies };
    }),
  );

  const keys = [...new Set(perMonth.flatMap(({ tallies }) => [...tallies.keys()]))]
    .filter((key) => {
      const [className, section] = key.split(SEP);
      if (given(filters.className) && className !== filters.className) return false;
      if (given(filters.section) && (section || null) !== filters.section) return false;
      return true;
    })
    .sort(
      (a, b) =>
        a.split(SEP)[0].localeCompare(b.split(SEP)[0], undefined, { numeric: true }) ||
        a.split(SEP)[1].localeCompare(b.split(SEP)[1]),
    );

  const rows = keys.map((key) => {
    const [className, section] = key.split(SEP);
    const row: AttendanceReportRow = {
      className,
      section: section || null,
    };

    const series: (number | null)[] = [];
    for (const { window, tallies } of perMonth) {
      const value = pct(percentOf(tallies.get(key) ?? { ...EMPTY_TALLY }));
      row[`m_${window.month}`] = value;
      series.push(value);
    }

    const known = series.filter((value): value is number => value !== null);
    row.change = known.length >= 2 ? Math.round((known[known.length - 1] - known[0]) * 10) / 10 : null;
    return row;
  });

  const falling = rows.filter((row) => typeof row.change === 'number' && (row.change as number) < 0);
  const latest = perMonth[perMonth.length - 1];
  const latestSchool: Tally = { ...EMPTY_TALLY };
  if (latest) {
    for (const key of keys) {
      const tally = latest.tallies.get(key);
      if (!tally) continue;
      latestSchool.present += tally.present;
      latestSchool.late += tally.late;
      latestSchool.absent += tally.absent;
      latestSchool.leave += tally.leave;
      latestSchool.credit += tally.credit;
    }
  }

  return {
    reportType: 'table',
    columns: [
      { key: 'className', label: 'Class' },
      { key: 'section', label: 'Section' },
      ...perMonth.map(({ window }) => ({
        key: `m_${window.month}`,
        label: window.label,
        numeric: true,
      })),
      { key: 'change', label: 'Change', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Months covered', value: String(monthsBack) },
      { label: 'Class-sections', value: String(rows.length) },
      { label: `${latest?.window.label ?? '—'} school`, value: pctText(percentOf(latestSchool)) },
      { label: 'Classes that fell', value: String(falling.length) },
    ],
    totals: [],
    caveats: [
      PERCENT_CAVEAT,
      'Change is the last month with a figure minus the first. A class with only one month of data has no change to report.',
      'A blank month is a month that class marked nothing in, not a month at 0%.',
    ],
    period: {
      from: windows[0]?.from ?? anchorDate,
      to: windows[windows.length - 1]?.to ?? anchorDate,
      label: `${windows[0]?.label ?? ''} – ${windows[windows.length - 1]?.label ?? ''}`,
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  2.1  Attendance Shortage                                                   */
/* -------------------------------------------------------------------------- */

/** 75% is the figure Indian schools generally use for exam eligibility. */
function resolveThreshold(filters: AttendanceFilters): number {
  const requested = Number(filters.threshold);
  return Number.isFinite(requested) && requested > 0 && requested <= 100 ? Math.round(requested) : 75;
}

async function shortage(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const threshold = resolveThreshold(filters);
  const [facts, roll] = await Promise.all([loadFacts(supabase, period), loadRoll(supabase, filters)]);

  const list = measured(facts, roll);
  const below = list.filter((entry) => entry.percent < threshold);

  const rows = below.map((entry) => ({
    ...studentCells(entry.student),
    // Days attended, a half day counting half (0630).
    present: entry.tally.credit,
    absent: entry.tally.absent,
    marked: entry.marked,
    percent: entry.percent,
    threshold: number(threshold),
    shortfall: Math.round((threshold - entry.percent) * 10) / 10,
    ...contactCells(entry.student),
  }));

  return {
    reportType: 'table',
    columns: [
      ...STUDENT_COLUMNS,
      { key: 'present', label: 'Attended', numeric: true },
      { key: 'absent', label: 'Absent', numeric: true },
      { key: 'marked', label: 'Days measured', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
      { key: 'threshold', label: 'Threshold %', numeric: true },
      { key: 'shortfall', label: 'Short by', numeric: true },
      ...CONTACT_COLUMNS,
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: `Below ${threshold}%`, value: String(below.length) },
      { label: 'Children measured', value: String(list.length) },
      {
        label: 'Share of the roll',
        value: list.length > 0 ? `${Math.round((below.length / list.length) * 1000) / 10}%` : '—',
      },
      { label: 'Lowest', value: below.length > 0 ? `${below[0].percent}%` : '—' },
    ],
    totals: [],
    caveats: [
      PERCENT_CAVEAT,
      `The threshold is a convention, not a rule this product invented — ${threshold}% is what this run used, and it is printed on every row so the list is never an accusation with no standard attached.`,
      'Children with nothing marked are not listed. They are unmeasured, not defaulters.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  2.2  Irregular Attendance                                                  */
/* -------------------------------------------------------------------------- */

interface ConsecutiveFactRow {
  student_id: string;
  start_date: string;
  end_date: string;
  days: number;
}

async function irregular(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);

  const requested = Number(filters.minDays);
  const minDays = Number.isFinite(requested) && requested > 0 && requested <= 60 ? Math.round(requested) : 3;

  const [{ data, error }, roll] = await Promise.all([
    supabase.rpc('attendance_consecutive_absences', {
      p_from: period.from,
      p_to: period.to,
      p_min_days: minDays,
      // 0546 — see `loadFacts`. A streak is only a streak within one year.
      p_session_id: await reportSessionId(),
    }),
    loadRoll(supabase, filters),
  ]);
  if (error) throw new Error(error.message);

  const byId = new Map(roll.map((student) => [student.id, student]));

  const runs = ((data ?? []) as ConsecutiveFactRow[])
    .filter((row) => row.days >= minDays && byId.has(row.student_id))
    .sort((a, b) => b.days - a.days || b.end_date.localeCompare(a.end_date));

  const rows = runs.map((run) => {
    const student = byId.get(run.student_id)!;
    return {
      ...studentCells(student),
      days: run.days,
      from: formatDay(run.start_date),
      to: formatDay(run.end_date),
      ...contactCells(student),
    };
  });

  const distinct = new Set(runs.map((run) => run.student_id));
  const longest = runs[0];

  return {
    reportType: 'table',
    columns: [
      ...STUDENT_COLUMNS,
      { key: 'days', label: 'Days in a row', numeric: true },
      { key: 'from', label: 'From' },
      { key: 'to', label: 'To' },
      ...CONTACT_COLUMNS,
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Runs found', value: String(runs.length) },
      { label: 'Children involved', value: String(distinct.size) },
      { label: 'Minimum run', value: `${minDays} days` },
      { label: 'Longest run', value: longest ? `${longest.days} days` : '—' },
    ],
    totals: [],
    caveats: [
      'A run counts days that were marked, consecutively. A gap where nobody marked the register does not break a run and is not counted into it.',
      'One child can appear more than once — two separate runs in the period are two rows.',
      `A shorter run than ${minDays} days is a bad week rather than a pattern, which is why the floor is a control rather than a constant.`,
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  2.3  Daily Absentee List                                                   */
/* -------------------------------------------------------------------------- */

interface MarkRow {
  student_id: string;
  date: string;
  status: AttendanceStatus;
  class_name: string | null;
  section: string | null;
  source: 'manual' | 'device';
  first_in: string | null;
  remark: string | null;
}

const MARK_COLUMNS = 'student_id, date, status, class_name, section, source, first_in, remark';

/** Register rows for a window, paged to exhaustion and ordered so paging is stable. */
async function loadMarks(
  supabase: Awaited<ReturnType<typeof createClient>>,
  period: Period,
  filters: AttendanceFilters,
  statuses?: AttendanceStatus[],
): Promise<MarkRow[]> {
  const sessionId = await reportSessionId();

  return fetchAll<MarkRow>(() => {
    let query = supabase
      .from('attendance')
      .select(MARK_COLUMNS)
      .gte('date', period.from)
      .lte('date', period.to)
      .order('date')
      .order('student_id');

    if (sessionId) query = query.eq('academic_session_id', sessionId);

    if (given(filters.className)) query = query.eq('class_name', filters.className);
    if (given(filters.section)) query = query.eq('section', filters.section);
    if (statuses && statuses.length === 1) query = query.eq('status', statuses[0]);
    else if (statuses && statuses.length > 1) query = query.in('status', statuses);

    return query as unknown as Pageable<MarkRow>;
  });
}

const ABSENTEE_STATUSES: Record<string, AttendanceStatus[]> = {
  absent: ['absent'],
  leave: ['leave'],
  'absent-leave': ['absent', 'leave'],
};

const STATUS_LABEL: Record<AttendanceStatus, string> = {
  present: 'Present',
  late: 'Late',
  absent: 'Absent',
  leave: 'On leave',
  holiday: 'Holiday',
};

async function absentees(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolveDate(filters);
  const wanted = ABSENTEE_STATUSES[filters.status ?? ''] ?? ABSENTEE_STATUSES.absent;

  const [marks, roll, allMarks] = await Promise.all([
    loadMarks(supabase, period, filters, wanted),
    loadRoll(supabase, filters),
    loadMarks(supabase, period, filters),
  ]);

  const byId = new Map(roll.map((student) => [student.id, student]));

  const rows = marks
    .filter((mark) => byId.has(mark.student_id))
    .map((mark) => {
      const student = byId.get(mark.student_id)!;
      return {
        ...studentCells(student),
        status: STATUS_LABEL[mark.status],
        ...contactCells(student),
        remark: mark.remark,
        source: mark.source === 'device' ? 'Platform' : 'Marked by hand',
      };
    })
    .sort(
      (a, b) =>
        String(a.classSection).localeCompare(String(b.classSection), undefined, { numeric: true }) ||
        String(a.name).localeCompare(String(b.name)),
    );

  const marked = allMarks.filter((mark) => byId.has(mark.student_id));
  const absentCount = marked.filter((mark) => mark.status === 'absent').length;
  const leaveCount = marked.filter((mark) => mark.status === 'leave').length;
  const classesAffected = new Set(rows.map((row) => row.classSection)).size;

  return {
    reportType: 'table',
    columns: [
      ...STUDENT_COLUMNS,
      { key: 'status', label: 'Status' },
      ...CONTACT_COLUMNS,
      { key: 'remark', label: 'Remark' },
      { key: 'source', label: 'Recorded by' },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'On this list', value: String(rows.length) },
      { label: 'Absent that day', value: String(absentCount) },
      { label: 'On leave that day', value: String(leaveCount) },
      { label: 'Class-sections affected', value: String(classesAffected) },
    ],
    totals: [],
    caveats: [
      'One date, and only children whose register was actually marked that day. A class-section nobody marked adds nobody. See the Register Not Marked report for which those were.',
      'Phone is the guardian’s number. If no guardian number is on file, the student’s own number is shown.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  2.4  Late Comers                                                           */
/* -------------------------------------------------------------------------- */

async function lateComers(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolveRowPeriod(filters);

  const [marks, roll] = await Promise.all([
    loadMarks(supabase, period, filters, ['late']),
    loadRoll(supabase, filters),
  ]);

  const byId = new Map(roll.map((student) => [student.id, student]));

  interface Streak {
    student: RollRow;
    times: number;
    first: string;
    last: string;
    lastArrival: string | null;
  }

  const perStudent = new Map<string, Streak>();
  for (const mark of marks) {
    const student = byId.get(mark.student_id);
    if (!student) continue;
    const entry = perStudent.get(mark.student_id);
    if (!entry) {
      perStudent.set(mark.student_id, {
        student,
        times: 1,
        first: mark.date,
        last: mark.date,
        lastArrival: mark.first_in,
      });
      continue;
    }
    entry.times += 1;
    if (mark.date < entry.first) entry.first = mark.date;
    if (mark.date >= entry.last) {
      entry.last = mark.date;
      entry.lastArrival = mark.first_in;
    }
  }

  const list = [...perStudent.values()].sort(
    (a, b) => b.times - a.times || displayName(a.student).localeCompare(displayName(b.student)),
  );

  const rows = list.map((entry) => ({
    ...studentCells(entry.student),
    times: entry.times,
    first: formatDay(entry.first),
    last: formatDay(entry.last),
    lastArrival: clockTime(entry.lastArrival),
    ...contactCells(entry.student),
  }));

  return {
    reportType: 'table',
    columns: [
      ...STUDENT_COLUMNS,
      { key: 'times', label: 'Times late', numeric: true },
      { key: 'first', label: 'First late on' },
      { key: 'last', label: 'Last late on' },
      { key: 'lastArrival', label: 'Arrived (last time)' },
      ...CONTACT_COLUMNS,
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Children late at least once', value: String(list.length) },
      { label: 'Late marks in the period', value: String(marks.length) },
      { label: 'Most often', value: list[0] ? `${list[0].times} times` : '—' },
      { label: 'Days covered', value: String(daysBetween(period.from, period.to)) },
    ],
    totals: [{ label: 'Late marks', value: String(marks.length) }],
    caveats: [
      'Late is a status somebody chose on the register, or a platform punch after the school’s cut-off. This report counts the mark. It does not decide again who was late.',
      'Arrival time is blank on a day that was marked by hand. There is no punch behind it to read a time from.',
      `Reads the register row by row, so the window is capped at ${MAX_ROW_DAYS} days.`,
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  2.5  Full Attendance                                                       */
/* -------------------------------------------------------------------------- */

async function perfectAttendance(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);

  const requestedMin = Number(filters.minMarked);
  const minMarked = Number.isFinite(requestedMin) && requestedMin > 0 ? Math.round(requestedMin) : 1;

  const [facts, roll] = await Promise.all([loadFacts(supabase, period), loadRoll(supabase, filters)]);

  const list = measured(facts, roll);
  const honoured = list
    .filter((entry) => entry.percent === 100 && entry.marked >= minMarked)
    .sort(
      (a, b) => b.marked - a.marked || displayName(a.student).localeCompare(displayName(b.student)),
    );

  const rows = honoured.map((entry) => ({
    ...studentCells(entry.student),
    marked: entry.marked,
    present: entry.tally.present,
    late: entry.tally.late,
    percent: entry.percent,
  }));

  return {
    reportType: 'table',
    columns: [
      ...STUDENT_COLUMNS,
      { key: 'marked', label: 'Days measured', numeric: true },
      { key: 'present', label: 'Present', numeric: true },
      { key: 'late', label: 'Late', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Full attendance', value: String(honoured.length) },
      { label: 'Children measured', value: String(list.length) },
      {
        label: 'Share of the roll',
        value: list.length > 0 ? `${Math.round((honoured.length / list.length) * 1000) / 10}%` : '—',
      },
      { label: 'Minimum days', value: String(minMarked) },
    ],
    totals: [],
    caveats: [
      'A child marked late still counts as having attended. The register says so, and this list follows the register instead of making a stricter rule for the assembly.',
      `Only children measured on at least ${minMarked} day${minMarked === 1 ? '' : 's'} appear, so somebody marked present once on their first day is not read out beside somebody who never missed a morning.`,
      'The Late column is there on purpose. It is what lets a school hand out two lists: never absent, and never absent or late.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  3.1  Register Not Marked                                                   */
/* -------------------------------------------------------------------------- */

async function unmarkedDays(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolveRowPeriod(filters);

  /*
   * Deliberately unfiltered by class: "which days did the school run" has to
   * be answered from the whole school before any one class can be said to have
   * missed one of them. The class filter is applied to the rows below.
   */
  const marks = await loadMarks(supabase, period, {});

  const schoolDays = new Set<string>();
  const perClass = new Map<string, Set<string>>();

  for (const mark of marks) {
    if (mark.status !== 'holiday') schoolDays.add(mark.date);
    const key = keyOf(mark.class_name, mark.section);
    const dates = perClass.get(key) ?? new Set<string>();
    dates.add(mark.date);
    perClass.set(key, dates);
  }

  const wantedKeys = [...perClass.keys()].filter((key) => {
    const [className, section] = key.split(SEP);
    if (given(filters.className) && className !== filters.className) return false;
    if (given(filters.section) && (section || null) !== filters.section) return false;
    return true;
  });

  const ordered = [...schoolDays].sort();

  const rows = wantedKeys
    .map((key) => {
      const [className, section] = key.split(SEP);
      const marked = perClass.get(key) ?? new Set<string>();
      const missing = ordered.filter((date) => !marked.has(date));
      return {
        className,
        section: section || null,
        schoolDays: ordered.length,
        markedDays: ordered.filter((date) => marked.has(date)).length,
        missed: missing.length,
        dates:
          missing.length === 0
            ? null
            : missing.slice(0, 12).map(formatDay).join(', ') +
              (missing.length > 12 ? ` … and ${missing.length - 12} more` : ''),
      };
    })
    .sort(
      (a, b) =>
        b.missed - a.missed ||
        a.className.localeCompare(b.className, undefined, { numeric: true }) ||
        (a.section ?? '').localeCompare(b.section ?? ''),
    );

  const complete = rows.filter((row) => row.missed === 0).length;

  return {
    reportType: 'table',
    columns: [
      { key: 'className', label: 'Class' },
      { key: 'section', label: 'Section' },
      { key: 'schoolDays', label: 'Days the school ran', numeric: true },
      { key: 'markedDays', label: 'Days marked', numeric: true },
      { key: 'missed', label: 'Days missed', numeric: true },
      { key: 'dates', label: 'Dates with no register' },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Class-sections', value: String(rows.length) },
      { label: 'Kept in full', value: String(complete) },
      { label: 'Days the school ran', value: String(ordered.length) },
      { label: 'Total gaps', value: String(rows.reduce((sum, row) => sum + row.missed, 0)) },
    ],
    totals: [],
    caveats: [
      '"A day the school ran" is any date on which some class marked something other than a holiday. That is the only signal there is — this product keeps no calendar of teaching days.',
      'A class-section that marked nothing in the whole period does not appear here. There is nothing to file the gap against. A class with zero working days shows up on the Class Attendance Summary instead.',
      'A class created part-way through the period will look as though it missed the days before it existed. Read the dates, not just the count.',
      `Reads the register row by row, so the window is capped at ${MAX_ROW_DAYS} days.`,
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  3.2  Manual vs Biometric                                                   */
/* -------------------------------------------------------------------------- */

async function sourceMix(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolveRowPeriod(filters);
  const marks = await loadMarks(supabase, period, filters);

  const byDate = new Map<string, { manual: number; device: number }>();
  for (const mark of marks) {
    const point = byDate.get(mark.date) ?? { manual: 0, device: 0 };
    point[mark.source] += 1;
    byDate.set(mark.date, point);
  }

  const rows = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, point]) => {
      const total = point.manual + point.device;
      return {
        date: formatDay(date),
        weekday: weekday(date),
        manual: point.manual,
        device: point.device,
        total,
        share: total > 0 ? Math.round((point.device / total) * 1000) / 10 : null,
      };
    });

  const manual = rows.reduce((sum, row) => sum + row.manual, 0);
  const device = rows.reduce((sum, row) => sum + row.device, 0);
  const total = manual + device;

  return {
    reportType: 'table',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'weekday', label: 'Day' },
      { key: 'manual', label: 'Marked by hand', numeric: true },
      { key: 'device', label: 'From a platform', numeric: true },
      { key: 'total', label: 'Marks', numeric: true },
      { key: 'share', label: 'Platform share %', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Marks in the period', value: String(total) },
      { label: 'From platforms', value: String(device) },
      {
        label: 'Platform share',
        value: total > 0 ? `${Math.round((device / total) * 1000) / 10}%` : '—',
      },
      { label: 'Days with any marking', value: String(rows.length) },
    ],
    totals: [
      { label: 'By hand', value: String(manual) },
      { label: 'By platform', value: String(device) },
    ],
    caveats: [
      'The source is the register row’s own stamp, written when the row was created. A punch that was later corrected by hand keeps whichever source the correction left on it.',
      'A day sitting at 0% platform share, on a school that has platforms, is usually a platform that stopped talking. The Platform Activity report is where to check that.',
      `Reads the register row by row, so the window is capped at ${MAX_ROW_DAYS} days.`,
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  3.3  Biometric Enrolment Gap                                               */
/* -------------------------------------------------------------------------- */

interface EnrolmentRow {
  staff_id: string | null;
  student_id: string | null;
  device_pin: string;
}

interface StaffRosterRow {
  id: string;
  first_name: string;
  last_name: string | null;
  employee_no: string | null;
  department: string | null;
  status: string;
}

async function enrolmentGap(
  filters: AttendanceFilters,
  scope: AttendanceScope,
): Promise<AttendanceReportResult> {
  const supabase = await createClient();

  const who = filters.who === 'students' || filters.who === 'staff' ? filters.who : 'both';
  const wantStudents = who !== 'staff';
  /* The staffroom half is dropped outright for a caller who may not read it,
     rather than shown as an empty section that reads like "nobody works here". */
  const wantStaff = who !== 'students' && scope.staff;
  const enrolled = filters.enrolled === 'yes' || filters.enrolled === 'any' ? filters.enrolled : 'no';

  const [roll, staff, enrolments] = await Promise.all([
    wantStudents ? loadRoll(supabase, filters) : Promise.resolve([] as RollRow[]),
    wantStaff
      ? fetchAll<StaffRosterRow>(() =>
          supabase
            .from('staff')
            .select('id, first_name, last_name, employee_no, department, status')
            .eq('status', 'active')
            .order('id') as unknown as Pageable<StaffRosterRow>,
        )
      : Promise.resolve([] as StaffRosterRow[]),
    fetchAll<EnrolmentRow>(() =>
      supabase
        .from('biometric_enrolments')
        .select('staff_id, student_id, device_pin')
        .order('id') as unknown as Pageable<EnrolmentRow>,
    ),
  ]);

  const pinByStudent = new Map<string, string>();
  const pinByStaff = new Map<string, string>();
  for (const row of enrolments) {
    if (row.student_id) pinByStudent.set(row.student_id, row.device_pin);
    if (row.staff_id) pinByStaff.set(row.staff_id, row.device_pin);
  }

  const keep = (pin: string | undefined) =>
    enrolled === 'any' ? true : enrolled === 'yes' ? Boolean(pin) : !pin;

  const studentRows = roll
    .filter((student) => keep(pinByStudent.get(student.id)))
    .map((student) => ({
      who: 'Student',
      name: displayName(student),
      idNo: student.admission_no,
      belongsTo: classSection(student.class_name, student.section),
      pin: pinByStudent.get(student.id) ?? null,
      enrolled: pinByStudent.has(student.id) ? 'Yes' : 'No',
    }));

  const staffRows = staff
    .filter((employee) => keep(pinByStaff.get(employee.id)))
    .map((employee) => ({
      who: 'Staff',
      name: fullName(employee.first_name, employee.last_name),
      idNo: employee.employee_no,
      belongsTo: employee.department,
      pin: pinByStaff.get(employee.id) ?? null,
      enrolled: pinByStaff.has(employee.id) ? 'Yes' : 'No',
    }));

  const rows = [...staffRows, ...studentRows].sort(
    (a, b) => a.who.localeCompare(b.who) || String(a.belongsTo ?? '').localeCompare(String(b.belongsTo ?? '')) || a.name.localeCompare(b.name),
  );

  const studentsMissing = roll.filter((student) => !pinByStudent.has(student.id)).length;
  const staffMissing = staff.filter((employee) => !pinByStaff.has(employee.id)).length;

  const caveats = [
    'A PIN is what a platform knows somebody by. Without one, no punch from any device can ever be filed against them — they can only ever be marked by hand.',
    'A PIN is one shared number list on the platform, so one number cannot mean a teacher and a child at the same time. Also, enrolling somebody does not by itself put their fingerprint or face on the platform.',
  ];
  if (who !== 'students' && !scope.staff) {
    caveats.push(
      'The staffroom half of this report is not shown. Reading who is enrolled on a platform is a staff record, and this login covers the children’s register only.',
    );
  }

  return {
    reportType: 'table',
    columns: [
      { key: 'who', label: 'Who' },
      { key: 'name', label: 'Name' },
      { key: 'idNo', label: 'Adm / Emp No.' },
      { key: 'belongsTo', label: 'Class or department' },
      { key: 'pin', label: 'Device PIN' },
      { key: 'enrolled', label: 'Enrolled' },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Students with no PIN', value: String(studentsMissing) },
      { label: 'Staff with no PIN', value: scope.staff ? String(staffMissing) : '—' },
      { label: 'Students enrolled', value: String(pinByStudent.size) },
      { label: 'Staff enrolled', value: scope.staff ? String(pinByStaff.size) : '—' },
    ],
    totals: [],
    caveats,
    period: null,
  };
}

/* -------------------------------------------------------------------------- */
/*  3.4  Terminal Activity                                                     */
/* -------------------------------------------------------------------------- */

interface DeviceRow {
  label: string;
  serial_no: string;
  is_active: boolean;
  last_seen_at: string | null;
  last_punch_at: string | null;
  punch_count: number;
  device_name: string | null;
  firmware: string | null;
  user_count: number | null;
  fingerprint_count: number | null;
  face_count: number | null;
  realtime: boolean;
  poll_seconds: number;
}

/** Days since an instant, or null. */
function daysSince(instant: string | null): number | null {
  if (!instant) return null;
  const at = Date.parse(instant);
  if (Number.isNaN(at)) return null;
  return Math.floor((Date.now() - at) / 86_400_000);
}

async function deviceActivity(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from('biometric_devices')
    .select(
      'label, serial_no, is_active, last_seen_at, last_punch_at, punch_count, device_name, firmware, user_count, fingerprint_count, face_count, realtime, poll_seconds',
    )
    .order('label');
  if (error) throw new Error(error.message);

  const wanted = (device: DeviceRow) =>
    filters.deviceStatus === 'active'
      ? device.is_active
      : filters.deviceStatus === 'inactive'
        ? !device.is_active
        : true;

  const devices = ((data ?? []) as DeviceRow[]).filter(wanted);

  const rows = devices.map((device) => {
    const silentFor = daysSince(device.last_seen_at);
    return {
      label: device.label,
      serial: device.serial_no,
      active: device.is_active ? 'Yes' : 'No',
      lastSeen: device.last_seen_at
        ? `${formatDay(device.last_seen_at.slice(0, 10))} ${clockTime(device.last_seen_at) ?? ''}`.trim()
        : null,
      silentFor,
      lastPunch: device.last_punch_at
        ? `${formatDay(device.last_punch_at.slice(0, 10))} ${clockTime(device.last_punch_at) ?? ''}`.trim()
        : null,
      punches: device.punch_count,
      users: device.user_count,
      fingerprints: device.fingerprint_count,
      faces: device.face_count,
      firmware: device.firmware ?? device.device_name,
      mode: device.realtime ? 'Realtime' : `Polls every ${device.poll_seconds}s`,
    };
  });

  const today = schoolToday();
  const seenToday = devices.filter((device) => device.last_seen_at?.slice(0, 10) === today).length;
  const silent = rows.filter((row) => row.silentFor !== null && row.silentFor >= 7).length;
  const neverSeen = devices.filter((device) => !device.last_seen_at).length;

  return {
    reportType: 'table',
    columns: [
      { key: 'label', label: 'Platform' },
      { key: 'serial', label: 'Serial' },
      { key: 'active', label: 'Enabled' },
      { key: 'lastSeen', label: 'Last spoke' },
      { key: 'silentFor', label: 'Silent (days)', numeric: true },
      { key: 'lastPunch', label: 'Last punch' },
      { key: 'punches', label: 'Punches sent', numeric: true },
      { key: 'users', label: 'Users on device', numeric: true },
      { key: 'fingerprints', label: 'Fingerprints', numeric: true },
      { key: 'faces', label: 'Faces', numeric: true },
      { key: 'firmware', label: 'Firmware' },
      { key: 'mode', label: 'Mode' },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Platforms', value: String(devices.length) },
      { label: 'Spoke today', value: String(seenToday) },
      { label: 'Silent a week or more', value: String(silent) },
      { label: 'Never seen', value: String(neverSeen) },
    ],
    totals: [
      { label: 'Punches sent', value: String(devices.reduce((sum, d) => sum + (d.punch_count ?? 0), 0)) },
    ],
    caveats: [
      'Nothing here can open a connection to a platform. A device sits on the school’s LAN with no listening port and polls this app. "Last spoke" is the last time it did, which is the only liveness signal there is.',
      'Firmware and the counts beside it are read off the platform’s own replies, never typed by an office. Blank means the device has not said yet.',
      '"Punches sent" is that platform’s lifetime total, not a figure for the period. This report has no date window, because a device roster does not have one.',
    ],
    period: null,
  };
}

/* -------------------------------------------------------------------------- */
/*  4.x  Staff attendance                                                      */
/* -------------------------------------------------------------------------- */

interface StaffDayFactRow {
  staff_id: string;
  date: string;
  status: 'present' | 'absent' | 'leave' | 'holiday';
  first_in: string | null;
  last_out: string | null;
  punches: number;
  /**
   * The derived half — 0382. Null throughout on a day nobody had a shift for,
   * which is every day recorded before a school set its roster up. A reader
   * that treats null `late_minutes` as zero reports perfect punctuality for a
   * school that has simply never said when the day starts.
   */
  shift_id: string | null;
  expected_in: string | null;
  late_minutes: number | null;
  worked_minutes: number | null;
  day_value: number | null;
  is_weekly_off: boolean;
}

interface StaffPerson {
  id: string;
  first_name: string;
  last_name: string | null;
  employee_no: string | null;
  department: string | null;
  department_id: string | null;
}

async function loadStaffRoster(
  supabase: Awaited<ReturnType<typeof createClient>>,
  filters: AttendanceFilters,
): Promise<StaffPerson[]> {
  return fetchAll<StaffPerson>(() => {
    let query = supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department, department_id')
      .eq('status', 'active')
      .order('id');
    if (given(filters.departmentId)) query = query.eq('department_id', filters.departmentId);
    if (given(filters.staffId)) query = query.eq('id', filters.staffId);
    return query as unknown as Pageable<StaffPerson>;
  });
}

async function loadStaffDays(
  supabase: Awaited<ReturnType<typeof createClient>>,
  period: Period,
): Promise<StaffDayFactRow[]> {
  return fetchAll<StaffDayFactRow>(
    () =>
      supabase
        .from('staff_attendance_days')
        .select(
          'staff_id, date, status, first_in, last_out, punches, shift_id, expected_in, late_minutes, worked_minutes, day_value, is_weekly_off',
        )
        .gte('date', period.from)
        .lte('date', period.to)
        .order('date')
        .order('staff_id') as unknown as Pageable<StaffDayFactRow>,
  );
}

/**
 * The staffroom's percentage.
 *
 * Present over the days that were RECORDED, and holidays are excluded from
 * both halves. This is not the children's `percentOf`, and the difference is
 * deliberate: an unmarked child defaults to present on a register a teacher
 * fills in from a room they can see, while an employee with no row has not
 * been marked absent — they have not been seen. Turning that silence into an
 * absence is how a payroll deduction gets made for a day somebody worked.
 *
 * The numerator is credit since 0630, not the present count: a present day
 * worth half — a Half Day status, or the shift rules' half day (0382) — counts
 * half, exactly as payroll now charges it.
 */
function staffPercent(credit: number, present: number, absent: number, leave: number): number | null {
  const recorded = present + absent + leave;
  if (recorded === 0) return null;
  return Math.round((credit / recorded) * 1000) / 10;
}

const STAFF_CAVEATS = [
  'A day with no row means "no record", not an absence. Nobody sits and marks staff attendance — the platform does. So silence means the person was not seen, which is not the same as not being there.',
  'Attendance % is present ÷ (present + absent + leave), over the days that were actually recorded. Holidays are in neither half. A present day worth half — a 50% status or a shift-rule half day — counts as half.',
];

async function staffSummary(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const [roster, days] = await Promise.all([
    loadStaffRoster(supabase, filters),
    loadStaffDays(supabase, period),
  ]);

  const byId = new Map(roster.map((person) => [person.id, person]));

  interface StaffTally {
    present: number;
    absent: number;
    leave: number;
    holiday: number;
    /** Present days as worked, a half day counting half (0630). */
    credit: number;
    firstInMinutes: number[];
  }

  const tallies = new Map<string, StaffTally>();
  for (const day of days) {
    if (!byId.has(day.staff_id)) continue;
    const tally =
      tallies.get(day.staff_id) ??
      { present: 0, absent: 0, leave: 0, holiday: 0, credit: 0, firstInMinutes: [] };
    tally[day.status] += 1;
    tally.credit += attendanceCredit(day.status, day.day_value);
    const minutes = schoolMinutes(day.first_in);
    if (minutes !== null) tally.firstInMinutes.push(minutes);
    tallies.set(day.staff_id, tally);
  }

  const rows = roster
    .map((person) => {
      const tally = tallies.get(person.id) ?? {
        present: 0,
        absent: 0,
        leave: 0,
        holiday: 0,
        credit: 0,
        firstInMinutes: [] as number[],
      };
      const recorded = tally.present + tally.absent + tally.leave;
      const average =
        tally.firstInMinutes.length > 0
          ? Math.round(
              tally.firstInMinutes.reduce((sum, value) => sum + value, 0) / tally.firstInMinutes.length,
            )
          : null;
      return {
        name: fullName(person.first_name, person.last_name),
        employeeNo: person.employee_no,
        department: person.department,
        present: tally.present,
        absent: tally.absent,
        leave: tally.leave,
        holiday: tally.holiday,
        recorded,
        percent: pct(staffPercent(tally.credit, tally.present, tally.absent, tally.leave)),
        averageIn: average === null ? null : minutesAsClock(average),
      };
    })
    .sort(
      (a, b) =>
        (a.percent ?? 101) - (b.percent ?? 101) || a.name.localeCompare(b.name),
    );

  const totalPresent = rows.reduce((sum, row) => sum + row.present, 0);
  // From the tallies rather than the rows, so the rows carry only what the
  // columns print. Same people: `tallies` holds only staff on the roster.
  const totalCredit = [...tallies.values()].reduce((sum, tally) => sum + tally.credit, 0);
  const totalAbsent = rows.reduce((sum, row) => sum + row.absent, 0);
  const totalLeave = rows.reduce((sum, row) => sum + row.leave, 0);
  const neverRecorded = rows.filter((row) => row.recorded === 0).length;

  return {
    reportType: 'table',
    columns: [
      { key: 'name', label: 'Employee' },
      { key: 'employeeNo', label: 'Emp No.' },
      { key: 'department', label: 'Department' },
      { key: 'present', label: 'Present', numeric: true },
      { key: 'absent', label: 'Absent', numeric: true },
      { key: 'leave', label: 'Leave', numeric: true },
      { key: 'holiday', label: 'Holiday', numeric: true },
      { key: 'recorded', label: 'Days recorded', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
      { key: 'averageIn', label: 'Average first in' },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Employees', value: String(rows.length) },
      { label: 'Never recorded', value: String(neverRecorded) },
      { label: 'Staffroom attendance', value: pctText(staffPercent(totalCredit, totalPresent, totalAbsent, totalLeave)) },
      { label: 'Days covered', value: String(daysBetween(period.from, period.to)) },
    ],
    totals: [
      { label: 'Present', value: String(totalPresent) },
      { label: 'Absent', value: String(totalAbsent) },
      { label: 'Leave', value: String(totalLeave) },
    ],
    caveats: [
      ...STAFF_CAVEATS,
      'Every active employee is listed, including those with nothing recorded. A person the platforms have never seen is exactly what this report is for.',
      'Average first-in is the average over the days that have a punch, in school time. It is not a shift, and it is deliberately never added up into hours worked.',
    ],
    period,
  };
}

async function staffDayWise(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const [roster, days] = await Promise.all([
    loadStaffRoster(supabase, filters),
    loadStaffDays(supabase, period),
  ]);

  const byId = new Set(roster.map((person) => person.id));
  const headcount = roster.length;

  const byDate = new Map<
    string,
    { present: number; absent: number; leave: number; holiday: number; credit: number }
  >();
  for (const day of days) {
    if (!byId.has(day.staff_id)) continue;
    const point = byDate.get(day.date) ?? { present: 0, absent: 0, leave: 0, holiday: 0, credit: 0 };
    point[day.status] += 1;
    point.credit += attendanceCredit(day.status, day.day_value);
    byDate.set(day.date, point);
  }

  const rows = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, point]) => {
      const recorded = point.present + point.absent + point.leave;
      return {
        date: formatDay(date),
        weekday: weekday(date),
        present: point.present,
        absent: point.absent,
        leave: point.leave,
        holiday: point.holiday,
        recorded,
        headcount,
        noRecord: headcount - (recorded + point.holiday),
        percent: pct(staffPercent(point.credit, point.present, point.absent, point.leave)),
      };
    });

  const measuredRows = rows.filter((row) => row.percent !== null);
  const average =
    measuredRows.length > 0
      ? Math.round((measuredRows.reduce((sum, row) => sum + row.percent!, 0) / measuredRows.length) * 10) / 10
      : null;

  return {
    reportType: 'table',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'weekday', label: 'Day' },
      { key: 'present', label: 'Present', numeric: true },
      { key: 'absent', label: 'Absent', numeric: true },
      { key: 'leave', label: 'Leave', numeric: true },
      { key: 'holiday', label: 'Holiday', numeric: true },
      { key: 'recorded', label: 'Recorded', numeric: true },
      { key: 'noRecord', label: 'No record', numeric: true },
      { key: 'headcount', label: 'On the books', numeric: true },
      { key: 'percent', label: 'Attendance %', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Days with records', value: String(rows.length) },
      { label: 'Average of the days', value: pctText(average) },
      { label: 'On the books', value: String(headcount) },
      {
        label: 'Largest gap',
        value: rows.length > 0 ? `${Math.max(...rows.map((row) => row.noRecord))} unseen` : '—',
      },
    ],
    totals: [
      { label: 'Present', value: String(rows.reduce((sum, row) => sum + row.present, 0)) },
      { label: 'Absent', value: String(rows.reduce((sum, row) => sum + row.absent, 0)) },
    ],
    caveats: [
      ...STAFF_CAVEATS,
      '"No record" is today’s headcount minus everybody with a row that day, holidays included. A big number there usually means a platform was down — not that the staffroom stayed home.',
      '"On the books" is today’s active headcount, applied to every past date. There is no old roster to read. On a period that covers a resignation, it will be slightly out.',
    ],
    period,
  };
}

/**
 * Late arrivals — against each person's own shift where they have one, and
 * against the typed cut-off where they do not.
 *
 * Until 0382 the cut-off was the ONLY answer: one number, typed per report run,
 * the same for a teacher and a night watchman, stored nowhere and read by
 * nothing else. It survives as the fallback rather than being removed, because
 * a school that has not built a roster yet still wants this report and a
 * screen that refuses until Settings has been visited is a screen that gets
 * worked around.
 *
 * Where a shift exists the arithmetic is not repeated here. `late_minutes` is
 * on the day row, computed by the trigger from the shift in force ON THAT DATE
 * and with the grace already taken off — so this report and the staff register
 * cannot drift, and neither of them changes its mind about March when somebody
 * edits a shift in June.
 */
async function staffLate(filters: AttendanceFilters): Promise<AttendanceReportResult> {
  const supabase = await createClient();
  const period = resolvePeriod(filters);
  const cutOff = cutOffMinutes(filters.lateAfter, DEFAULT_LATE_AFTER);

  const [roster, days, shiftName] = await Promise.all([
    loadStaffRoster(supabase, filters),
    loadStaffDays(supabase, period),
    shiftNames(),
  ]);

  const byId = new Map(roster.map((person) => [person.id, person]));

  const late = days
    .flatMap((day) => {
      const person = byId.get(day.staff_id);
      if (!person) return [];

      const minutes = schoolMinutes(day.first_in);
      if (minutes === null) return [];

      /*
       * A weekly off is not a late arrival. Somebody covering an exam Saturday
       * punched in at ten against a shift they do not work, and listing that as
       * a delay is how a report loses its reader.
       */
      if (day.is_weekly_off) return [];

      const rostered = day.shift_id !== null && day.late_minutes !== null;
      const lateBy = rostered ? day.late_minutes! : minutes - cutOff;
      if (lateBy <= 0) return [];

      const out = schoolMinutes(day.last_out);
      return [
        {
          person,
          date: day.date,
          minutes,
          lateBy,
          rostered,
          shift: day.shift_id ? (shiftName.get(day.shift_id) ?? 'Unknown shift') : null,
          expectedIn: day.expected_in,
          firstIn: day.first_in,
          lastOut: day.last_out,
          workedMinutes: day.worked_minutes,
          dayValue: day.day_value,
          spanMinutes: out !== null && out > minutes ? out - minutes : null,
          punches: day.punches,
        },
      ];
    })
    .sort((a, b) => b.lateBy - a.lateBy || a.date.localeCompare(b.date));

  // Which half of the report is measured against a real roster, and which is
  // still being judged by a number somebody typed into a box this morning.
  const rostered = late.filter((entry) => entry.rostered).length;

  const rows = late.map((entry) => ({
    date: formatDay(entry.date),
    weekday: weekday(entry.date),
    name: fullName(entry.person.first_name, entry.person.last_name),
    employeeNo: entry.person.employee_no,
    department: entry.person.department,
    shift: entry.shift,
    dueIn: entry.expectedIn ? clockTime(entry.expectedIn) : minutesAsClock(cutOff),
    firstIn: clockTime(entry.firstIn),
    lateBy: entry.lateBy,
    lastOut: clockTime(entry.lastOut),
    span: entry.spanMinutes === null ? null : Math.round((entry.spanMinutes / 60) * 10) / 10,
    worked:
      entry.workedMinutes === null ? null : Math.round((entry.workedMinutes / 60) * 10) / 10,
    // Null stays null. A holiday and a day somebody failed to turn up for are
    // both "not a full day", and printing 0 for the first is a lie.
    dayValue: entry.dayValue,
    punches: entry.punches,
  }));

  const people = new Set(late.map((entry) => entry.person.id));
  const worst = late[0];

  return {
    reportType: 'table',
    columns: [
      { key: 'date', label: 'Date' },
      { key: 'weekday', label: 'Day' },
      { key: 'name', label: 'Employee' },
      { key: 'employeeNo', label: 'Emp No.' },
      { key: 'department', label: 'Department' },
      { key: 'shift', label: 'Shift' },
      { key: 'dueIn', label: 'Due in' },
      { key: 'firstIn', label: 'First in' },
      { key: 'lateBy', label: 'Late by (min)', numeric: true },
      { key: 'lastOut', label: 'Last out' },
      { key: 'span', label: 'Span (hrs)', numeric: true },
      { key: 'worked', label: 'Worked (hrs)', numeric: true },
      { key: 'dayValue', label: 'Day counted', numeric: true },
      { key: 'punches', label: 'Punches', numeric: true },
    ],
    rows,
    totalRecords: rows.length,
    highlights: [
      { label: 'Late arrivals', value: String(rows.length) },
      { label: 'Employees involved', value: String(people.size) },
      {
        label: 'Against a shift',
        value: `${rostered} of ${rows.length}`,
      },
      { label: 'Worst delay', value: worst ? `${worst.lateBy} min` : '—' },
    ],
    totals: [],
    caveats: [
      `Where a shift is set, "due in" is that person's own start time with its grace already taken off. It is the same figure the staff register shows, because both read it off the day row rather than working it out again.`,
      rostered === rows.length
        ? 'Every row here was measured against a rostered shift.'
        : `${rows.length - rostered} row(s) had no shift on that date and fall back to the cut-off above. Set shifts under Settings → Staff Shifts to judge those against a real start time.`,
      'Only days with a first punch appear. A day recorded by hand has no arrival time and cannot be judged late.',
      'Span is first-in to last-out and includes the lunch hour. "Worked" is that span less the shift\'s break, and is blank on a platform configured for one punch a day — there are no hours to report, which is not the same as none worked.',
      '"Day counted" is 1, 0.5 or blank. Blank means the question does not apply — a holiday, a weekly off, or a day with no shift to judge against — and never that nothing was worked. Payroll does not read it.',
    ],
    period,
  };
}

/* -------------------------------------------------------------------------- */
/*  Dispatch                                                                   */
/* -------------------------------------------------------------------------- */

type Handler = (
  filters: AttendanceFilters,
  scope: AttendanceScope,
) => Promise<AttendanceReportResult>;

const HANDLERS: Record<string, Handler> = {
  'class-summary': (filters) => classSummary(filters),
  'day-wise': (filters) => dayWise(filters),
  'student-ledger': (filters) => studentLedger(filters),
  'monthly-trend': (filters) => monthlyTrend(filters),
  shortage: (filters) => shortage(filters),
  irregular: (filters) => irregular(filters),
  absentees: (filters) => absentees(filters),
  'late-comers': (filters) => lateComers(filters),
  'perfect-attendance': (filters) => perfectAttendance(filters),
  'unmarked-days': (filters) => unmarkedDays(filters),
  'source-mix': (filters) => sourceMix(filters),
  'enrolment-gap': (filters, scope) => enrolmentGap(filters, scope),
  'device-activity': (filters) => deviceActivity(filters),
  'staff-summary': (filters) => staffSummary(filters),
  'staff-day-wise': (filters) => staffDayWise(filters),
  'staff-late': (filters) => staffLate(filters),
};

/** Whether this key names a report the shell can render. Codes resolve too. */
export function isTableReport(id: string): boolean {
  return Boolean(HANDLERS[findAttendanceReport(id)?.id ?? id]);
}

export async function runAttendanceReport(
  id: string,
  filters: AttendanceFilters,
  scope: AttendanceScope,
): Promise<AttendanceReportResult> {
  const handler = HANDLERS[findAttendanceReport(id)?.id ?? id];
  if (!handler) throw new Error(`Unknown attendance report: ${id}`);
  return handler(filters, scope);
}

/* -------------------------------------------------------------------------- */
/*  Filter options                                                             */
/* -------------------------------------------------------------------------- */

const NUMBERED = (values: number[], suffix = '') =>
  values.map((value) => ({ key: String(value), label: `${value}${suffix}` }));

/**
 * Everything the filter bar needs, read once for the page rather than once per
 * control. The class and section lists come from the register itself as well
 * as from academic setup, because a school that marked a class it later
 * renamed still has that name in a month of history — and a filter that cannot
 * name it cannot narrow to it.
 */
export async function getAttendanceFilterOptions(): Promise<AttendanceFilterOptions> {
  const supabase = await createClient();
  const sessionId = await reportSessionId();

  const [{ data: classes }, { data: sections }, { data: departments }, { data: staff }] =
    await Promise.all([
      /* Ordered the way the academic-setup screens order them, so the
         picker reads 'Nursery, LKG, 1, 2' rather than alphabetically.
         Scoped to the selected year (0546): `classes` is a per-year table, so
         a school in its second year was offering 'UKG' twice in one picker
         with nothing to tell the two apart — and the reports behind them are
         year-scoped now, so the duplicate could only ever have been the
         wrong one. */
      (sessionId
        ? supabase.from('classes').select('id, name').eq('academic_session_id', sessionId)
        : supabase.from('classes').select('id, name')
      )
        .order('sort_order')
        .order('name'),
      supabase.from('sections').select('id, name, class_id').order('name'),
      supabase.from('departments').select('id, name').order('name'),
      supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no')
        .eq('status', 'active')
        .order('first_name'),
    ]);

  const classNameById = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const sectionsByClass: Record<string, string[]> = {};
  for (const row of sections ?? []) {
    const className = classNameById.get(row.class_id);
    if (!className) continue;
    const list = sectionsByClass[className] ?? [];
    if (!list.includes(row.name)) list.push(row.name);
    sectionsByClass[className] = list;
  }

  const allSections = [...new Set(Object.values(sectionsByClass).flat())].sort();
  const today = schoolToday();

  return {
    classes: (classes ?? []).map((row) => ({ key: row.name, label: row.name })),
    sectionsByClass,
    sections: allSections.map((name) => ({ key: name, label: name })),
    departments: (departments ?? []).map((row) => ({ key: row.id, label: row.name })),
    staff: (staff ?? []).map((row) => ({
      key: row.id,
      label: row.employee_no
        ? `${fullName(row.first_name, row.last_name)} (${row.employee_no})`
        : fullName(row.first_name, row.last_name),
    })),
    /* 'M' and 'F' are what the column actually holds. A filter offering
       'Male' would match nothing at all. */
    genders: [
      { key: 'M', label: 'Boys' },
      { key: 'F', label: 'Girls' },
    ],
    studentStatuses: [
      { key: 'active', label: 'On the roll (default)' },
      { key: 'inactive', label: 'Left the school' },
      { key: 'any', label: 'Both' },
    ],
    sources: [
      { key: 'manual', label: 'Marked by hand' },
      { key: 'device', label: 'From a platform' },
    ],
    absenteeStatuses: [
      { key: 'absent', label: 'Absent' },
      { key: 'leave', label: 'On leave' },
      { key: 'absent-leave', label: 'Absent or on leave' },
    ],
    thresholds: NUMBERED([60, 65, 70, 75, 80, 85, 90], '%'),
    minDays: NUMBERED([2, 3, 4, 5, 7, 10], ' days or more'),
    minMarked: NUMBERED([1, 5, 10, 15, 20], ' days or more'),
    monthsBack: NUMBERED([3, 6, 12], ' months'),
    enrolments: [
      { key: 'no', label: 'No PIN yet (the gap)' },
      { key: 'yes', label: 'Already enrolled' },
      { key: 'any', label: 'Everybody' },
    ],
    audiences: [
      { key: 'both', label: 'Students and staff' },
      { key: 'students', label: 'Students only' },
      { key: 'staff', label: 'Staff only' },
    ],
    deviceStatuses: [
      { key: 'active', label: 'Enabled only' },
      { key: 'inactive', label: 'Disabled only' },
    ],
    today,
    defaultFrom: startOfMonth(today),
    defaultTo: today,
  };
}
