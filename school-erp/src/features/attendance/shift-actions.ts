'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  failed,
  guardedAction,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import {
  endAssignmentSchema,
  resyncSchema,
  shiftAssignmentSchema,
  shiftSchema,
} from '@/features/attendance/shift-schema';

/**
 * Shift configuration — 0382.
 *
 * Everything here is gated on `staff` with `edit`, which `guardedAction`
 * applies for itself. Nothing in this file writes a derived column: the trigger
 * owns `late_minutes`, `worked_minutes` and `day_value`, and an action that
 * could set them would be an action that could forge them.
 */

const SHIFT_PATHS = ['/settings/staff-shifts', '/attendance/staff'];

function refresh() {
  for (const path of SHIFT_PATHS) revalidatePath(path);
}

export async function saveShift(input: unknown): Promise<ActionResult<{ id: string }>> {
  return guardedAction('staff', shiftSchema, input, async (values, session) => {
    const supabase = await createClient();

    const row = {
      school_id: session.schoolId,
      name: values.name,
      starts_at: values.starts_at,
      ends_at: values.ends_at,
      grace_in_minutes: values.grace_in_minutes,
      grace_out_minutes: values.grace_out_minutes,
      break_minutes: values.break_minutes,
      min_full_day_minutes: values.min_full_day_minutes,
      min_half_day_minutes: values.min_half_day_minutes,
      half_day_after_late_minutes: values.half_day_after_late_minutes,
      weekly_offs: values.weekly_offs,
      is_active: values.is_active,
      is_default: values.is_default,
    };

    /*
     * One default per school is a partial unique index, so making a second one
     * is a 23505 rather than a silent second default. Standing the old one down
     * first turns "that value already exists" into the thing the user meant.
     */
    if (values.is_default) {
      await supabase
        .from('staff_shifts')
        .update({ is_default: false })
        .eq('is_default', true)
        .neq('id', values.id ?? '00000000-0000-0000-0000-000000000000');
    }

    const query = values.id
      ? supabase.from('staff_shifts').update(row).eq('id', values.id).select('id').single()
      : supabase.from('staff_shifts').insert(row).select('id').single();

    const { data, error } = await query;
    if (error) throw new Error(describeError(error));

    refresh();
    return { id: data.id };
  });
}

/**
 * Retire a shift without erasing the days judged against it.
 *
 * A delete would cascade `shift_id` on every day row to null and quietly strip
 * the record of what those people were due to do — the numbers would stay and
 * the reason for them would be gone. Deactivating stops it being assigned and
 * leaves the history readable, which is the same choice the fee module makes
 * about structures nobody may delete.
 */
export async function setShiftActive(id: string, active: boolean): Promise<ActionResult<null>> {
  try {
    await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('staff_shifts')
      .update({ is_active: active })
      .eq('id', id);
    if (error) return failed(error, { action: 'setShiftActive' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setShiftActive' });
  }
}

/* -------------------------------------------------------------------------- */
/* Putting people on it                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Assign a shift to one or many, from a date.
 *
 * The standing assignment for that weekday-slot is CLOSED rather than replaced:
 * it ends the day before the new one starts, so last month keeps the answer it
 * was actually judged under. A unique index enforces one open row per slot, and
 * closing first is what keeps this from being a 23505 on every second save.
 */
export async function assignShift(input: unknown): Promise<ActionResult<{ assigned: number }>> {
  return guardedAction('staff', shiftAssignmentSchema, input, async (values, session) => {
    const supabase = await createClient();

    const previousDay = new Date(`${values.effective_from}T00:00:00Z`);
    previousDay.setUTCDate(previousDay.getUTCDate() - 1);
    const closesOn = previousDay.toISOString().slice(0, 10);

    const closing = supabase
      .from('staff_shift_assignments')
      .update({ effective_to: closesOn })
      .in('staff_id', values.staff_ids)
      .is('effective_to', null);

    // `.is('weekday', null)` and `.eq('weekday', n)` are different filters, and
    // sending the wrong one closes the general assignment when the user only
    // meant to change Saturdays.
    const { error: closeError } = await (values.weekday === null
      ? closing.is('weekday', null)
      : closing.eq('weekday', values.weekday));
    if (closeError) throw new Error(describeError(closeError));

    /*
     * An assignment that would close on the day before it starts never stood
     * for anything — somebody saved twice, or corrected a date the same
     * morning. Left in place it is a row saying "this applied for minus one
     * day", which the roster then has to explain.
     */
    await supabase
      .from('staff_shift_assignments')
      .delete()
      .in('staff_id', values.staff_ids)
      .eq('effective_to', closesOn)
      .gt('effective_from', closesOn);

    const { error, count } = await supabase.from('staff_shift_assignments').insert(
      values.staff_ids.map((staffId) => ({
        school_id: session.schoolId,
        staff_id: staffId,
        shift_id: values.shift_id,
        weekday: values.weekday,
        effective_from: values.effective_from,
        note: values.note || null,
        created_by: session.userId,
      })),
      { count: 'exact' },
    );
    if (error) throw new Error(describeError(error));

    /*
     * Days already on file do not follow a roster change on their own — see
     * 0382 §4. From the date it takes effect forward, though, they should:
     * anything already recorded there was judged with no shift or the wrong
     * one, and leaving it is how a screen shows a fresh roster beside stale
     * arithmetic.
     */
    const { error: resyncError } = await supabase.rpc('resync_staff_shift_days', {
      p_from: values.effective_from,
      p_to: new Date().toISOString().slice(0, 10),
      p_staff: null,
    });
    if (resyncError) throw new Error(describeError(resyncError));

    refresh();
    return { assigned: count ?? values.staff_ids.length };
  });
}

/** Stand an assignment down on a date, leaving the days it governed alone. */
export async function endAssignment(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('staff', endAssignmentSchema, input, async (values) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('staff_shift_assignments')
      .update({ effective_to: values.effective_to })
      .eq('id', values.id);
    if (error) throw new Error(describeError(error));

    refresh();
    return null;
  });
}

/**
 * Recompute a named stretch of days.
 *
 * For corrections, not handovers. A shift edited because the school actually
 * changed its hours should be a NEW shift from a date; this is for the case
 * where the times were typed wrong and the days computed from them are
 * therefore wrong too.
 */
export async function resyncShiftDays(input: unknown): Promise<ActionResult<{ days: number }>> {
  return guardedAction('staff', resyncSchema, input, async (values) => {
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('resync_staff_shift_days', {
      p_from: values.from,
      p_to: values.to,
      p_staff: values.staff_id || null,
    });
    if (error) throw new Error(describeError(error));

    refresh();
    return { days: Number(data ?? 0) };
  });
}
