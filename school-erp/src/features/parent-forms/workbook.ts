import 'server-only';

import { buildReportWorkbook, type WorkbookColumn, type WorkbookRow } from '@/lib/report-workbook';
import type {
  ParentFormAnswerRow,
  ParentFormQuestionRow,
  ParentFormRow,
} from '@/types/database';
import { buildDownloadName, type FileOwner } from './naming';
import { answerFromRow, isAnswerable } from './schema';

/**
 * The responses, as the spreadsheet the office actually wanted.
 *
 * ── The shape ──────────────────────────────────────────────────────────────
 * One row per CHILD, one column per question — not the tall three-column dump
 * (`student, question, answer`) that falls out of the tables most naturally. A
 * school reads this to answer "who said yes" and "who hasn't replied", and both
 * of those are a filter on a wide sheet and a pivot table on a tall one.
 *
 * ── Why the non-responders are in it ───────────────────────────────────────
 * Exporting only the answers produces a file that cannot be used for the one
 * job it is downloaded for: chasing the families who have not replied. Every
 * child the form was ISSUED to gets a row, and the `Status` column says which
 * is which.
 *
 * ── Why the file column holds names and not links ──────────────────────────
 * A signed URL dies in minutes and a spreadsheet lives for months, so a link
 * column would be dead by the time anybody opened it. What goes in instead is
 * the name the file carries INSIDE THE ZIP — so a clerk with the sheet on one
 * screen and the unzipped folder on the other can match them by eye, which is
 * the actual workflow. See `files.ts`.
 */

export interface ResponseRow {
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  /** The class as issued, not as it is today. */
  className: string | null;
  status: 'submitted' | 'draft' | 'none';
  submittedAt: string | null;
  answers: Map<string, ParentFormAnswerRow>;
}

const STATUS_LABEL: Record<ResponseRow['status'], string> = {
  submitted: 'Replied',
  // A half-filled form on somebody's phone. The school has been told nothing,
  // so it is reported apart from both "replied" and "nothing at all".
  draft: 'Started, not sent',
  none: 'No reply',
};

/** The column key for a question. Prefixed so it cannot collide with `student`. */
function columnKey(questionId: string): string {
  return `q_${questionId}`;
}

/**
 * One question's answer, flattened to a single cell.
 *
 * Typed where the type survives the trip — a number stays a number so the
 * column sums, a date stays a date so it sorts. `report-workbook.ts` writes the
 * real cell type from the `format` declared alongside.
 *
 * ── Why the columns are not read directly ──────────────────────────────────
 * This used to read `answer.answer_number`, `answer.answer_date` and
 * `answer.answer_options` straight off the row, which is the write contract
 * exactly — and so every answer the phone app had filed (it put all eleven
 * kinds into `answer_text` and named no other column) exported as an empty
 * cell. A school chasing a trip consent got a sheet whose Status column said
 * "Replied" and whose date and head-count columns were blank. `answerFromRow`
 * holds the contract and the repair for rows written against it; see its header
 * in `schema.ts`. An unparseable figure survives as text, because
 * `report-workbook`'s own numeric cell keeps what it cannot convert.
 */
function cellFor(
  question: ParentFormQuestionRow,
  answer: ParentFormAnswerRow | undefined,
  owner: FileOwner,
  fileCountsByOwner: Map<string, number>,
): string | number | null {
  if (!answer) return null;

  const value = answerFromRow(question, answer);

  switch (question.kind) {
    case 'number':
    case 'rating':
      return value.number ?? value.text ?? null;
    case 'date':
      return value.date ?? value.text ?? null;
    case 'multi_choice': {
      // Semicolons, not commas: a choice may itself contain a comma, and a CSV
      // round-trip through this column would then split one answer into two.
      const options = value.options ?? [];
      return options.length > 0 ? options.join('; ') : null;
    }
    case 'file': {
      const files = answer.files ?? [];
      if (files.length === 0) return null;
      const key = `${owner.admissionNo ?? ''}|${owner.studentName}`;
      const disambiguate = (fileCountsByOwner.get(key) ?? 0) > 1;
      return files
        .map((file, i) =>
          buildDownloadName({
            owner,
            questionLabel: question.label,
            originalName: file.name,
            index: i + 1,
            disambiguate,
          }),
        )
        .join('; ');
    }
    default:
      return value.text ?? null;
  }
}

export interface FormWorkbookInput {
  schoolName: string;
  form: ParentFormRow;
  questions: ParentFormQuestionRow[];
  rows: ResponseRow[];
}

export async function buildParentFormWorkbook(input: FormWorkbookInput): Promise<Buffer> {
  const { schoolName, form, rows } = input;
  const questions = input.questions.filter((q) => isAnswerable(q.kind));

  /*
   * How many files each child sent, across the whole form.
   *
   * Counted here rather than per question because the disambiguation rule in
   * `buildDownloadName` is about the child's whole set — and this sheet must
   * predict exactly the names the ZIP will produce, or the two do not match and
   * the column is worse than useless.
   */
  const fileCountsByOwner = new Map<string, number>();
  for (const row of rows) {
    const key = `${row.admissionNo ?? ''}|${row.studentName}`;
    let count = fileCountsByOwner.get(key) ?? 0;
    for (const question of questions) {
      if (question.kind !== 'file') continue;
      count += (row.answers.get(question.id)?.files ?? []).length;
    }
    fileCountsByOwner.set(key, count);
  }

  const columns: WorkbookColumn[] = [
    { key: 'student', label: 'Student', format: 'text' },
    { key: 'admission_no', label: 'Admission No', format: 'text' },
    { key: 'class', label: 'Class', format: 'text' },
    { key: 'status', label: 'Status', format: 'text' },
    { key: 'submitted_at', label: 'Replied on', format: 'date' },
    ...questions.map<WorkbookColumn>((q) => ({
      key: columnKey(q.id),
      label: q.label,
      format: q.kind === 'number' || q.kind === 'rating' ? 'number' : q.kind === 'date' ? 'date' : 'text',
    })),
  ];

  const body: WorkbookRow[] = rows.map((row) => {
    const owner: FileOwner = {
      studentName: row.studentName,
      admissionNo: row.admissionNo,
      className: row.className,
    };

    const cells: WorkbookRow = {
      student: row.studentName,
      admission_no: row.admissionNo,
      class: row.className,
      status: STATUS_LABEL[row.status],
      submitted_at: row.submittedAt,
    };

    for (const question of questions) {
      cells[columnKey(question.id)] = cellFor(
        question,
        row.answers.get(question.id),
        owner,
        fileCountsByOwner,
      );
    }
    return cells;
  });

  const replied = rows.filter((r) => r.status === 'submitted').length;

  return buildReportWorkbook({
    schoolName,
    title: form.title,
    subtitle: `${replied} of ${rows.length} replied`,
    columns,
    rows: body,
    caveats: [
      'One row per child the form was issued to. "No reply" rows are included so the list can be used for follow-up.',
      '"Started, not sent" means a parent has a half-filled form open — the school has not been told anything yet.',
      'Class is the class the child was in when the form was issued, not necessarily today.',
      'File columns show the name each upload carries inside the bulk download ZIP, so the two can be matched by eye.',
    ],
  });
}
