'use server';

import { revalidatePath } from 'next/cache';

import { describeError, fail, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import { isRunKind, type RunKind, type RunMark } from './run-register';

/**
 * The bus register's writes. Each one is a call to a 0663 definer, which
 * re-checks who may mark which bus — the `requirePage` here only keeps a
 * signed-out or grant-less browser from reaching it.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export async function markRun(input: {
  routeId: string;
  kind: RunKind;
  date: string;
  marks: { studentId: string; status: RunMark | null }[];
}): Promise<ActionResult<{ saved: number; skipped: number }>> {
  try {
    await requirePage('transport', 'edit');
    if (!isRunKind(input.kind)) return fail('Pick a pick-up or a drop run.');
    if (!DATE.test(input.date)) return fail('Pick a date.');
    if (input.marks.length === 0) return fail('Nothing has changed.');

    const supabase = await createClient();
    const { data, error } = await supabase.rpc('transport_mark_run', {
      p_route: input.routeId,
      p_kind: input.kind,
      p_date: input.date,
      p_marks: input.marks.map((mark) => ({ student_id: mark.studentId, status: mark.status })),
      p_method: 'web',
    });
    if (error) return fail(error.message);

    const result = (data ?? {}) as { saved?: number; skipped?: number };
    revalidatePath('/transport/attendance');
    return ok({ saved: result.saved ?? 0, skipped: result.skipped ?? 0 });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}

export async function setTripStatus(input: {
  routeId: string;
  kind: RunKind;
  status: 'started' | 'completed';
}): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    if (!isRunKind(input.kind)) return fail('Pick a pick-up or a drop run.');

    const supabase = await createClient();
    const { error } = await supabase.rpc('transport_set_trip_status', {
      p_route: input.routeId,
      p_kind: input.kind,
      p_status: input.status,
    });
    if (error) return fail(error.message);

    revalidatePath('/transport/attendance');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}

/** The transport manager parents see on their phone. Null clears it. */
export async function setTransportManager(staffId: string | null): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('transport', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.from('transport_settings').upsert(
      {
        school_id: session.schoolId,
        manager_staff_id: staffId || null,
        updated_by: session.userId,
      },
      { onConflict: 'school_id' },
    );
    if (error) return fail(error.message);

    revalidatePath('/transport/drivers');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}

export type SwapMode = 'day' | 'range' | 'permanent';

/**
 * Swap the bus, driver or attendant on a run — 0664.
 *
 * `day` and `range` write day swaps (`transport_run_overrides`); `permanent`
 * changes the route's usual crew from `from` onward. Empty ids keep the usual.
 */
export async function swapRunCrew(input: {
  routeId: string;
  kind: RunKind | 'both';
  mode: SwapMode;
  from: string;
  to: string | null;
  vehicleId: string | null;
  driverId: string | null;
  attendantId: string | null;
  reason: string | null;
}): Promise<ActionResult<{ count: number }>> {
  try {
    await requirePage('transport', 'edit');
    if (!DATE.test(input.from)) return fail('Pick the day the change starts.');
    if (input.mode === 'range' && (!input.to || !DATE.test(input.to))) {
      return fail('Pick the last day of the change.');
    }
    if (!input.vehicleId && !input.driverId && !input.attendantId) {
      return fail('Choose the bus, the driver or the attendant to change.');
    }

    const supabase = await createClient();
    const { data, error } =
      input.mode === 'permanent'
        ? await supabase.rpc('transport_set_usual_crew', {
            p_route: input.routeId,
            p_kind: input.kind,
            p_from: input.from,
            p_vehicle: input.vehicleId,
            p_driver: input.driverId,
            p_attendant: input.attendantId,
          })
        : await supabase.rpc('transport_set_run_override', {
            p_route: input.routeId,
            p_kind: input.kind,
            p_from: input.from,
            p_to: input.mode === 'range' ? input.to : null,
            p_vehicle: input.vehicleId,
            p_driver: input.driverId,
            p_attendant: input.attendantId,
            p_reason: input.reason,
          });
    if (error) return fail(error.message);

    revalidatePath('/transport/attendance');
    revalidatePath('/transport');
    return ok({ count: Number(data ?? 0) });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}

/** Remove day swaps, putting the usual crew back on those days. */
export async function clearRunSwap(input: {
  routeId: string;
  kind: RunKind | 'both';
  from: string;
  to?: string | null;
}): Promise<ActionResult<{ count: number }>> {
  try {
    await requirePage('transport', 'edit');
    if (!DATE.test(input.from)) return fail('Pick a day.');
    const supabase = await createClient();
    const { data, error } = await supabase.rpc('transport_clear_run_override', {
      p_route: input.routeId,
      p_kind: input.kind,
      p_from: input.from,
      p_to: input.to ?? null,
    });
    if (error) return fail(error.message);
    revalidatePath('/transport/attendance');
    return ok({ count: Number(data ?? 0) });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return fail(describeError(error));
  }
}
