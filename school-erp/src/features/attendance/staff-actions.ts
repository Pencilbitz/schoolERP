'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  fail,
  failed,
  guardedAction,
  invalid,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import {
  loadStaffDay,
  loadPunches,
  type PunchRow,
  type StaffDay,
} from '@/features/attendance/staff-register';
import {
  manualPunchSchema,
  saveStaffRegisterSchema,
  staffDaySchema,
} from '@/features/attendance/schema';

/**
 * Mark a staff day the hardware said nothing about.
 *
 * `present` is not among the statuses this accepts — the schema refuses it and
 * so does the thinking behind it. Present is what having a punch MEANS, and an
 * office that can type "present" for a day with no punch has an attendance
 * system that proves nothing. Somebody who genuinely was at work on a day the
 * terminal missed gets a manual *punch*, with a note saying why, which is a
 * claim with an author rather than a status with none.
 */
export async function markStaffDay(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('staff', staffDaySchema, input, async (values, session) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('staff_attendance_days')
      .upsert(
        {
          school_id: session.schoolId,
          staff_id: values.staff_id,
          date: values.date,
          status: values.status,
          // The day view offers only the built-in statuses, so a day set here
          // is no longer whichever of the school's own (0627) it was before.
          status_type_id: null,
          remark: values.remark || null,
          marked_by: session.userId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'staff_id,date' },
      );

    if (error) throw new Error(describeError(error));

    revalidatePath('/attendance/staff');
    return null;
  });
}

/**
 * Clear a statement the office made.
 *
 * Deleting the day row is right where the row is purely the office's own
 * assertion — an absence typed by mistake should leave no trace, because it was
 * never evidence of anything. Where punches exist the row is derived from them
 * and deleting it would orphan the day, so that is refused: the fix there is a
 * new punch, not a disappearing record.
 */
export async function clearStaffDay(staffId: string, date: string): Promise<ActionResult<null>> {
  try {
    await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { data: day } = await supabase
      .from('staff_attendance_days')
      .select('id, punches')
      .eq('staff_id', staffId)
      .eq('date', date)
      .maybeSingle();

    if (!day) return ok(null);
    if (day.punches > 0) {
      return fail(
        'This day was recorded by a platform and cannot be cleared. Add a correcting punch instead.',
      );
    }

    /*
     * The date as well as the id, because this table is partitioned by month
     * (0420). A delete filtered only on `id` cannot be routed to a partition, so
     * Postgres locks and scans EVERY month the school has ever recorded to find
     * one row. The date is already a parameter of this function — it is the one
     * the row was just read by — so the fan-out costs nothing to avoid.
     */
    const { error } = await supabase
      .from('staff_attendance_days')
      .delete()
      .eq('id', day.id)
      .eq('date', date);
    if (error) return failed(error, { action: 'clearStaffDay' });

    revalidatePath('/attendance/staff');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'clearStaffDay' });
  }
}

/**
 * A punch keyed by hand.
 *
 * It goes into the same append-only table as the hardware's, carrying
 * `source = 'manual'`, the author, and a required note. That combination is the
 * point: the day still rolls up from its punches, the correction is visible as
 * a correction rather than as a mysteriously different total, and somebody's
 * name is on it.
 *
 * The same call serves staff and students because the two tables are shaped
 * alike — 0086 kept them that way so this would not need two implementations
 * that drift.
 */
export async function addManualPunch(input: unknown): Promise<ActionResult<null>> {
  const parsed = manualPunchSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    /**
     * The gate is chosen from the PARSED subject, not from the raw input, and
     * it is the same choice that picks the table below. A caller who claims
     * `student` is therefore asking for the student gate *and* the student
     * table — the two cannot be pointed at each other — and RLS on both tables
     * asks the same question again on the way in.
     */
    const session = await requirePage(values.subject === 'staff' ? 'staff' : 'attendance', 'edit');
    const supabase = await createClient();

    // The form gives local wall-clock with no zone, exactly as the office reads
    // it off a sign-in sheet. It is the school's own time, so it is read as
    // that — the same rule the ingest route applies to the device's stamp.
    const punchedAt = new Date(`${values.punched_at}:00+05:30`);
    if (Number.isNaN(punchedAt.getTime())) return fail('That is not a time we can read.');
    if (punchedAt.getTime() > Date.now()) {
      return fail('A punch cannot be recorded for a moment that has not happened.');
    }

    const punch = {
      school_id: session.schoolId,
      punched_at: punchedAt.toISOString(),
      punch_type: values.punch_type,
      source: 'manual' as const,
      note: values.note,
      created_by: session.userId,
    };

    const { error } =
      values.subject === 'staff'
        ? await supabase
            .from('staff_attendance_punches')
            .insert({ ...punch, staff_id: values.person_id })
        : await supabase
            .from('student_attendance_punches')
            .insert({ ...punch, student_id: values.person_id });

    if (error) {
      // The unique key is (person, instant, device). A hand-keyed punch has no
      // device, so this fires when the same minute is entered twice.
      if (error.code === '23505') return fail('That punch is already recorded.');
      return failed(error, { action: 'addManualPunch' });
    }

    revalidatePath(values.subject === 'staff' ? '/attendance/staff' : '/attendance');
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'addManualPunch' });
  }
}

