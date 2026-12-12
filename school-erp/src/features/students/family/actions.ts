'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';

import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import type { FamilyKind } from '@/features/family/types';

/**
 * Answering the student family board.
 *
 * The admission twin of this file (`features/admission/family/actions`) does
 * the same three things against the admission tables, and the one rule they
 * share is stated in both: the server decides what a match WAS, by re-reading
 * the matcher's own tables, and never from what the browser says it was. A
 * browser that can post `matched_on` is a browser that can claim a shared
 * mobile for a match made on a surname, and the stored reason is exactly what a
 * later dispute turns on.
 */

const candidateKey = z
  .string()
  .regex(
    /^(sibling|staff_child):[0-9a-f-]{36}:[0-9a-f-]{36}$/i,
    'That row could not be identified.',
  );

const decisionSchema = z.object({
  keys: z
    .array(candidateKey)
    .min(1, 'Select at least one match.')
    .max(500, 'Answer fewer than 500 matches at a time.'),
  decision: z.enum(['confirmed', 'rejected']),
});

const undoSchema = z.object({
  keys: z.array(candidateKey).min(1, 'Select at least one match.').max(500),
});

const STUDENT_PATHS = ['/students/family', '/students', '/dashboard'];

function refresh() {
  for (const path of STUDENT_PATHS) revalidatePath(path);
}

function parseKey(key: string) {
  const [kind, studentId, targetId] = key.split(':');
  return { kind: kind as FamilyKind, studentId, targetId };
}

/* -------------------------------------------------------------------------- */

/**
 * Record a person's answer about one or many of a student's matches.
 *
 * Confirming a sibling does more than store the answer: the trigger in 0260
 * writes the `student_siblings` row, so the child's own record shows the
 * brother or sister immediately, and 0068 mirrors it onto the sibling's record
 * too. Rejecting removes it again — a student record that keeps showing a
 * sibling the office has just denied is worse than one that never claimed it.
 */
export async function decideStudentFamily(
  input: unknown,
): Promise<ActionResult<{ affected: number; missing: number }>> {
  const parsed = decisionSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('students', 'edit');
    const supabase = await createClient();

    const keys = parsed.data.keys.map(parseKey);
    const studentIds = [...new Set(keys.map((key) => key.studentId))];

    // Re-read through RLS. A student the caller cannot see is not in this
    // result, so their matches are neither answered nor described.
    const { data: visible } = await supabase
      .from('students')
      .select('id')
      .in('id', studentIds);

    const allowed = new Set((visible ?? []).map((row) => row.id));
    const siblingKeys = keys.filter((key) => key.kind === 'sibling' && allowed.has(key.studentId));
    const staffKeys = keys.filter((key) => key.kind === 'staff_child' && allowed.has(key.studentId));

    const [{ data: siblingMatches }, { data: staffMatches }] = await Promise.all([
      siblingKeys.length
        ? supabase
            .from('student_sibling_matches')
            .select('student_id, sibling_id, matched_on')
            .in('student_id', [...new Set(siblingKeys.map((key) => key.studentId))])
        : Promise.resolve({ data: [] as never[] }),
      staffKeys.length
        ? supabase
            .from('student_staff_parents')
            .select('student_id, staff_id, matched_on, relation')
            .in('student_id', [...new Set(staffKeys.map((key) => key.studentId))])
        : Promise.resolve({ data: [] as never[] }),
    ]);

    const siblingReason = new Map(
      (siblingMatches ?? []).map((row) => [`${row.student_id}:${row.sibling_id}`, row]),
    );
    const staffReason = new Map(
      (staffMatches ?? []).map((row) => [`${row.student_id}:${row.staff_id}`, row]),
    );

    const stamp = new Date().toISOString();

    const rows = [
      ...siblingKeys.map((key) => ({
        school_id: session.schoolId,
        student_id: key.studentId,
        kind: 'sibling' as const,
        sibling_id: key.targetId,
        staff_id: null,
        relation: null,
        decision: parsed.data.decision,
        matched_on: siblingReason.get(`${key.studentId}:${key.targetId}`)?.matched_on ?? null,
        note: null,
        decided_by: session.userId,
        decided_at: stamp,
      })),
      ...staffKeys.map((key) => {
        const reason = staffReason.get(`${key.studentId}:${key.targetId}`);
        return {
          school_id: session.schoolId,
          student_id: key.studentId,
          kind: 'staff_child' as const,
          sibling_id: null,
          staff_id: key.targetId,
          relation: reason?.relation ?? null,
          decision: parsed.data.decision,
          matched_on: reason?.matched_on ?? null,
          note: null,
          decided_by: session.userId,
          decided_at: stamp,
        };
      }),
    ];

    if (rows.length === 0) return fail('None of those students is in this school.');

    // `target_id` is the generated column that makes this constraint nameable —
    // see 0260, and 0259 for what two partial indexes did instead.
    const { error } = await supabase
      .from('student_family_links')
      .upsert(rows, { onConflict: 'student_id,kind,target_id' });

    if (error) return failed(error, { action: 'decideStudentFamily' });

    refresh();
    return ok({ affected: rows.length, missing: keys.length - rows.length });
  } catch (error) {
    return failed(error, { action: 'decideStudentFamily' });
  }
}

