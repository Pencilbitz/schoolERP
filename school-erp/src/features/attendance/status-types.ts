/**
 * A school's own attendance statuses — 0627.
 *
 * "On Duty", "Permission", "Medical": names a school adds to its register
 * beside the built-in present, absent, late and leave. Each one COUNTS AS a
 * built-in status, fixed when it is created, and that is what every report,
 * percentage, payroll run and parent alert reads — the name is what the person
 * marking the register sees. See the migration for why it cannot be a new
 * value in `status` itself.
 *
 * Pure on purpose: the settings screens, both registers and the server actions
 * all need these values at runtime, and nothing here may pull a server module
 * into the browser.
 */

export type StatusAudience = 'student' | 'staff';

/** What a student status may count as. Holiday is the school's word, never a child's. */
export const STUDENT_COUNTS_AS = ['present', 'absent', 'late', 'leave'] as const;
/** Staff have no `late` status — lateness there is minutes against a shift (0382). */
export const STAFF_COUNTS_AS = ['present', 'absent', 'leave'] as const;

export type StudentCountsAs = (typeof STUDENT_COUNTS_AS)[number];
export type StaffCountsAs = (typeof STAFF_COUNTS_AS)[number];

export const COUNTS_AS_FOR = {
  student: STUDENT_COUNTS_AS,
  staff: STAFF_COUNTS_AS,
} as const;

/** The built-in statuses, as the settings page describes them. */
export const BUILT_IN_STATUSES: Record<
  StatusAudience,
  { status: string; label: string; code: string; meaning: string }[]
> = {
  student: [
    { status: 'present', label: 'Present', code: 'P', meaning: 'Counts towards attendance' },
    { status: 'absent', label: 'Absent', code: 'A', meaning: 'Counts against attendance; the family is alerted' },
    { status: 'late', label: 'Late', code: 'L', meaning: 'Counts towards attendance; the family is alerted' },
    { status: 'leave', label: 'Leave', code: 'V', meaning: 'Away with the school’s knowledge' },
    { status: 'holiday', label: 'Holiday', code: 'H', meaning: 'Declared for a class or the school; not counted' },
  ],
  staff: [
    { status: 'present', label: 'Present', code: 'P', meaning: 'A working day' },
    { status: 'absent', label: 'Absent', code: 'A', meaning: 'A lost day in payroll' },
    { status: 'leave', label: 'Leave', code: 'V', meaning: 'Away on leave' },
    { status: 'holiday', label: 'Holiday', code: 'H', meaning: 'Declared for the whole staffroom' },
  ],
};

/**
 * Codes the built-in statuses already print in a register cell. A custom
 * status may not reuse one — "L" for "Library duty" would read as Late on
 * every printed register. The database refuses the same list (0627).
 */
export const RESERVED_CODES = ['P', 'A', 'L', 'V', 'LV', 'H'] as const;

export const COUNTS_AS_LABEL: Record<string, string> = {
  present: 'Present',
  absent: 'Absent',
  late: 'Late',
  leave: 'Leave',
};

/** One custom status, in the shape the registers use. */
export interface CustomStatus {
  id: string;
  name: string;
  code: string;
  countsAs: string;
  /** 1, 0.5 — or 0 for absent and leave. See `attendanceCredit`. */
  attendanceValue: number;
  description: string | null;
  /** Archived ones are still named on the days they were used, but never offered. */
  isActive: boolean;
}

export function toCustomStatus(row: {
  id: string;
  name: string;
  code: string;
  counts_as: string;
  attendance_value: number | string;
  description: string | null;
  is_active: boolean;
}): CustomStatus {
  return {
    id: row.id,
    name: row.name,
    code: row.code,
    countsAs: row.counts_as,
    attendanceValue: Number(row.attendance_value),
    description: row.description,
    isActive: row.is_active,
  };
}

/** The columns every reader of a status list selects. */
export const STATUS_TYPE_COLUMNS = 'id, name, code, counts_as, attendance_value, description, is_active';

/* -------------------------------------------------------------------------- */
/* How much of a day a mark is worth — 0630                                    */
/* -------------------------------------------------------------------------- */

/** The values a status that counts as present may carry. Absent and leave are always 0. */
export const ATTENDANCE_VALUES = [
  { value: 1, label: '100% — a full day present' },
  { value: 0.5, label: '50% — half a day present' },
] as const;

/** "100%" / "50%" — how a status's value is written on screen. */
export function valueLabel(value: number): string {
  return `${Math.round(value * 100)}%`;
}

/**
 * How much of a present day one register row is worth.
 *
 * The TypeScript twin of the database's `attendance_credit()` (0630), and the
 * ONE rule every attendance percentage in the app sums: present and late are
 * worth their `day_value` — null meaning a whole day — and everything else is
 * worth nothing. Holidays are worth nothing here AND leave the denominator;
 * that second half is each caller's job, exactly as before.
 *
 * Staff rows use the same rule: their `day_value` (0382) already says how much
 * of a day the shift rules — and now the status — allowed.
 */
export function attendanceCredit(
  status: string | null | undefined,
  dayValue?: number | string | null,
): number {
  if (status !== 'present' && status !== 'late') return 0;
  if (dayValue === null || dayValue === undefined || dayValue === '') return 1;
  const value = Number(dayValue);
  return Number.isFinite(value) ? value : 1;
}

/**
 * A count of days that may now hold a half: 19 → "19", 19.5 → "19.5".
 *
 * Never more than one decimal — a day is whole or half — and never a trailing
 * ".0", so a month with no half days prints exactly as it always has.
 */
export function formatDays(days: number): string {
  const rounded = Math.round(days * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}
