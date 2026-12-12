/**
 * The vocabulary the attendance bulk upload speaks on both sides of the wire.
 *
 * Kept free of `server-only` and of any import that drags ExcelJS or Supabase
 * behind it: the screen that shows the verdict is a client component and it
 * needs these shapes. `bulk-upload.ts` produces them; the browser only reads.
 *
 * The same split, and for the same reason, as `features/bulk-upload/types.ts`.
 */

/**
 * The letters a cell may carry — the register's own codes, not new ones.
 *
 * A school reading the printed monthly register sees P, A, L, V and H in the
 * grid, and the file it fills in has to use the letters it already knows. See
 * `MARK_LABEL` in `register-data.ts`, which this deliberately mirrors: two
 * spellings of the same alphabet would be a bug waiting for the first month
 * somebody uploads.
 */
export const MARK_CODES = ['P', 'A', 'L', 'V', 'H'] as const;

export type MarkLetter = (typeof MARK_CODES)[number];

export const MARK_MEANING: Record<MarkLetter, string> = {
  P: 'Present',
  A: 'Absent',
  L: 'Late',
  V: 'Leave',
  H: 'Holiday',
};

/**
 * How many rows one upload may carry.
 *
 * A month of one class is thirty or forty rows; a whole school's roll in one
 * file is a couple of thousand. Past that the file is almost always a mistake —
 * a whole year pasted into one sheet — and the honest answer is to say so
 * rather than to spend a minute writing the first half of it.
 */
export const MAX_UPLOAD_ROWS = 2000;

/** Rows listed in the verdict. Beyond this the screen counts rather than lists. */
export const MAX_REPORTED_ROWS = 200;

/**
 * `error` stops the cell being written; `warning` is written and mentioned.
 *
 * The distinction earns its keep on one rule in particular — a mark dated
 * before the child was admitted. It is real data about a real day, it is very
 * often the school's own correction to a mis-typed admission date, and refusing
 * it outright would mean the file cannot be uploaded at all. So it is skipped,
 * counted, and named.
 */
export type CellSeverity = 'error' | 'warning';

export interface CellIssue {
  /** The date column this is about, or null when it is the row itself. */
  date: string | null;
  severity: CellSeverity;
  message: string;
}

export interface UploadRowReport {
  /** The row number Excel shows, so a message can name it. */
  row: number;
  admissionNo: string;
  /** The child the number found, or null when it found nobody. */
  student: string | null;
  className: string | null;
  /** Marks this row will actually save. */
  writes: number;
  issues: CellIssue[];
}

export interface UploadAnalysis {
  /** The month the date columns fall in — `2026-08`. */
  month: string;
  monthLabel: string;
  from: string;
  to: string;
  /** The date columns the file actually carried, in order. */
  dates: string[];
  /** Data rows read. */
  rows: number;
  /** Rows that found a child. */
  students: number;
  /** Marks that would be saved. */
  writes: number;
  errors: number;
  warnings: number;
  /** Headers that matched neither the admission number nor a date. */
  ignored: string[];
  /** Rows with something to say, capped at `MAX_REPORTED_ROWS`. */
  reports: UploadRowReport[];
  /** Reports the cap left out. */
  more: number;
  /** Set when the file cannot be used at all. */
  fatal?: string;
}

export interface UploadCommitSummary {
  /** Marks written. */
  saved: number;
  /** Children they belong to. */
  students: number;
  /** Distinct dates touched. */
  days: number;
  /** Cells that were refused, and why they were is in the analysis. */
  skipped: number;
}
