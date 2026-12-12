import { calendarLeaveBetween } from '@/features/calendar/class-leave';
import { fullName } from '@/lib/format';
import { dayRange, schoolToday, SCHOOL_OFFSET_MS } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import type { AttendanceStatus, StudentLeaveStatus } from '@/types/database';

/**
 * What the attendance dashboard knows beyond `attendance_dashboard()`.
 *
 * The RPC answers today in aggregate: how many were marked, in what states,
 * from which source, and the present rate of the last thirty marked days. That
 * is the shape of the register and it stops at the point where somebody has to
 * do something about it.
 *
 * Everything here answers the question that actually gets asked at half past
 * nine — *which* register is still blank, *who* has missed a fortnight, *who*
 * keeps arriving late, and what time the school actually walks through the
 * gate. Those are names and lists, and a `jsonb_build_object` of counts cannot
 * carry them.
 *
 * Computed in TypeScript from rows the caller can already see rather than in a
 * `security definer` function, for the same reason the students analytics are:
 * a class teacher whose RLS shows them two sections gets an honest two sections
 * here, not a school-wide figure they are not entitled to. The consequence is
 * that a panel can be empty because nothing was recorded OR because this reader
 * may not see it, so every panel says which setting or screen would fill it.
 */

const DAY = 86_400_000;

/** The window every "recently" figure on the page is measured over. */
export const WINDOW_DAYS = 30;

/**
 * PostgREST caps a response at `max_rows` — 1000 — so a school of twelve
 * hundred children would silently lose the last two hundred from every list
 * below. Anything that can exceed it is read in pages and the cap is reported
 * rather than hidden.
 */
const PAGE = 1000;

async function readPaged<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[] | null }>,
  maxPages: number,
): Promise<{ rows: Row[]; capped: boolean }> {
  const rows: Row[] = [];

  for (let page = 0; page < maxPages; page += 1) {
    const { data } = await read(page * PAGE, page * PAGE + PAGE - 1);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) return { rows, capped: false };
  }

  return { rows, capped: true };
}

/* -------------------------------------------------------------------------- */
/* What each panel is given                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One class-section's day.
 *
 * Built from the ROLL and then filled in from the register, never the other way
 * round. A section that has not been marked at all writes no attendance rows,
 * so a list assembled from the register is exactly the list with the blank
 * registers missing from it — which is the one question this panel exists to
 * answer.
 */
export interface RegisterToday {
  /** "VII B", or "VII" where the school runs no sections. */
  key: string;
  className: string;
  section: string | null;
  /** Children on this roll. */
  strength: number;
  marked: number;
  present: number;
  absent: number;
}

export interface AbsentChild {
  id: string;
  name: string;
  className: string | null;
  admissionNo: string | null;
  absences: number;
}

export interface LateChild {
  id: string;
  name: string;
  className: string | null;
  lates: number;
}

export interface OnLeaveChild {
  id: string;
  name: string;
  className: string | null;
  /** Last day of the approved leave. */
  until: string;
}

export interface ClassAbsence {
  name: string;
  absences: number;
  strength: number;
}

export interface TerminalToday {
  id: string;
  label: string;
  serial: string;
  active: boolean;
  online: boolean;
  lastSeen: string | null;
  punches: number;
}

/** One bar of the arrival histogram — a half-hour of the morning. */
export interface ArrivalBand {
  label: string;
  value: number;
}

/**
 * The window's register, counted rather than sampled.
 *
 * Head counts, so no rows travel: reading a month of a whole school to work out
 * one percentage would be thirty thousand rows for a single number.
 */
export interface WindowCounts {
  present: number;
  late: number;
  absent: number;
  leave: number;
  /**
   * The present-or-late rows as days attended — a half-day status counting
   * half (0630). Equal to `present + late` in a window with no half days.
   */
  presentDays: number;
  /**
   * Present-or-late as a share of everything that was not a holiday, 0–1.
   *
   * Weighted by ROW, not by day. The obvious alternative — average the trend
   * line's daily percentages — gives a morning when one section of six was
   * marked the same vote as a full day of four hundred, and one such day near
   * zero drags the term's figure twenty points. Holidays leave the denominator
   * rather than counting as absences, which is the same rule the trend line and
   * today's figure use, so the three agree.
   */
  rate: number | null;
}

export interface AttendanceAnalytics {
  today: string;
  window: { days: number; from: string };
  /** The window's register in aggregate — what the trend line is the shape of. */
  counts: WindowCounts;
  /** A roll or a register larger than the page cap — every list below is a floor. */
  truncated: boolean;

