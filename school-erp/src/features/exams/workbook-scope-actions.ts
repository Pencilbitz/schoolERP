'use server';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { listBoardSubjects } from '@/features/exams/marks-entry';
import type { WorkbookScope } from '@/features/exams/workbook-scope-schema';
import { createClient } from '@/lib/supabase/server';

/**
 * The subjects and sections one assessment has for one class.
 *
 * A read, gated on `exams` view — the same grant that lets somebody see the
 * mark-entry board at all. Nothing here writes, and the workbook endpoints do
 * their own checking: the route handler authorises every step and refuses
 * `commit` on a closed year, and `guard_exam_activity_marks_locked` (0105)
 * refuses a draft or a published assessment at the database.
 *
 * `academic_session_id` is read off the exam rather than taken from the
 * caller: it decides which allocations count, and a client that could name it
 * could ask for one year's subjects under another year's assessment.
 */
export async function loadWorkbookScope(input: {
  examId: string;
  classId: string;
}): Promise<ActionResult<WorkbookScope>> {
  try {
    await requirePage('exams');

    const supabase = await createClient();
    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, status, academic_session_id')
      .eq('id', input.examId)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');

    const { options, sections } = await listBoardSubjects({
      examId: exam.id,
      classId: input.classId,
      academicSessionId: exam.academic_session_id,
    });

    return ok<WorkbookScope>({
      examId: exam.id,
      examName: exam.name,
      status: exam.status,
      options,
      sections,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadWorkbookScope' });
  }
}
