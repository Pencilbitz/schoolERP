import 'server-only';

import { formatDate, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { StaffExitRow } from '@/types/database';

/**
 * The facts a letter about somebody's departure needs that their staff record
 * cannot supply.
 *
 * The staff row knows who they are and when they joined. The resignation knows
 * when they stop, why, where they are going and whether they have actually been
 * relieved — and those are the four lines a relieving letter exists to state.
 * Merging them is the whole reason these letters are issued from the exits
 * register rather than from Staff → Letters, where the exit is not in scope.
 */

/** One resignation, with enough of the person attached to write about them. */
export interface ExitLetterSubject {
  exit: StaffExitRow;
  staffId: string;
  staffName: string;
  /** What the letter will be numbered under — the department series. See 0089. */
  department: string | null;
  /** Read here so the service period costs no second round trip. */
  dateOfJoining: string | null;
}

/**
 * How long somebody was here, in the words a certificate uses.
 *
 * Whole months, floored, then split into years and months. Not `date-fns`'s
 * distance strings ("about 4 years"): a service period on a certificate is read
 * by a provident fund office and "about" is not a quantity. A tenure shorter
 * than a month says so rather than rounding to "0 years 0 months", which reads
 * as a fault in the letter.
 */
export function servicePeriod(from: string | null, to: string | null): string {
  if (!from || !to) return '';

  const start = new Date(from);
  const end = new Date(to);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return '';
  if (end < start) return '';

  let months =
    (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
  // The day of the month decides whether the last one completed: joined on the
  // 20th and left on the 5th is not another month of service.
  if (end.getDate() < start.getDate()) months -= 1;

  if (months < 1) {
    const days = Math.max(0, Math.round((end.getTime() - start.getTime()) / 86_400_000));
    return `${days} day${days === 1 ? '' : 's'}`;
  }

  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [
    years > 0 ? `${years} year${years === 1 ? '' : 's'}` : '',
    rest > 0 ? `${rest} month${rest === 1 ? '' : 's'}` : '',
  ].filter(Boolean);

  return parts.join(' ');
}

/**
 * The exit as merge values.
 *
 * Dates come out formatted, because they go straight onto paper — a certificate
 * carrying `2026-08-30` is a certificate a school hands back. A field that is
 * genuinely not known yet (`relieved_on`, before somebody is relieved) is left
 * out entirely rather than emptied, so the preview asks for it instead of
 * printing a gap; see `withoutBlanks` in `letter-print.ts`.
 */
export function exitMergeValues(
  exit: StaffExitRow,
  dateOfJoining: string | null,
): Record<string, string> {
  const values: Record<string, string> = {
    last_working_day: formatDate(exit.last_working_day),
    resignation_date: formatDate(exit.requested_at.slice(0, 10)),
    exit_reason: exit.reason,
    destination: exit.destination ?? '',
    relieved_on: exit.relieved_on ? formatDate(exit.relieved_on) : '',
    decided_on: exit.decided_at ? formatDate(exit.decided_at.slice(0, 10)) : '',
    // Measured to the last working day rather than to the relieving date: a
    // school that relieves somebody a fortnight late has not employed them for
    // that fortnight, and the certificate must not say it did.
    service_period: servicePeriod(dateOfJoining, exit.last_working_day),
  };

  return values;
}

/**
 * One exit, read whole, for the letter about it.
 *
 * Returns null rather than throwing when the row is gone — every caller here is
 * a server action that owes the clerk a sentence, not a stack trace.
 */
export async function loadExitSubject(exitId: string): Promise<ExitLetterSubject | null> {
  const supabase = await createClient();

  const { data: exit } = await supabase
    .from('staff_exits')
    .select('*')
    .eq('id', exitId)
    .maybeSingle();

  if (!exit) return null;

  const { data: staff } = await supabase
    .from('staff')
    .select('id, first_name, last_name, department, date_of_joining')
    .eq('id', exit.staff_id)
    .maybeSingle();

  if (!staff) return null;

  return {
    exit: exit as StaffExitRow,
    staffId: staff.id,
    staffName: fullName(staff.first_name, staff.last_name),
    department: staff.department,
    dateOfJoining: staff.date_of_joining,
  };
}

/** The values one exit contributes to its letters, ready to hand to the merge. */
export function exitLetterValues(subject: ExitLetterSubject): Record<string, string> {
  return exitMergeValues(subject.exit, subject.dateOfJoining);
}