  /** Every class-section on the roll, in class order. */
  registers: RegisterToday[];
  /** Those with nothing marked at all today. */
  blank: RegisterToday[];
  /** Marked, but not for everybody on the roll. */
  partial: RegisterToday[];
  /** Children on the roll with no row against today, whatever their section. */
  unmarkedChildren: number;
  /**
   * Registers on leave today on the school calendar ("VII B — Diwali"). Left
   * out of `blank`, `partial` and `unmarkedChildren`: a class with the day off
   * has nothing to take.
   */
  onLeaveRegisters: { key: string; leave: string }[];

  chronic: AbsentChild[];
  lates: LateChild[];
  /** Absences over the window, by class, worst first. */
  byClass: ClassAbsence[];
  /** Children whose absence today is covered by leave the school approved. */
  onLeave: OnLeaveChild[];

  terminals: TerminalToday[];
  /** Arrival punches today, in half-hour bands. */
  arrivals: ArrivalBand[];
  /** The earliest and latest arrival punch today, on the school's wall clock. */
  firstIn: string | null;
  lastIn: string | null;
}

/* -------------------------------------------------------------------------- */
/* The read                                                                    */
/* -------------------------------------------------------------------------- */

interface RollRow {
  id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
}

interface TodayRow {
  student_id: string;
  class_name: string | null;
  section: string | null;
  status: string;
}

