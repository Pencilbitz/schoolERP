import 'server-only';

import { createClient } from '@/lib/supabase/server';
import type {
  ParentFormAnswerRow,
  ParentFormQuestionRow,
  ParentFormRow,
} from '@/types/database';
import type { ZipEntry } from './files';
import type { ResponseRow } from './workbook';

/**
 * Everything the school's side of one form needs, in one read.
 *
 * Shared by the responses screen, the Excel route and the ZIP route on purpose.
 * The three used to be a natural place for the queries to drift — the screen
 * showing one set of children, the spreadsheet another — and the whole promise
 * of this feature is that the sheet and the folder of files describe the same
 * list.
 */

export interface FormBundle {
  form: ParentFormRow;
  questions: ParentFormQuestionRow[];
  rows: ResponseRow[];
}

export async function loadFormResponses(formId: string): Promise<FormBundle | null> {
  const supabase = await createClient();

  const { data: form } = await supabase
    .from('parent_forms')
    .select('*')
    .eq('id', formId)
    .maybeSingle();
  if (!form) return null;

  const [{ data: questions }, { data: recipients }, { data: responses }] = await Promise.all([
    supabase.from('parent_form_questions').select('*').eq('form_id', formId).order('position'),
    supabase
      .from('parent_form_recipients')
      .select('student_id, class_at_issue')
      .eq('form_id', formId),
    supabase
      .from('parent_form_responses')
      .select('id, student_id, status, submitted_at')
      .eq('form_id', formId),
  ]);

  const studentIds = (recipients ?? []).map((r) => r.student_id);

  /*
   * The names come from `students` in one go rather than through a join on
   * `parent_form_recipients`. PostgREST would happily embed them, but the
   * embed is refused for a caller whose grant on `students` differs from their
   * grant on `communication` — and the person exporting a form's replies is
   * very often exactly that person.
   */
  const { data: students } = studentIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, admission_no, class_name, section')
        .in('id', studentIds)
    : { data: [] as { id: string; first_name: string; last_name: string | null; admission_no: string | null; class_name: string | null; section: string | null }[] };

  const byStudent = new Map((students ?? []).map((s) => [s.id, s]));
  const responseByStudent = new Map((responses ?? []).map((r) => [r.student_id, r]));

  const responseIds = (responses ?? []).map((r) => r.id);
  const { data: answers } = responseIds.length
    ? await supabase.from('parent_form_answers').select('*').in('response_id', responseIds)
    : { data: [] as ParentFormAnswerRow[] };

  const answersByResponse = new Map<string, Map<string, ParentFormAnswerRow>>();
  for (const answer of (answers ?? []) as ParentFormAnswerRow[]) {
    let bucket = answersByResponse.get(answer.response_id);
    if (!bucket) {
      bucket = new Map();
      answersByResponse.set(answer.response_id, bucket);
    }
    bucket.set(answer.question_id, answer);
  }

  const rows: ResponseRow[] = (recipients ?? []).map((recipient) => {
    const student = byStudent.get(recipient.student_id);
    const response = responseByStudent.get(recipient.student_id);

    return {
      studentId: recipient.student_id,
      studentName: student
        ? [student.first_name, student.last_name].filter(Boolean).join(' ')
        : 'Unknown student',
      admissionNo: student?.admission_no ?? null,
      // The class AT ISSUE, falling back to today's only when the recipient row
      // predates the column or the child had no class recorded.
      className:
        recipient.class_at_issue ??
        (student
          ? [student.class_name, student.section].filter(Boolean).join('-') || null
          : null),
      status: response ? (response.status as 'submitted' | 'draft') : 'none',
      submittedAt: response?.submitted_at ?? null,
      answers: response ? (answersByResponse.get(response.id) ?? new Map()) : new Map(),
    };
  });

  // Replied first — the office reads this to chase, so the outstanding names
  // are the ones worth putting where the eye lands last and stays.
  rows.sort((a, b) => a.studentName.localeCompare(b.studentName));

  return {
    form: form as ParentFormRow,
    questions: (questions ?? []) as ParentFormQuestionRow[],
    rows,
  };
}

/** Every uploaded file on a form, ready for `zipFormUploads`. */
export function collectUploads(bundle: FormBundle): ZipEntry[] {
  const fileQuestions = bundle.questions.filter((q) => q.kind === 'file');
  if (fileQuestions.length === 0) return [];

  const entries: ZipEntry[] = [];
  for (const row of bundle.rows) {
    for (const question of fileQuestions) {
      const answer = row.answers.get(question.id);
      for (const upload of answer?.files ?? []) {
        entries.push({
          upload,
          owner: {
            studentName: row.studentName,
            admissionNo: row.admissionNo,
            className: row.className,
          },
          questionLabel: question.label,
        });
      }
    }
  }
  return entries;
}