/**
 * Take an answer back, returning the pair to the queue.
 *
 * The trigger removes the `student_siblings` row with it, which is the point:
 * "I confirmed the wrong brother" has to undo the fact as well as the answer.
 */
export async function clearStudentFamilyDecisions(
  input: unknown,
): Promise<ActionResult<{ affected: number }>> {
  const parsed = undoSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const keys = parsed.data.keys.map(parseKey);
    let affected = 0;

    for (const kind of ['sibling', 'staff_child'] as const) {
      const forKind = keys.filter((key) => key.kind === kind);
      if (!forKind.length) continue;

      const column = kind === 'sibling' ? 'sibling_id' : 'staff_id';
      const { data, error } = await supabase
        .from('student_family_links')
        .delete()
        .eq('kind', kind)
        .in('student_id', [...new Set(forKind.map((key) => key.studentId))])
        .in(column, [...new Set(forKind.map((key) => key.targetId))])
        .select('id');

      if (error) return failed(error, { action: 'clearStudentFamilyDecisions' });
      affected += data?.length ?? 0;
    }

    refresh();
    return ok({ affected });
  } catch (error) {
    return failed(error, { action: 'clearStudentFamilyDecisions' });
  }
}

/**
 * Look for families across the whole roll.
 *
 * There is no trigger on `students` and deliberately so — 0260's header
 * explains why a bulk upload must not pay for a scan of the roll per row. This
 * is therefore not a refresh but the only way the student matches are ever
 * computed at all, which is why the button says "Check every record" rather
 * than "Check again".
 */
export async function recheckStudentFamily(
  kind: FamilyKind | 'both',
): Promise<ActionResult<{ found: number }>> {
  const parsed = z.enum(['sibling', 'staff_child', 'both']).safeParse(kind);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('recheck_school_student_family', {
      p_kind: parsed.data,
    });
    if (error) return failed(error, { action: 'recheckStudentFamily' });

    refresh();
    return ok({ found: (data as number | null) ?? 0 });
  } catch (error) {
    return failed(error, { action: 'recheckStudentFamily' });
  }
}

/**
 * Look again for one child's family.
 *
 * Both kinds at once: somebody who has opened one student's record wants the
 * whole answer, and the cost of the second scan against one row is nothing.
 */
export async function recheckOneStudentFamily(
  studentId: string,
): Promise<ActionResult<{ found: number }>> {
  const parsed = z.uuid().safeParse(studentId);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('students', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('recheck_student_family', {
      p_student_id: parsed.data,
    });
    if (error) return failed(error, { action: 'recheckOneStudentFamily' });

    revalidatePath(`/students/${parsed.data}`);
    refresh();
    return ok({ found: (data as number | null) ?? 0 });
  } catch (error) {
    return failed(error, { action: 'recheckOneStudentFamily' });
  }
}