/**
 * Declare a day a holiday for everyone.
 *
 * Skips anybody the terminals already saw. A caretaker who came in on Republic
 * Day to open the gate has a punch, and a bulk holiday that overwrote it would
 * be the office telling the hardware it was wrong — the exact direction 0085
 * refuses to allow. Their day stays `present`, which is also the row that lets
 * somebody notice they worked and owe them the day back.
 */
export async function markStaffHoliday(date: string): Promise<ActionResult<{ marked: number }>> {
  try {
    const session = await requirePage('staff', 'edit');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Use a valid date.');
    const supabase = await createClient();

    const [{ data: staff }, { data: existing }] = await Promise.all([
      supabase.from('staff').select('id').eq('status', 'active'),
      supabase
        .from('staff_attendance_days')
        .select('staff_id, punches')
        .eq('date', date),
    ]);

    const seen = new Set(
      (existing ?? []).filter((row) => row.punches > 0).map((row) => row.staff_id),
    );

    const rows = (staff ?? [])
      .filter((person) => !seen.has(person.id))
      .map((person) => ({
        school_id: session.schoolId,
        staff_id: person.id,
        date,
        status: 'holiday' as const,
        marked_by: session.userId,
        updated_at: new Date().toISOString(),
      }));

    if (rows.length === 0) return ok({ marked: 0 });

    const { error } = await supabase
      .from('staff_attendance_days')
      .upsert(rows, { onConflict: 'staff_id,date' });

    if (error) return failed(error, { action: 'rows' });

    revalidatePath('/attendance/staff');
    return ok({ marked: rows.length });
  } catch (error) {
    return failed(error, { action: 'rows' });
  }
}

/**
 * The punches behind one person's day, fetched on demand.
 *
 * A thin wrapper so a client component can reach a `server-only` loader. The
 * list is opened rarely — one row at a time, when somebody disputes a total —
 * so fetching it with the page would be a join across every staff member to
 * populate a drawer nobody opens.
 */
export async function fetchPunches(
  staffId: string,
  date: string,
): Promise<ActionResult<PunchRow[]>> {
  try {
    return ok(await loadPunches(staffId, date));
  } catch (error) {
    return failed(error, { action: 'fetchPunches' });
  }
}

/* -------------------------------------------------------------------------- */
/* Marking the staffroom by hand                                              */
/* -------------------------------------------------------------------------- */

/**
 * The staffroom for one date, fetched by the marking screen.
 *
 * A thin wrapper over the `server-only` loader, for the same reason
 * `fetchPunches` is one: the marking screen holds the date in client state so
 * that switching between the children's register and the staffroom keeps the
 * day you are looking at, and a client component cannot reach a server-only
 * module directly.
 */
export async function fetchStaffDay(date: string): Promise<ActionResult<StaffDay>> {
  try {
    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail('Use a valid date.');
    return ok(await loadStaffDay(date || null));
  } catch (error) {
    return failed(error, { action: 'fetchStaffDay' });
  }
}

/**
 * Mark the whole staffroom for a day, the way a class register is marked.
 *
 * ── Why this may write `present` when the row menu may not ─────────────────
 * `markStaffDay` above refuses `present`, and it is right to: it lives on the
 * biometric day view, where every present on the screen came from a terminal
 * and the office typing one more would be overruling the evidence.
 *
 * This is the other half of the same argument. A school with no terminal has no
 * evidence to overrule — for them, staff attendance today is a column of "no
 * record" that nothing can ever fill, because the only writer of `present` is
 * hardware they do not own. Refusing them a register does not make their
 * attendance more truthful; it makes it non-existent.
 *
 * The distinction is kept rather than dissolved. A day written here carries
 * `punches = 0` and this user's id in `marked_by`; a recorded one carries
 * punches and a `first_in`. Both screens print which is which — "stated" beside
 * a typed present, the punch time beside a proven one — so nobody reads the two
 * as the same claim.
 *
 * Anybody the terminals already saw is skipped outright, so an office running
 * "mark everyone present" over a half-biometric school cannot flatten a real
 * arrival time into a typed assertion.
 */
