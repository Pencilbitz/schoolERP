/**
 * The vocabulary of a staff attendance day, shared by both sides of the wire.
 *
 * `staff-register.ts` is `server-only` — importing it from a client component
 * throws at build time — but the day view genuinely needs these values at
 * runtime, not just their types. So the pure part lives here: no imports, no
 * database, nothing that could not run in a browser.
 */

/**
 * Nothing was recorded and nobody has said anything.
 *
 * Deliberately not `absent`. The student register defaults an unmarked child to
 * present because a teacher fills it in from a room they can see; staff
 * attendance is written by hardware, so silence means the terminal did not see
 * them — which is not the same as their not being at work, and could equally be
 * a device that spent the morning unplugged. Turning silence into an absence is
 * how a payroll deduction gets made for a day somebody worked.
 */
export const NO_RECORD = 'unmarked' as const;

export type StaffDayStatus = 'present' | 'absent' | 'leave' | 'holiday';
export type StaffMark = StaffDayStatus | typeof NO_RECORD;

export type StaffMarkCode = 'P' | 'A' | 'V' | 'H';

export const STAFF_MARK_CODE: Record<StaffDayStatus, StaffMarkCode> = {
  present: 'P',
  absent: 'A',
  leave: 'V',
  holiday: 'H',
};

export const STAFF_MARK_LABEL: Record<StaffMarkCode, string> = {
  P: 'Present',
  A: 'Absent',
  V: 'Leave',
  H: 'Holiday',
};

/**
 * `147` → `2h 27m`.
 *
 * Printed as hours and minutes rather than a decimal so that nobody multiplies
 * it by an hourly rate. It is first punch to last punch: it counts the lunch
 * hour, and on a terminal configured for a single daily punch it is nothing at
 * all, because first and last are the same event.
 */
export function formatSpan(minutes: number | null): string {
  if (minutes === null) return '—';
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
