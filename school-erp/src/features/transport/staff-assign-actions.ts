'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import {
  fail,
  failed,
  invalid,
  isRedirectError,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * Staff riders (0294).
 *
 * Deliberately separate from `assignRider` / `endRide` in `actions.ts`, and
 * writing to a separate table, because staff ride FREE. Nothing in this file
 * touches a fee schedule, an instalment boundary or a fee card — there is no
 * fare to work out, so there is no preview to run and nothing to reconcile.
 * The whole shape of the student path exists to get money right; none of it
 * applies here, and borrowing it would only create somewhere for a fare to
 * appear later.
 */

const DIRECTIONS = ['pickup', 'drop', 'both'] as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((value) => (value ? value : null));

const staffAssignmentSchema = z.object({
  staff_id: z.uuid('Pick the staff member'),
  stop_id: z.uuid('Pick the stop'),
  direction: z.enum(DIRECTIONS).default('both'),
  starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the first day'),
  change_reason: optionalText(200),
  notes: optionalText(200),
});

const endStaffAssignmentSchema = z.object({
  id: z.uuid(),
  ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the last day'),
});

function refresh(staffId?: string) {
  revalidatePath('/transport');
  revalidatePath('/transport/assign');
  if (staffId) revalidatePath(`/transport/assign/${staffId}`);
}

/** Seat a staff member at a stop. */
export async function assignStaffRider(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  try {
    const session = await requirePage('transport', 'edit');
    const parsed = staffAssignmentSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('transport_staff_assignments')
      .insert({ ...parsed.data, school_id: session.schoolId, created_by: session.userId })
      .select('id')
      .single();

    if (error) {
      // The partial unique index on live rides: nobody boards at two stops on
      // the same morning.
      if (error.code === '23505') {
        return fail(
          'This staff member already rides in that direction. End the current service before starting another.',
        );
      }
      return failed(error, { action: 'assignStaffRider' });
    }

    refresh(parsed.data.staff_id);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'assignStaffRider' });
  }
}

/**
 * End a staff ride.
 *
 * Not a delete, for the same reason the student one is not: somebody who rode
 * from July to December rode, and the roll for a day in September has to stay
 * answerable afterwards.
 */
export async function endStaffRide(input: unknown): Promise<ActionResult<null>> {
  try {
    await requirePage('transport', 'edit');
    const parsed = endStaffAssignmentSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();
    const { data, error } = await supabase
      .from('transport_staff_assignments')
      .update({ ends_on: parsed.data.ends_on })
      .eq('id', parsed.data.id)
      .select('staff_id')
      .maybeSingle();

    if (error) {
      // `ends_on >= starts_on` — a ride cannot end before it began.
      if (error.code === '23514') {
        return fail('The last day cannot be before the day the service started.');
      }
      return failed(error, { action: 'endStaffRide' });
    }

    refresh(data?.staff_id);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'endStaffRide' });
  }
}
