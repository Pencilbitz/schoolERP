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
import { canApprove } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/**
 * Leaving a job.
 *
 * The student exit's shape, for a person who is paid: raised, agreed, and then
 * — on a later day — relieved. The staff row goes inactive on that last step
 * and not before, because somebody serving notice is teaching on Monday.
 *
 * Every rule here is also a rule in the database (0088): relieving needs an
 * approval, and a routed school's decision has to come from the named person.
 * These read the settings first so the refusal can be a sentence rather than a
 * trigger's exception — never instead of the guard.
 */

const requestSchema = z.object({
  staff_id: z.uuid(),
  last_working_day: z.string().trim().min(4, 'Say when they stop working'),
  reason: z.string().trim().min(3, 'Give a reason').max(300),
  destination: z.string().trim().max(160).optional().default(''),
});

const decisionSchema = z.object({
  id: z.uuid(),
  decision: z.enum(['approved', 'rejected']),
  note: z.string().trim().max(300).default(''),
});

const reliefSchema = z.object({
  id: z.uuid(),
  relieved_on: z.string().trim().min(4, 'Say which day they were relieved'),
  certificate_fields: z.record(z.string().max(60), z.string().max(500)).default({}),
});

/** Who this school routes staff exits to. Empty means anyone with the grant. */
async function staffExitRoute(schoolId: string): Promise<string[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('approval_routes')
    .select('approver_ids')
    .eq('school_id', schoolId)
    .eq('action_key', 'staff_exit')
    .maybeSingle();

  return data?.approver_ids ?? [];
}

/**
 * Raise a resignation.
 *
 * Writes a request and nothing else. Nobody comes off the staff, nobody comes
 * off the timetable, and payroll is untouched — the same discipline as a child
 * staying on the roll until the certificate is issued.
 */
export async function initiateStaffExit(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    const supabase = await createClient();

    const { data: person } = await supabase
      .from('staff')
      .select('id, status')
      .eq('id', parsed.data.staff_id)
      .maybeSingle();

    if (!person) return fail('That member of staff no longer exists.');
    if (person.status !== 'active') return fail('That person has already left.');

    const { data, error } = await supabase
      .from('staff_exits')
      .insert({
        school_id: session.schoolId,
        staff_id: person.id,
        last_working_day: parsed.data.last_working_day,
        reason: parsed.data.reason,
        destination: parsed.data.destination || null,
        requested_by: session.userId,
      })
      .select('id')
      .single();

    if (error) {
      // The partial unique index is the real guard; this makes it a sentence.
      if (error.code === '23505') {
        return fail('A resignation is already in progress for this person.');
      }
      return failed(error, { action: 'initiateStaffExit' });
    }

    revalidatePath('/staff/exits');
    revalidatePath('/staff');
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'initiateStaffExit' });
  }
}

/** Agree, or refuse. */
export async function decideStaffExit(input: unknown): Promise<ActionResult<{ status: string }>> {
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'staff')) {
      return fail('You do not have permission to approve a resignation.');
    }

    const supabase = await createClient();
    const approvers = await staffExitRoute(session.schoolId);

    if (approvers.length > 0 && !approvers.includes(session.userId)) {
      const { data: named } = await supabase
        .from('profiles')
        .select('full_name, email')
        .in('id', approvers);

      const names = (named ?? [])
        .map((row) => row.full_name ?? row.email)
        .filter(Boolean)
        .join(', ');

      return fail(
        names
          ? `This school routes staff exits to ${names}. Only they can decide this one.`
          : 'This school routes staff exits to a named approver, and you are not one of them.',
      );
    }

    const { data, error } = await supabase
      .from('staff_exits')
      .update({
        status: parsed.data.decision,
        decided_by: session.userId,
        decided_at: new Date().toISOString(),
        decision_note: parsed.data.note || null,
      })
      .eq('id', parsed.data.id)
      .eq('status', 'requested')
      .select('status')
      .maybeSingle();

    if (error) return failed(error, { action: 'names' });
    if (!data) return fail('Somebody else has already decided this one.');

    revalidatePath('/staff/exits');
    return ok({ status: data.status });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'names' });
  }
}

/**
 * The day they actually go.
 *
 * This is the write that takes somebody off the staff — a database trigger
 * flips `staff.status` to inactive on the same statement, so the directory, the
 * timetable and every class list agree the moment this returns. There is no
 * window in which one screen says relieved and another says present.
 */
export async function relieveStaff(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = reliefSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('staff', 'edit');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'staff')) {
      return fail('Relieving somebody needs the approve permission on staff.');
    }

    const supabase = await createClient();

    const { data, error } = await supabase
      .from('staff_exits')
      .update({
        status: 'relieved',
        relieved_on: parsed.data.relieved_on,
        certificate_fields: parsed.data.certificate_fields,
        relieved_by: session.userId,
      })
      .eq('id', parsed.data.id)
      // Only from approved, which the trigger also enforces. Stated here as
      // well so the message names the reason rather than surfacing an exception.
      .eq('status', 'approved')
      .select('id')
      .maybeSingle();

    if (error) return failed(error, { action: 'relieveStaff' });
    if (!data) {
      return fail('This resignation has to be approved before somebody can be relieved.');
    }

    revalidatePath('/staff/exits');
    revalidatePath('/staff');
    revalidatePath('/dashboard');
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'relieveStaff' });
  }
}

/**
 * Put somebody back on the staff.
 *
 * A resignation withdrawn the week after it was actioned is rare and it
 * happens. The trigger sets `staff.status` back to active, so the way back is
 * one button rather than a second staff record that duplicates a person.
 */
export async function reverseStaffRelief(exitId: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('staff', 'edit');
    if (!canApprove({ role: session.role, permissions: session.permissions }, 'staff')) {
      return fail('Putting somebody back on the staff needs the approve permission.');
    }

    const supabase = await createClient();

    const { data, error } = await supabase
      .from('staff_exits')
      .update({ status: 'approved', relieved_on: null, relieved_by: null })
      .eq('id', exitId)
      .eq('status', 'relieved')
      .select('id')
      .maybeSingle();

    if (error) return failed(error, { action: 'reverseStaffRelief' });
    if (!data) return fail('That exit is not in a relieved state.');

    revalidatePath('/staff/exits');
    revalidatePath('/staff');
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'reverseStaffRelief' });
  }
}
