import 'server-only';

import { formatDate } from '@/lib/format';
import { selectAll } from '@/lib/supabase/select-all';
import type { createClient } from '@/lib/supabase/server';

/**
 * Is this class on leave on this date, according to the school calendar?
 *
 * The students' register files a day against a class NAME and a year
 * (`attendance.class_name`, `academic_session_id`), while the calendar names
 * classes by id (`holiday_classes.class_id`). This is the one translation
 * between the two, so the register screen, its save action, "close the day",
 * the bulk upload and the attendance dashboard all ask the same question and
 * get the same answer. The database trigger in 0634 asks it again for writers
 * that never come through here (the mobile app).
 *
 * Leave means `closes_school`. Whole-school leave covers every class; leave
 * naming classes covers those classes; leave naming only departments is about
 * staff and covers no class register.
 */

export interface CalendarLeaveDay {
  /** The leave's name on the calendar — "Diwali", "Class 10 study leave". */
  name: string;
  wholeSchool: boolean;
}

export interface LeaveLookup {
  /** The leave covering this class on this date, or null when the register is open. */
  on(date: string, className: string | null | undefined): CalendarLeaveDay | null;
}

interface ClosureRow {
  name: string;
  start_date: string;
  end_date: string;
  is_school_wide: boolean;
  holiday_classes: { class_id: string }[] | null;
}

const normalise = (name: string) => name.trim().toLowerCase();

/** Every closure touching `[from, to]`, ready to answer for any class of `sessionId`. */
export async function calendarLeaveBetween(
  supabase: Awaited<ReturnType<typeof createClient>>,
  from: string,
  to: string,
  sessionId: string | null,
): Promise<LeaveLookup> {
  const rows = await selectAll<ClosureRow>(
    () =>
      supabase
        .from('holidays')
        .select('name, start_date, end_date, is_school_wide, holiday_classes(class_id)')
        .eq('closes_school', true)
        .lte('start_date', to)
        .gte('end_date', from) as never,
    { label: 'holidays/register-leave' },
  );

  // Class names for the ids the scoped closures name, in the register's year.
  const classIds = [
    ...new Set(rows.flatMap((row) => (row.holiday_classes ?? []).map((join) => join.class_id))),
  ];
  const nameById = new Map<string, string>();
  if (classIds.length > 0) {
    let query = supabase.from('classes').select('id, name').in('id', classIds);
    if (sessionId) query = query.eq('academic_session_id', sessionId);
    const { data, error } = await query;
    if (error) throw error;
    for (const row of data ?? []) nameById.set(row.id, normalise(row.name));
  }

  return {
    on(date, className) {
      const wanted = className ? normalise(className) : null;
      let scoped: CalendarLeaveDay | null = null;
      for (const row of rows) {
        if (date < row.start_date || date > row.end_date) continue;
        if (row.is_school_wide) return { name: row.name, wholeSchool: true };
        if (
          !scoped &&
          wanted &&
          (row.holiday_classes ?? []).some((join) => nameById.get(join.class_id) === wanted)
        ) {
          scoped = { name: row.name, wholeSchool: false };
        }
      }
      return scoped;
    },
  };
}

/** One class on one date. */
export async function registerLeaveOn(
  supabase: Awaited<ReturnType<typeof createClient>>,
  date: string,
  sessionId: string | null,
  className: string,
): Promise<CalendarLeaveDay | null> {
  return (await calendarLeaveBetween(supabase, date, date, sessionId)).on(date, className);
}

/** The sentence a refused mark is answered with. The 0634 trigger says the same. */
export function registerLeaveRefusal(leave: CalendarLeaveDay, className: string, date: string): string {
  const day = formatDate(date);
  return leave.wholeSchool
    ? `${day} is a leave day on the school calendar (${leave.name}), so attendance is not taken. To take it, change that leave on the calendar.`
    : `${className} is on leave on ${day} on the school calendar (${leave.name}), so attendance is not taken for it. To take it, take ${className} off that leave on the calendar.`;
}
