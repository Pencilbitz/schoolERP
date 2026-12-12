import type { BoardOption, BoardSection } from '@/features/exams/marks-entry';
import type { ExamStatus } from '@/types/database';

/**
 * What the bulk-upload dialog needs once it is asked to pick its own roll.
 *
 * ── Why the dialog resolves this and not the page ─────────────────────────
 * The workbook used to be built from whatever `/exams/marks` happened to have
 * on screen: you set the page up — class, section, assessment, subjects — and
 * only then was there anything to download. So the one person who most wants a
 * spreadsheet, the clerk with a pile of eleven classes, had to drive the board
 * eleven times to get eleven workbooks.
 *
 * The dialog asks the four questions itself now, and this is the answer to the
 * last two. `status` comes with them because the IMPORT step is held by the
 * assessment's stage, and the assessment can be changed inside the dialog —
 * so the hold has to follow the one that is chosen there, not the one the page
 * behind it is showing.
 */
export interface WorkbookScope {
  examId: string;
  examName: string;
  status: ExamStatus;
  /** Every subject this assessment can be keyed against for the class. */
  options: BoardOption[];
  sections: BoardSection[];
}
