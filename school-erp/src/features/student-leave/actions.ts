'use server';

import { revalidatePath } from 'next/cache';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage, requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import {
  applyStudentLeaveSchema,
  calcLeaveDays,
  decideStudentLeaveSchema,
} from '@/features/student-leave/schema';
import type { StudentLeaveType } from '@/types/database';

/**
 * The family's two read-only views of a request. Neither can open one — that is
 * the parent portal's form, which revalidates its own path — but both have to
 * show a decision the moment it is made.
 */
const PORTAL_PATHS = ['/my/leave', '/parent/leave'];
const ADMIN_PATHS = ['/students/leave', '/students/leave/approvals'];

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Resolve the class teacher, work out the day count, insert.
 *
 * Resolves the class teacher through `class_teacher_for_student` (0095/0096)
 * rather than reading `sections` directly — a parent/student login holds no
 * page grant on `sections`, so a direct read comes back empty every time and
 * every portal submission would fail with "no class teacher assigned" even
 * when one is set.
 */
async function insertStudentLeaveRequest(
  supabase: SupabaseClient,
  schoolId: string,
  studentId: string,
  values: { leave_type: StudentLeaveType; start_date: string; end_date: string; reason?: string | null },
): Promise<ActionResult<{ id: string }>> {
  const { data: teacher } = await supabase
    .rpc('class_teacher_for_student', { p_student_id: studentId })
    .maybeSingle();
  const classTeacherId = teacher?.id ?? null;

  if (!classTeacherId) {
    return fail('This section has no class teacher assigned yet. Set one under Settings → Classes & Sections first.');
  }

  const days = calcLeaveDays(values.start_date, values.end_date);
  if (days > 365) return fail('That range is longer than a year — check the dates.');

  const { data, error } = await supabase
    .from('student_leave_requests')
    .insert({
      school_id: schoolId,
      student_id: studentId,
      class_teacher_id: classTeacherId,
      leave_type: values.leave_type,
      start_date: values.start_date,
      end_date: values.end_date,
      days,
      reason: values.reason || null,
    })
    .select('id')
    .single();

  if (error) return failed(error, { action: 'insertStudentLeaveRequest' });
  return ok({ id: data.id });
}

/**
 * The office logging a request on a student's behalf — from the Leave tab on
 * the student record, gated by the `students` edit grant rather than a
 * portal session (there is no login for a phoned-in absence to belong to).
 * Same insert, same starting status, same approval queue as the parent
 * portal's form: only who may open the request differs.
 */
export async function applyForStudentLeaveByStaff(
  studentId: string,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = applyStudentLeaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data: student } = await supabase
      .from('students')
      .select('id')
      .eq('id', studentId)
      .maybeSingle();
    if (!student) return fail('That student record no longer exists.');

    const result = await insertStudentLeaveRequest(
      supabase,
      session.schoolId,
      student.id,
      parsed.data,
    );

    if (result.ok) {
      revalidatePath(`/students/${studentId}`);
      for (const path of [...ADMIN_PATHS, ...PORTAL_PATHS]) revalidatePath(path);
    }
    return result;
  } catch (error) {
    return failed(error, { action: 'applyForStudentLeaveByStaff' });
  }
}

/**
 * Approve or refuse, called from the (dashboard) side by a class teacher or
 * HR. Runs through `decide_student_leave` (0093) rather than a plain table
 * update — approval also has to write the attendance register, which needs a
 * grant the deciding class teacher may not personally hold. See the migration
 * for why that write is privileged rather than client-side.
 */
export async function decideStudentLeaveRequest(input: unknown): Promise<ActionResult<null>> {
  const parsed = decideStudentLeaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    /*
     * No page key — `decide_student_leave` is the authorisation.
     *
     * It compares `class_teacher_id` against `iam.current_staff_id()` and
     * otherwise demands `student_leave:edit`/`approve`, raising "Only the class
     * teacher, or HR, can decide this request". Asking for the page key here as
     * well shut out every class teacher the template gives no grant to — and
     * because `requirePage` REDIRECTS, the refusal arrived as a `NEXT_REDIRECT`
     * that the catch below reported as "Something went wrong".
     */
    await requireTenant();
    const supabase = await createClient();

    const { error } = await supabase.rpc('decide_student_leave', {
      p_id: parsed.data.id,
      p_decision: parsed.data.decision,
      p_note: parsed.data.note || null,
    });

    if (error) return failed(error, { action: 'decideStudentLeaveRequest' });

    /**
     * The decision is the whole point of the request, so the family hears it.
     *
     * Read back rather than taken from the input: the RPC decides, and the
     * dates it approved are the ones on the row — a request edited between the
     * screen loading and the button being pressed would otherwise announce
     * dates nobody agreed to.
     */
    const { data: request } = await supabase
      .from('student_leave_requests')
      .select('id, student_id, start_date, end_date, students(first_name, last_name)')
      .eq('id', parsed.data.id)
      .maybeSingle();

    if (request?.student_id) {
      const child = request.students as unknown as
        | { first_name: string; last_name: string | null }
        | null;

      notifyAlert(
        parsed.data.decision === 'approved'
          ? 'student.leave_approved'
          : 'student.leave_rejected',
        {
          studentIds: [request.student_id],
          entity: { type: 'student_leave_requests', id: request.id },
          link: '/students/leave',
          vars: {
            student_name: child
              ? [child.first_name, child.last_name].filter(Boolean).join(' ')
              : '',
            from_date: request.start_date,
            to_date: request.end_date,
          },
        },
      );
    }

    for (const path of [...ADMIN_PATHS, ...PORTAL_PATHS]) revalidatePath(path);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'decideStudentLeaveRequest' });
  }
}
