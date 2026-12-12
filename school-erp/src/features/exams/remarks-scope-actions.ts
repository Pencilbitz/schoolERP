'use server';

import { fail, failed, isRedirectError, ok, type ActionResult } from '@/lib/actions/result';
import { requirePage } from '@/lib/auth/session';
import { listBoardSubjects } from '@/features/exams/marks-entry';
import { loadRemarkVoices } from '@/features/exams/remarks-entry';
import type { RemarksScope } from '@/features/exams/remarks-scope-schema';
import { createClient } from '@/lib/supabase/server';

/**
 * The voices, subjects and sections one assessment has for one class.
 *
 * The remarks twin of `loadWorkbookScope`, and for the same reason: the upload
 * page asks for its own roll rather than inheriting whatever the board happens
 * to be showing. Voices come from `loadRemarkVoices`, which answers with only
 * what THIS assessment asks for — the database refuses a remark written
 * against a voice the exam did not name, so offering all of them would be
 * offering a refusal.
 */
export async function loadRemarksScope(input: {
  examId: string;
  classId: string;
}): Promise<ActionResult<RemarksScope>> {
  try {
    await requirePage('exams');

    const supabase = await createClient();
    const { data: exam } = await supabase
      .from('exams')
      .select('id, name, status, academic_session_id, remark_types')
      .eq('id', input.examId)
      .maybeSingle();

    if (!exam) return fail('That assessment no longer exists.');

    const [voices, board] = await Promise.all([
      loadRemarkVoices(exam.remark_types),
      listBoardSubjects({
        examId: exam.id,
        classId: input.classId,
        academicSessionId: exam.academic_session_id,
      }),
    ]);

    return ok<RemarksScope>({
      examId: exam.id,
      examName: exam.name,
      status: exam.status,
      /* Only the ones a spreadsheet can hold. A picture voice has its own door
         on the board; a column in a workbook for it could hold a URL and
         nothing else. */
      voices: voices
        .filter((voice) => !voice.isImage)
        .map((voice) => ({ key: voice.key, label: voice.label })),
      /* Named rather than dropped — the page tells the reader where a picture
         voice is filled in, which is the board, not a spreadsheet. */
      imageVoices: voices
        .filter((voice) => voice.isImage)
        .map((voice) => ({ key: voice.key, label: voice.label })),
      /* For the subject-teacher voice, which writes about one subject. */
      subjects: board.options
        .filter((option) => option.kind === 'mapped')
        .map((option) => ({
          id: option.value.replace(/^map:/, ''),
          label: option.subjectName,
        })),
      sections: board.sections,
    });
  } catch (error) {
    if (isRedirectError(error)) throw error;
    return failed(error, { action: 'loadRemarksScope' });
  }
}
