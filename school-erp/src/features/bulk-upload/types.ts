/**
 * The vocabulary the bulk-upload screens and the workbook code both speak.
 *
 * Kept free of `server-only` and of any import that drags ExcelJS or Supabase
 * behind it, because the field picker and the result panel are client
 * components and they need these shapes. The server-side catalogue in
 * `catalog.ts` produces them; the browser only ever reads them.
 */

/**
 * What a row of the file is.
 *
 * `student` and `staff` are people, and their columns are read off the form a
 * school configures. `health` and `immunization` are events attached to a
 * student — a checkup on a date, a shot on a date — so one row identifies a
 * child AND an occasion, and their columns are fixed rather than configured.
 * See `health-catalog.ts` for why that difference is real and not an omission.
 */
export type BulkForm = 'student' | 'staff' | 'health' | 'immunization';

/**
 * `add` creates records, `update` edits records that already exist.
 *
 * They are two modes of one screen rather than two screens because the file is
 * the same file — the same columns, the same rules — and only the question
 * asked of a row differs: "is this a new child?" or "which child is this?".
 * A school setting itself up runs `add` once with its whole roll; the office
 * runs `update` every time a hundred phone numbers change at once.
 */
export type BulkMode = 'add' | 'update';

export type BulkFieldType =
  | 'text'
  | 'multiline'
  | 'number'
  | 'date'
  | 'select'
  | 'tel'
  | 'email'
  | 'boolean';

/** Where the value lands: a typed column, the `details` bag, or the school's own field. */
export type BulkFieldSource = 'column' | 'detail' | 'custom';

export interface BulkField {
  /**
   * `${source}:${key}`. Two different fields can share a key — `middle_name` is
   * a detail on students and `blood_group` is a column on one form and a detail
   * on another — so the source has to travel with it, exactly as
   * `form_field_settings` carries it.
   */
  id: string;
  source: BulkFieldSource;
  key: string;
  label: string;
  type: BulkFieldType;
  /** The section this sits in on the form — the "Section name" column in the picker. */
  groupKey: string;
  groupTitle: string;
  /**
   * Always written, never unticked in the picker.
   *
   * Three things make a field mandatory and the screen cannot tell them apart,
   * nor should it: the row schema demands it (`first_name`), the record is
   * unusable without it (`class_name`), or this school marked it required on
   * the form. All three end up here, and the checkbox is ticked and disabled.
   */
  mandatory: boolean;
  /** A closed list of accepted values — becomes a dropdown in the spreadsheet. */
  options?: string[];
  /**
   * Present in one mode only.
   *
   * "New admission number" is the reason this exists: it is a column of an
   * update file and meaningless in an add file, where the admission number in
   * the row IS the new one. A field marked here is filtered out of the other
   * mode's template, picker and validation, so the file a school downloads
   * never carries a column that cannot mean anything in it.
   */
  onlyMode?: BulkMode;
  /**
   * On an attached form, a column that writes the STUDENT rather than the row.
   *
   * The nurse running a medical camp is the person who finds out a child is
   * asthmatic. Making them go to the student screen afterwards to type it in
   * is how it never gets typed in, so blood group, allergies and conditions
   * ride along on the checkup sheet and land on the student record where every
   * other reader of the product already looks for them.
   */
  target?: 'student';
  /**
   * Recognised, exported, never written.
   *
   * The name and class columns on a checkup sheet. A file that says only
   * "ADM00042, 138cm, 31kg" is unreadable by the person filling it in, and a
   * column the importer refuses to recognise is a column reported as junk on
   * every upload. So they are known, carried into the download, and ignored on
   * the way back.
   */
  readOnly?: boolean;
  /** Printed in the header comment: date format, lookup source, and so on. */
  hint?: string;
}

export interface BulkGroup {
  key: string;
  title: string;
  fields: BulkField[];
}

export interface BulkCatalog {
  form: BulkForm;
  /** Every row lands in this year. It is not a column — see `catalog.ts`. */
  session: { id: string; name: string } | null;
  groups: BulkGroup[];
  /** The column an `update` file is matched on: admission number, or employee number. */
  keyFieldId: string;
  /** Classes of the selected year, with their sections — the picker's scope filter. */
  classes: { name: string; sections: string[] }[];
}

/** One problem with one cell, addressed the way the person fixing it sees it. */
export interface CellError {
  /** Null when the problem is with the row as a whole rather than one column. */
  fieldId: string | null;
  label: string;
  message: string;
}