export async function saveStaffRegister(
  input: unknown,
): Promise<ActionResult<{ saved: number; skipped: number }>> {
  const parsed = saveStaffRegisterSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { data: recorded } = await supabase
      .from('staff_attendance_days')
      .select('staff_id, punches')
      .eq('date', parsed.data.date)
      .gt('punches', 0);

    const punched = new Set((recorded ?? []).map((row) => row.staff_id));

    /**
     * The school's own staff statuses (0627), read back rather than trusted —
     * the same rule as the children's register. Archived ones are accepted so
     * re-saving a day already marked with one does not fail.
     */
    const typeIds = [
      ...new Set(parsed.data.entries.map((entry) => entry.status_type_id).filter(Boolean)),
    ] as string[];
    const countsAs = new Map<string, 'present' | 'absent' | 'leave'>();
    if (typeIds.length > 0) {
      const { data: types, error: typeError } = await supabase
        .from('staff_attendance_status_types')
        .select('id, counts_as')
        .in('id', typeIds);
      if (typeError) return failed(typeError, { action: 'saveStaffRegister' });
      for (const type of types ?? []) countsAs.set(type.id, type.counts_as);
      if (countsAs.size < typeIds.length) {
        return fail('One of the statuses on this register has been removed. Reload the page and mark again.');
      }
    }

    const rows = parsed.data.entries
      .filter((entry) => !punched.has(entry.staff_id))
      .map((entry) => ({
        school_id: session.schoolId,
        staff_id: entry.staff_id,
        date: parsed.data.date,
        status:
          (entry.status_type_id ? countsAs.get(entry.status_type_id) : undefined) ?? entry.status,
        // Sent even when null, so moving someone off "On Duty" clears the name.
        status_type_id: entry.status_type_id ?? null,
        remark: entry.remark || null,
        marked_by: session.userId,
        updated_at: new Date().toISOString(),
      }));

    const skipped = parsed.data.entries.length - rows.length;
    if (rows.length === 0) return ok({ saved: 0, skipped });

    const { error } = await supabase
      .from('staff_attendance_days')
      .upsert(rows, { onConflict: 'staff_id,date' });

    if (error) return failed(error, { action: 'saveStaffRegister' });

    revalidatePath('/attendance');
    revalidatePath('/attendance/staff');
    return ok({ saved: rows.length, skipped });
  } catch (error) {
    return failed(error, { action: 'saveStaffRegister' });
  }
}

/**
 * The staffroom's version of `loadMarkedDays` — which days of a month have an
 * answer for anybody, and how many people that answer covers.
 *
 * Counted against active staff rather than against the calendar, for the reason
 * the month view already states: there is no table of working days to check
 * against, so treating every date as one would paint a row of red dots down
 * every Sunday in the year.
 */
export async function loadStaffMarkedDays(
  month: string,
): Promise<ActionResult<{ month: string; roll: number; days: { date: string; marked: number; absent: number; leave: number }[] }>> {
  try {
    await requirePage('staff');
    if (!/^\d{4}-\d{2}$/.test(month)) return fail('Use a month like 2026-08.');
    const supabase = await createClient();

    const [year, mon] = month.split('-').map(Number);
    const last = new Date(Date.UTC(year, mon, 0)).getUTCDate();

    const [{ count }, { data: rows, error }] = await Promise.all([
      supabase.from('staff').select('id', { count: 'exact', head: true }).eq('status', 'active'),
      supabase
        .from('staff_attendance_days')
        .select('date, status')
        .gte('date', `${month}-01`)
        .lte('date', `${month}-${String(last).padStart(2, '0')}`),
    ]);

    if (error) return failed(error, { action: 'loadStaffMarkedDays' });

    const byDate = new Map<string, { date: string; marked: number; absent: number; leave: number }>();
    for (const row of rows ?? []) {
      const day = byDate.get(row.date) ?? { date: row.date, marked: 0, absent: 0, leave: 0 };
      day.marked += 1;
      if (row.status === 'absent') day.absent += 1;
      if (row.status === 'leave') day.leave += 1;
      byDate.set(row.date, day);
    }

    return ok({ month, roll: count ?? 0, days: [...byDate.values()] });
  } catch (error) {
    return failed(error, { action: 'loadStaffMarkedDays' });
  }
}
