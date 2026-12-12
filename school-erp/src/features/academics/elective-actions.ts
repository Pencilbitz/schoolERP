'use server';

import { revalidatePath } from 'next/cache';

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
import { setElectiveRollSchema } from '@/features/academics/elective-schema';

/**
 * Who takes an optional subject.
 *
 * ── Why the whole class is posted at once ─────────────────────────────────
 * The act a school performs is "these twelve take Sanskrit", not twelve
 * separate acts. Posting the set means the screen and the database agree after
 * one save, and a child unticked in the same breath as another is ticked cannot
 * be half-applied.
 *
 * ── Why unticking ENDS rather than deletes ────────────────────────────────
 * A child who took Sanskrit until December took it, and their marks for that
 * term are real. Deleting the enrolment would leave those marks belonging to
 * nobody — and would make "was this child taking Sanskrit in September" a
 * question with no answer, which is the one a report card query asks.
 */
export async function setElectiveRoll(
  input: unknown,
): Promise<ActionResult<{ added: number; ended: number }>> {
  try {
    const session = await requirePage('subjects', 'edit');
    const parsed = setElectiveRollSchema.safeParse(input);
    if (!parsed.success) return invalid(parsed.error);

    const supabase = await createClient();

    const { data: allocation } = await supabase
      .from('class_subjects')
      .select('id, class_id, is_elective')
      .eq('id', parsed.data.class_subject_id)
      .maybeSingle();

    if (!allocation) return fail('That subject is no longer allocated to this class.');
    if (!allocation.is_elective) {
      // Enrolling children in a subject the whole class takes would create rows
      // that mean nothing and would go stale on the next transfer.
      return fail('This subject is not optional — every child in the class takes it.');
    }

    const { data: current } = await supabase
      .from('student_subjects')
      .select('id, student_id')
      .eq('class_subject_id', parsed.data.class_subject_id)
      .is('ends_on', null);

    const enrolled = new Map((current ?? []).map((row) => [row.student_id, row.id]));
    const wanted = new Set(parsed.data.student_ids);

    const toAdd = [...wanted].filter((id) => !enrolled.has(id));
    const toEnd = (current ?? []).filter((row) => !wanted.has(row.student_id));

    if (toAdd.length > 0) {
      const { error } = await supabase.from('student_subjects').insert(
        toAdd.map((studentId) => ({
          school_id: session.schoolId,
          student_id: studentId,
          class_subject_id: parsed.data.class_subject_id,
          created_by: session.userId,
        })),
      );
      if (error) return failed(error, { action: 'toEnd' });
    }

    if (toEnd.length > 0) {
      const { error } = await supabase
        .from('student_subjects')
        .update({ ends_on: new Date().toISOString().slice(0, 10) })
        .in('id', toEnd.map((row) => row.id));
      if (error) return failed(error, { action: 'toEnd' });
    }

    /* The roll lives on the Subjects screen's Electives tab since the three
       subject routes merged; `/settings/electives` is a redirect onto it. */
    revalidatePath('/settings/subjects');
    return ok({ added: toAdd.length, ended: toEnd.length });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'toEnd' });
  }
}