export interface RowReport {
  /** The spreadsheet's own row number, so "row 47" means row 47 in Excel. */
  row: number;
  /** Admission or employee number, for the on-screen list. */
  key: string;
  name: string;
  errors: CellError[];
  /**
   * Things worth saying that do not stop the row being written.
   *
   * A repeated mobile number is the case this exists for. Two siblings share a
   * father's number, and a school that puts that number in both children's rows
   * has done nothing wrong — refusing those rows would block the most ordinary
   * import there is. Saying nothing is equally wrong: the same repetition is
   * also what a copy-pasted row looks like. So it is reported, counted, carried
   * into the marked-up workbook, and the row still goes in.
   */
  warnings?: CellError[];
}

export interface AnalysisSummary {
  form: BulkForm;
  mode: BulkMode;
  /** Data rows found, blank rows excluded. */
  total: number;
  valid: number;
  invalid: number;
  /** Rows that will be written but carry something worth reading first. */
  flagged: number;
  /** The failing rows. Capped — see `MAX_REPORTED_ROWS`. */
  rows: RowReport[];
  /** The rows that will be written with a warning on them. Capped the same way. */
  warned: RowReport[];
  /** Headers that matched no field and were skipped. */
  ignored: string[];
  /** Set when the file itself is unusable: wrong form, no header, no rows. */
  fatal?: string;
}

export interface CommitSummary {
  form: BulkForm;
  mode: BulkMode;
  created: number;
  updated: number;
  /** Rows that were valid on paper and still refused by the database. */
  failed: number;
  /** Rows that never got as far as the database because validation rejected them. */
  skipped: number;
  /** Rows written carrying a warning — a repeated mobile number, most often. */
  flagged: number;
  errors: RowReport[];
}

/**
 * How many failing rows travel back to the browser.
 *
 * A file with nine thousand broken rows produces a response nobody reads and a
 * table nobody scrolls. The count is always exact; the list is a sample, and
 * the error workbook — which has room for all of them — is the real answer.
 */
export const MAX_REPORTED_ROWS = 200;

/** Rows one file may carry. Past this the import wants to be a migration script. */
export const MAX_ROWS = 5000;

/**
 * One past import, as the history panel shows it.
 *
 * A summary and a pointer to the file, never the file. A list of twenty runs
 * that carried twenty workbooks would be twenty megabytes of page.
 */
export interface BulkRun {
  id: string;
  form: BulkForm;
  mode: BulkMode;
  fileName: string;
  /** False when the object write failed — the run happened, the copy did not. */
  hasFile: boolean;
  fileSize: number;
  total: number;
  created: number;
  updated: number;
  failed: number;
  skipped: number;
  flagged: number;
  /** The name as it was when the import ran, so it survives the profile. */
  uploadedBy: string;
  /** The year students were filed under. Null for staff. */
  sessionName: string | null;
  at: string;
}

export const FORM_LABELS: Record<BulkForm, string> = {
  student: 'Student',
  staff: 'Staff',
  health: 'Health checkup',
  immunization: 'Immunization',
};

/**
 * The plural, for sentences that count.
 *
 * "staff" is its own plural, which is the reason this is a table and not an
 * `+ 's'`.
 */
export const FORM_PLURALS: Record<BulkForm, string> = {
  student: 'students',
  staff: 'staff',
  health: 'checkups',
  immunization: 'vaccinations',
};

/**
 * Whether a row of this form is an event hanging off a student rather than a
 * person in its own right.
 *
 * The pipeline branches on this in three places — the catalogue, the validator
 * and the commit — and each of them is asking the same question: does the key
 * column name the record, or the child the record is about?
 */
export function attachesToStudent(form: BulkForm): form is 'health' | 'immunization' {
  return form === 'health' || form === 'immunization';
}

/**
 * The noun for "one of these", used in sentences the screen builds.
 *
 * Separate from `FORM_LABELS` because "2,860 health checkup records saved"
 * needs a different word from the title over the screen, and because the
 * plural of "staff" is "staff".
 */
export const FORM_NOUNS: Record<BulkForm, string> = {
  student: 'student',
  staff: 'staff',
  health: 'checkup',
  immunization: 'vaccination',
};

export function fieldId(source: BulkFieldSource, key: string): string {
  return `${source}:${key}`;
}

/**
 * The synthetic "new number" column, derived from the column it renames.
 *
 * Lives here rather than in `catalog.ts` because the workbench needs it too,
 * and `catalog.ts` is `server-only` — importing it from a client component
 * type-checks and then fails at build. A pure function of the key field's id
 * has no reason to be on either side of that line.
 */
export function renameFieldIdFor(keyFieldId: string): string {
  return `rename:${keyFieldId.split(':')[1] ?? keyFieldId}`;
}
