'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { recordAudit } from '@/lib/audit';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

import {
  staffStatusTypeSchema,
  statusTypeIdSchema,
  studentStatusTypeSchema,
} from '@/features/attendance/schema';
import {
  COUNTS_AS_LABEL,
  valueLabel,
  type StatusAudience,
} from '@/features/attendance/status-types';

/**
 * Settings → Attendance → Student statuses / Staff statuses — 0627.
 *
 * Two lists with one shape, so one set of private helpers does the work and
 * the exported actions only say which list. Each list answers to the grant of
 * the register it feeds — `attendance` for the children's, `staff` for the
 * staffroom's — the same keys its row security uses.
 *
 * Archived, never deleted: a status that was ever picked is named on those
 * days in the register, and the day keeps its name after the status is
 * retired.
 */

interface StatusList {
  /**
   * Typed as the student table for both lists. The two tables have the same
   * columns, and a union of two table names makes every query builder method a
   * union of overloads the compiler cannot call. The staff list's narrower
   * `counts_as` is enforced by its own schema below and by its CHECK.
   */
  table: 'student_attendance_status_types';
  page: 'attendance' | 'staff';
  schema: typeof studentStatusTypeSchema;
  path: string;
  entity: string;
}

const LISTS: Record<StatusAudience, StatusList> = {
  student: {
    table: 'student_attendance_status_types',
    page: 'attendance',
    schema: studentStatusTypeSchema,
    path: '/settings/attendance/student-statuses',
    entity: 'student_attendance_status_type',
  },
  staff: {
    table: 'staff_attendance_status_types' as StatusList['table'],
    page: 'staff',
    // Same fields, a narrower `counts_as` — validated with its own schema.
    schema: staffStatusTypeSchema as unknown as StatusList['schema'],
    path: '/settings/attendance/staff-statuses',
    entity: 'staff_attendance_status_type',
  },
};

/**
 * Refuses a name or code another LIVE status already has, in words.
 *
 * The partial unique indexes refuse it too, but as "That value already
 * exists" — which does not say whether it was the name or the code. Archived
 * ones are left out, matching the indexes: retiring "OD" frees the code.
 */
async function clash(
  audience: StatusAudience,
  values: { name: string; code: string },
  exceptId?: string,
): Promise<string | null> {
  const supabase = await createClient();
  let query = supabase
    .from(LISTS[audience].table)
    .select('id, name, code')
    .eq('is_active', true);
  if (exceptId) query = query.neq('id', exceptId);

  const { data } = await query;
  for (const row of data ?? []) {
    if (row.code === values.code) return `“${row.name}” already uses the code ${row.code}.`;
    if (row.name.toLowerCase() === values.name.toLowerCase()) {
      return `There is already a status called “${row.name}”.`;
    }
  }
  return null;
}

/**
 * The value stored for a status (0630). Absent and leave are worth nothing by
 * definition — the database refuses anything else — so the select's answer is
 * only read for a status that counts as present or late.
 */
function valueOf(values: { counts_as: string; attendance_value: string }): number {
  return values.counts_as === 'present' || values.counts_as === 'late'
    ? Number(values.attendance_value)
    : 0;
}

function refresh(audience: StatusAudience) {
  revalidatePath(LISTS[audience].path);
  // The register reads the list on the server, so it must re-render too.
  revalidatePath('/attendance');
}

async function create(audience: StatusAudience, input: unknown): Promise<ActionResult<{ id: string }>> {
  const list = LISTS[audience];
  const parsed = list.schema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    const session = await requirePage(list.page, 'edit');
    const taken = await clash(audience, values);
    if (taken) return fail(taken);

    const supabase = await createClient();
    const { data, error } = await supabase
      .from(list.table)
      .insert({
        school_id: session.schoolId,
        name: values.name,
        code: values.code,
        counts_as: values.counts_as,
        attendance_value: valueOf(values),
        description: values.description,
      })
      .select('id')
      .single();
    if (error || !data) return failed(error, { action: `create:${list.table}` });

    await recordAudit({
      action: 'create',
      entityType: list.entity,
      entityId: data.id,
      entityLabel: values.name,
      summary: `${audience === 'student' ? 'Student' : 'Staff'} attendance status added — ${values.name} (${values.code}), counts as ${COUNTS_AS_LABEL[values.counts_as]}${valueOf(values) > 0 ? ` at ${valueLabel(valueOf(values))}` : ''}`,
    });

    refresh(audience);
    return ok({ id: data.id });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: `create:${list.table}` });
  }
}

async function update(audience: StatusAudience, input: unknown): Promise<ActionResult<null>> {
  const list = LISTS[audience];
  const parsed = list.schema.extend(statusTypeIdSchema.shape).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const values = parsed.data;

  try {
    await requirePage(list.page, 'edit');
    const taken = await clash(audience, values, values.id);
    if (taken) return fail(taken);

    const supabase = await createClient();
    // `counts_as` and the value are sent every time and refused by the
    // database only when one actually changes on a status the register has
    // already used (0627, 0630).
    const { error } = await supabase
      .from(list.table)
      .update({
        name: values.name,
        code: values.code,
        counts_as: values.counts_as,
        attendance_value: valueOf(values),
        description: values.description,
      })
      .eq('id', values.id);
    if (error) return failed(error, { action: `update:${list.table}` });

    await recordAudit({
      action: 'update',
      entityType: list.entity,
      entityId: values.id,
      entityLabel: values.name,
      summary: `Attendance status updated — ${values.name} (${values.code})`,
    });

    refresh(audience);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: `update:${list.table}` });
  }
}

async function setActive(
  audience: StatusAudience,
  input: unknown,
  active: boolean,
): Promise<ActionResult<null>> {
  const list = LISTS[audience];
  const parsed = statusTypeIdSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage(list.page, 'edit');
    const supabase = await createClient();

    if (active) {
      // Restoring is refused when a live status has since taken the name or
      // code — said here in words rather than as the index's refusal.
      const { data: row } = await supabase
        .from(list.table)
        .select('name, code')
        .eq('id', parsed.data.id)
        .maybeSingle();
      if (!row) return fail('That status no longer exists.');
      const taken = await clash(audience, row, parsed.data.id);
      if (taken) return fail(`${taken} Rename one of them first.`);
    }

    const { error } = await supabase
      .from(list.table)
      .update({ is_active: active })
      .eq('id', parsed.data.id);
    if (error) return failed(error, { action: `${active ? 'restore' : 'archive'}:${list.table}` });

    await recordAudit({
      action: 'update',
      entityType: list.entity,
      entityId: parsed.data.id,
      summary: active ? 'Attendance status restored' : 'Attendance status archived',
    });

    refresh(audience);
    return ok(null);
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: `${active ? 'restore' : 'archive'}:${list.table}` });
  }
}

/* -------------------------------------------------------------------------- */
/* The exported actions — one set per list                                     */
/* -------------------------------------------------------------------------- */

export async function createStudentStatusType(input: unknown) {
  return create('student', input);
}
export async function updateStudentStatusType(input: unknown) {
  return update('student', input);
}
export async function archiveStudentStatusType(input: unknown) {
  return setActive('student', input, false);
}
export async function restoreStudentStatusType(input: unknown) {
  return setActive('student', input, true);
}

export async function createStaffStatusType(input: unknown) {
  return create('staff', input);
}
export async function updateStaffStatusType(input: unknown) {
  return update('staff', input);
}
export async function archiveStaffStatusType(input: unknown) {
  return setActive('staff', input, false);
}
export async function restoreStaffStatusType(input: unknown) {
  return setActive('staff', input, true);
}
