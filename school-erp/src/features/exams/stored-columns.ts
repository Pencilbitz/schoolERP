import type { StoredColumn } from '@/features/exams/exam-structure-editor';
import type { ExamEntryMode } from '@/features/exams/masters-schema';

/**
 * The activity rows of one subject, read back as the tree they are.
 *
 * ── Why both loaders call this instead of mapping the rows ────────────────
 * `exam_activities` is one flat table with a `parent_id` (0194) — Theory, and
 * under it Paper 1 and Paper 2 — and both screens that load a stored assessment
 * used to hand the whole flat list over as though every row were a top-level
 * column. That cost two things at once:
 *
 *   · the school could not SEE a split it had made, because the components
 *     were listed beside their parent rather than under it, each showing the
 *     maximum the roll-up had derived; and
 *   · `saveExamStructure` deletes any stored activity the screen does not send
 *     back. Components were never sent back, so pressing Save on a subject
 *     somebody had split elsewhere deleted the split — silently when nothing
 *     was marked, and as a refusal about a table when something was.
 *
 * One reader, so the two screens cannot disagree about what a subject is.
 */

export interface ActivityRow {
  id: string;
  subject_map_id: string;
  parent_id: string | null;
  name: string;
  serial_no: number;
  max_marks: number;
  min_pass_marks: number | null;
  converts_to: number | null;
  entry_mode: string | null;
  grade_scale_id: string | null;
  calc_included: boolean;
}

/** The columns `select` needs for this to work. Named so it cannot drift. */
export const ACTIVITY_COLUMNS =
  'id, subject_map_id, parent_id, name, serial_no, max_marks, min_pass_marks, converts_to, entry_mode, grade_scale_id, calc_included';

export function buildStoredColumns(
  rows: ActivityRow[],
  mapId: string,
  markCountOf: (activityId: string) => number,
): StoredColumn[] {
  const mine = rows.filter((row) => row.subject_map_id === mapId);

  const byParent = new Map<string | null, ActivityRow[]>();
  for (const row of mine) {
    const bucket = byParent.get(row.parent_id);
    if (bucket) bucket.push(row);
    else byParent.set(row.parent_id, [row]);
  }
  for (const bucket of byParent.values()) bucket.sort((a, b) => a.serial_no - b.serial_no);

  /*
   * `seen` is a cycle brake and nothing more. 0194's guard makes a cycle
   * impossible to write, but this runs on rows fetched from a database that
   * other things also write to, and an infinite recursion here is a hung
   * render with no error to read.
   */
  const seen = new Set<string>();

  const under = (parentId: string | null): StoredColumn[] =>
    (byParent.get(parentId) ?? [])
      .filter((row) => !seen.has(row.id))
      .map((row) => {
        seen.add(row.id);
        return {
          activityId: row.id,
          name: row.name,
          maxMarks: String(row.max_marks),
          minPassMarks: row.min_pass_marks === null ? '' : String(row.min_pass_marks),
          convertsTo: row.converts_to === null ? '' : String(row.converts_to),
          entryMode: (row.entry_mode ?? 'marks') as ExamEntryMode,
          gradeScaleId: row.grade_scale_id ?? '',
          calcIncluded: row.calc_included,
          markCount: markCountOf(row.id),
          children: under(row.id),
        };
      });

  /*
   * An orphan — a row whose parent belongs to another subject, or has gone —
   * is listed at the top rather than dropped. Dropping it would hand the save
   * a column list that does not mention it, and the save reads "not mentioned"
   * as "delete".
   */
  const top = under(null);
  const orphans = mine.filter((row) => !seen.has(row.id));
  for (const row of orphans) {
    seen.add(row.id);
    top.push({
      activityId: row.id,
      name: row.name,
      maxMarks: String(row.max_marks),
      minPassMarks: row.min_pass_marks === null ? '' : String(row.min_pass_marks),
      convertsTo: row.converts_to === null ? '' : String(row.converts_to),
      entryMode: (row.entry_mode ?? 'marks') as ExamEntryMode,
      gradeScaleId: row.grade_scale_id ?? '',
      calcIncluded: row.calc_included,
      markCount: markCountOf(row.id),
      children: under(row.id),
    });
  }

  return top;
}
