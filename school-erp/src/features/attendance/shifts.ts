import 'server-only';

import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import type { StaffShiftRow } from '@/types/database';

/**
 * The duty roster, read — 0382.
 *
 * Gated on `staff` rather than `attendance`, the same split the sidebar already
 * makes for the Staff Punch Report: when a teacher is due in is a fact about
 * her employment, and the class teacher who marks a register has no business
 * with it.
 */

export interface ShiftSummary extends StaffShiftRow {
  /** People whose standing assignment names this shift, across all weekdays. */
  assignedStaff: number;
}

export async function listShifts(): Promise<ShiftSummary[]> {
  await requirePage('staff');
  const supabase = await createClient();

  const [{ data: shifts }, { data: assignments }] = await Promise.all([
    supabase.from('staff_shifts').select('*').order('starts_at').order('name'),
    supabase
      .from('staff_shift_assignments')
      .select('shift_id, staff_id')
      .is('effective_to', null),
  ]);

  // Counted as PEOPLE, not rows: somebody on a weekday shift as well as a
  // general one is one member of staff, and a tile saying 15 where the school
  // has 12 employees is a tile nobody believes.
  const staffByShift = new Map<string, Set<string>>();
  for (const row of assignments ?? []) {
    const set = staffByShift.get(row.shift_id) ?? new Set<string>();
    set.add(row.staff_id);
    staffByShift.set(row.shift_id, set);
  }

  return (shifts ?? []).map((shift) => ({
    ...shift,
    assignedStaff: staffByShift.get(shift.id)?.size ?? 0,
  }));
}

/* -------------------------------------------------------------------------- */
/* Who is on what                                                             */
/* -------------------------------------------------------------------------- */

export interface RosterAssignment {
  id: string;
  shiftId: string;
  shiftName: string;
  startsAt: string;
  endsAt: string;
  weekday: number | null;
  effectiveFrom: string;
  note: string | null;
}

export interface RosterRow {
  staffId: string;
  name: string;
  employeeNo: string | null;
  department: string | null;
  /** The standing assignments only — what is in force from today onwards. */
  assignments: RosterAssignment[];
}

export interface Roster {
  rows: RosterRow[];
  departments: string[];
  /** People with no standing assignment at all: the list the screen exists for. */
  unassigned: number;
}

/**
 * Every active employee, with the shifts standing against their name.
 *
 * Closed assignments are excluded on purpose. This screen answers "who works
 * when", and a roster that also lists what everybody used to do is a history
 * page wearing a roster's clothes — the history is on the day rows, which keep
 * the shift they were judged against whatever the roster says later.
 */
export async function loadRoster(): Promise<Roster> {
  await requirePage('staff');
  const supabase = await createClient();

  const [{ data: staff }, { data: assignments }] = await Promise.all([
    supabase
      .from('staff')
      .select('id, first_name, last_name, employee_no, department')
      .eq('status', 'active')
      .order('first_name'),
    supabase
      .from('staff_shift_assignments')
      .select('id, staff_id, shift_id, weekday, effective_from, note, staff_shifts(name, starts_at, ends_at)')
      .is('effective_to', null)
      .order('weekday', { nullsFirst: true }),
  ]);

  type Joined = {
    id: string;
    staff_id: string;
    shift_id: string;
    weekday: number | null;
    effective_from: string;
    note: string | null;
    staff_shifts: { name: string; starts_at: string; ends_at: string } | null;
  };

  const byStaff = new Map<string, RosterAssignment[]>();
  for (const row of (assignments ?? []) as unknown as Joined[]) {
    const list = byStaff.get(row.staff_id) ?? [];
    list.push({
      id: row.id,
      shiftId: row.shift_id,
      shiftName: row.staff_shifts?.name ?? 'Unknown shift',
      startsAt: row.staff_shifts?.starts_at ?? '',
      endsAt: row.staff_shifts?.ends_at ?? '',
      weekday: row.weekday,
      effectiveFrom: row.effective_from,
      note: row.note,
    });
    byStaff.set(row.staff_id, list);
  }

  const rows = (staff ?? []).map<RosterRow>((person) => ({
    staffId: person.id,
    name: fullName(person.first_name, person.last_name),
    employeeNo: person.employee_no,
    department: person.department,
    assignments: byStaff.get(person.id) ?? [],
  }));

  return {
    rows,
    departments: [
      ...new Set((staff ?? []).map((person) => person.department).filter(Boolean) as string[]),
    ].sort(),
    unassigned: rows.filter((row) => row.assignments.length === 0).length,
  };
}

/* -------------------------------------------------------------------------- */
/* The shift a report needs to name                                           */
/* -------------------------------------------------------------------------- */

/**
 * Shift names by id, for screens that read `staff_attendance_days.shift_id`.
 *
 * The day row holds the id rather than the name so a rename does not orphan the
 * history, which means every reader of a day needs this map. One query for the
 * whole school rather than a join on a report that may be reading a month of
 * rows for two hundred people.
 */
export async function shiftNames(): Promise<Map<string, string>> {
  const supabase = await createClient();
  const { data } = await supabase.from('staff_shifts').select('id, name');
  return new Map((data ?? []).map((row) => [row.id, row.name]));
}