export async function getAttendanceAnalytics(
  sessionId: string | null,
): Promise<AttendanceAnalytics> {
  const supabase = await createClient();

  const today = schoolToday();
  const since = new Date(Date.parse(`${today}T00:00:00Z`) - WINDOW_DAYS * DAY)
    .toISOString()
    .slice(0, 10);
  const day = dayRange(today);
  // A terminal that has said nothing for ten minutes is not reporting. The same
  // bound the RPC uses, restated here because this list names the boxes.
  const staleBefore = new Date(Date.now() - 10 * 60_000).toISOString();

  const [
    { rows: roll, capped: rollCapped },
    { rows: todayRows, capped: todayCapped },
    { rows: absentRows, capped: absentCapped },
    { rows: lateRows },
    windowCounts,
    leaveRows,
    deviceRows,
    { rows: punchRows },
  ] = await Promise.all([
    readPaged<RollRow>((from, to) => {
      let query = supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, class_name, section')
        .eq('status', 'active')
        .eq('promoted', false)
        .order('id');
      if (sessionId) query = query.eq('academic_session_id', sessionId);
      return query.range(from, to);
    }, 8),

    readPaged<TodayRow>((from, to) => {
      let query = supabase
        .from('attendance')
        .select('student_id, class_name, section, status')
        .eq('date', today)
        .order('student_id');
      if (sessionId) query = query.eq('academic_session_id', sessionId);
      return query.range(from, to);
    }, 4),

    // Absences only, not the whole register. A month of a thousand children is
    // thirty thousand rows and the RPC's counts already answer the shape of it;
    // these rows exist to put names to the number.
    readPaged<{ student_id: string }>((from, to) => {
      let query = supabase
        .from('attendance')
        .select('student_id')
        .gte('date', since)
        .eq('status', 'absent')
        .order('student_id');
      if (sessionId) query = query.eq('academic_session_id', sessionId);
      return query.range(from, to);
    }, 6),

    readPaged<{ student_id: string }>((from, to) => {
      let query = supabase
        .from('attendance')
        .select('student_id')
        .gte('date', since)
        .eq('status', 'late')
        .order('student_id');
      if (sessionId) query = query.eq('academic_session_id', sessionId);
      return query.range(from, to);
    }, 3),

    windowStatusCounts(supabase, sessionId, since),

    supabase
      .from('student_leave_requests')
      .select('student_id, end_date')
      .eq('status', 'approved' satisfies StudentLeaveStatus)
      .lte('start_date', today)
      .gte('end_date', today)
      .order('end_date')
      .limit(200)
      .then((result) => result.data ?? []),

    supabase
      .from('biometric_devices')
      .select('id, label, serial_no, is_active, last_seen_at, punch_count')
      .order('label')
      .limit(50)
      .then((result) => result.data ?? []),

    // Arrivals only. A school with an out-punch on the gate doubles every band
    // otherwise, and "when does the school arrive" is the question the panel
    // is asking.
    readPaged<{ punched_at: string }>(
      (from, to) =>
        supabase
          .from('student_attendance_punches')
          .select('punched_at')
          .gte('punched_at', day.startsAt)
          .lt('punched_at', day.endsBefore)
          .in('punch_type', ['in', 'unknown'])
          .order('punched_at')
          .range(from, to),
      3,
    ),
  ]);

  const byId = new Map(roll.map((student) => [student.id, student]));
  const markedToday = new Set(todayRows.map((row) => row.student_id));

  /* ---- Today, register by register --------------------------------------- */

  const registers = new Map<string, RegisterToday>();

  const keyOf = (className: string | null, section: string | null) =>
    [className?.trim() || 'Unassigned', section?.trim() || null].filter(Boolean).join(' ');

  for (const student of roll) {
    const key = keyOf(student.class_name, student.section);
    const entry = registers.get(key) ?? {
      key,
      className: student.class_name?.trim() || 'Unassigned',
      section: student.section?.trim() || null,
      strength: 0,
      marked: 0,
      present: 0,
      absent: 0,
    };
    entry.strength += 1;
    registers.set(key, entry);
  }

  for (const row of todayRows) {
    // The register row carries its own class and section, which is what was
    // true when it was marked. A child moved to another section since would
    // otherwise land their mark in a section that has not been marked.
    const key = keyOf(row.class_name, row.section);
    const entry = registers.get(key);
    if (!entry) continue;
    entry.marked += 1;
    if (row.status === 'present' || row.status === 'late') entry.present += 1;
    if (row.status === 'absent') entry.absent += 1;
  }

  const ordered = [...registers.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'));

  // The school calendar's leave today: those registers are not waiting on anyone.
  const leave = await calendarLeaveBetween(supabase, today, today, sessionId);
  const leaveOf = (className: string | null) => leave.on(today, className);
  const open = ordered.filter((entry) => !leaveOf(entry.className));

  /* ---- Who has been missing school --------------------------------------- */

  const absencesBy = tally(absentRows.map((row) => row.student_id));
  const latesBy = tally(lateRows.map((row) => row.student_id));

  const chronic: AbsentChild[] = [...absencesBy.entries()]
    .map(([id, absences]) => {
      const student = byId.get(id);
      return {
        id,
        name: student ? fullName(student.first_name, student.last_name) : 'Unknown student',
        className: student ? (label(student) ?? null) : null,
        admissionNo: student?.admission_no ?? null,
        absences,
      };
    })
    // A child not on the roll read here is one this reader cannot see or one
    // who has left; either way their name is not ours to print.
    .filter((child) => byId.has(child.id))
    .sort((a, b) => b.absences - a.absences || a.name.localeCompare(b.name, 'en'))
    .slice(0, 8);

  const lates: LateChild[] = [...latesBy.entries()]
    .map(([id, count]) => {
      const student = byId.get(id);
      return {
        id,
        name: student ? fullName(student.first_name, student.last_name) : 'Unknown student',
        className: student ? (label(student) ?? null) : null,
        lates: count,
      };
    })
    .filter((child) => byId.has(child.id))
    .sort((a, b) => b.lates - a.lates || a.name.localeCompare(b.name, 'en'))
    .slice(0, 8);

  const classAbsences = new Map<string, number>();
  for (const [id, count] of absencesBy) {
    const student = byId.get(id);
    if (!student) continue;
    const name = student.class_name?.trim() || 'Unassigned';
    classAbsences.set(name, (classAbsences.get(name) ?? 0) + count);
  }

  const classStrength = new Map<string, number>();
  for (const student of roll) {
    const name = student.class_name?.trim() || 'Unassigned';
    classStrength.set(name, (classStrength.get(name) ?? 0) + 1);
  }

  const byClass: ClassAbsence[] = [...classAbsences.entries()]
    .map(([name, absences]) => ({ name, absences, strength: classStrength.get(name) ?? 0 }))
    .sort((a, b) => b.absences - a.absences);

  /* ---- Leave, and the gate ----------------------------------------------- */

  const onLeave: OnLeaveChild[] = leaveRows
    .map((row) => {
      const student = byId.get(row.student_id);
      return student
        ? {
            id: row.student_id,
            name: fullName(student.first_name, student.last_name),
            className: label(student) ?? null,
            until: row.end_date,
          }
        : null;
    })
    .filter((child): child is OnLeaveChild => child !== null)
    .slice(0, 8);

  const terminals: TerminalToday[] = deviceRows.map((device) => ({
    id: device.id,
    label: device.label,
    serial: device.serial_no,
    active: device.is_active,
    online: Boolean(device.last_seen_at && device.last_seen_at >= staleBefore),
    lastSeen: device.last_seen_at,
    punches: device.punch_count ?? 0,
  }));

  const { bands, first, last } = arrivalBands(punchRows.map((row) => row.punched_at));

  return {
    today,
    window: { days: WINDOW_DAYS, from: since },
    counts: windowCounts,
    truncated: rollCapped || todayCapped || absentCapped,

    registers: ordered,
    blank: open.filter((entry) => entry.marked === 0),
    partial: open.filter((entry) => entry.marked > 0 && entry.marked < entry.strength),
    unmarkedChildren: roll.filter(
      (student) => !markedToday.has(student.id) && !leaveOf(student.class_name),
    ).length,
    onLeaveRegisters: ordered.flatMap((entry) => {
      const on = leaveOf(entry.className);
      return on ? [{ key: entry.key, leave: on.name }] : [];
    }),

    chronic,
    lates,
    byClass,
    onLeave,

    terminals,
    arrivals: bands,
    firstIn: first,
    lastIn: last,
  };
}

/* -------------------------------------------------------------------------- */
/* Small arithmetic                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Four head counts of the window, and the rate they imply.
 *
 * `count: 'exact', head: true` sends no rows at all — the whole point. Four
 * round trips rather than one grouped query because PostgREST has no GROUP BY,
 * and four counts is cheaper than the alternative, which is reading the month.
 */
async function windowStatusCounts(
  supabase: Awaited<ReturnType<typeof createClient>>,
  sessionId: string | null,
  since: string,
): Promise<WindowCounts> {
  const count = async (status: AttendanceStatus): Promise<number> => {
    let query = supabase
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .gte('date', since)
      .eq('status', status);
    if (sessionId) query = query.eq('academic_session_id', sessionId);
    const { count: n } = await query;
    return n ?? 0;
  };

  /*
   * Present-or-late rows worth less than a whole day (0630). Still head counts:
   * `day_value` is only ever 0.5 or 0 when it is set at all — null is a whole
   * day — so two counts say exactly how much to take off, and the rule is the
   * same rule as `attendanceCredit`, which every other reader sums.
   */
  const short = async (value: number): Promise<number> => {
    let query = supabase
      .from('attendance')
      .select('id', { count: 'exact', head: true })
      .gte('date', since)
      .in('status', ['present', 'late'])
      .eq('day_value', value);
    if (sessionId) query = query.eq('academic_session_id', sessionId);
    const { count: n } = await query;
    return n ?? 0;
  };

  const [present, late, absent, leave, halves, nothings] = await Promise.all([
    count('present'),
    count('late'),
    count('absent'),
    count('leave'),
    short(0.5),
    short(0),
  ]);

  const reckonable = present + late + absent + leave;
  const presentDays = present + late - halves * 0.5 - nothings;

  return {
    present,
    late,
    absent,
    leave,
    presentDays,
    rate: reckonable > 0 ? presentDays / reckonable : null,
  };
}

function tally(ids: string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return counts;
}

/** "VII B" — the label a register is called by out loud. */
function label(student: RollRow): string | null {
  return [student.class_name?.trim(), student.section?.trim()].filter(Boolean).join(' ') || null;
}

/**
 * The morning, in half-hour bands.
 *
 * Half an hour rather than an hour because the whole point of the panel is the
 * shape of one rush — a school that arrives between 07:50 and 08:20 is a single
 * fat bar at hourly resolution and says nothing. Bands are derived from the
 * punches present rather than from a fixed 06:00–10:00 grid, so a school that
 * starts at noon gets its own morning and an evening shift gets its evening.
 *
 * The instant is shifted onto the school's wall clock before it is banded. A
 * punch at 08:05 IST is 02:35 UTC, and banding the raw timestamp would file the
 * whole school under half past two in the morning.
 */
function arrivalBands(instants: string[]): {
  bands: ArrivalBand[];
  first: string | null;
  last: string | null;
} {
  if (instants.length === 0) return { bands: [], first: null, last: null };

  const minutes = instants
    .map((instant) => {
      const at = Date.parse(instant);
      if (Number.isNaN(at)) return null;
      const wall = new Date(at + SCHOOL_OFFSET_MS);
      return wall.getUTCHours() * 60 + wall.getUTCMinutes();
    })
    .filter((value): value is number => value !== null)
    .sort((a, b) => a - b);

  if (minutes.length === 0) return { bands: [], first: null, last: null };

  const counts = new Map<number, number>();
  for (const minute of minutes) {
    const band = Math.floor(minute / 30) * 30;
    counts.set(band, (counts.get(band) ?? 0) + 1);
  }

  const bands = [...counts.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([band, value]) => ({ label: clock(band), value }));

  return { bands, first: clock(minutes[0]), last: clock(minutes[minutes.length - 1]) };
}

function clock(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}
