import 'server-only';

import ExcelJS from 'exceljs';

import type {
  BulkField,
  BulkForm,
  BulkMode,
  CellError,
  RowReport,
} from '@/features/bulk-upload/types';

/**
 * The spreadsheet itself: written, read back, and handed back marked up.
 *
 * ── One file, three journeys ────────────────────────────────────────────────
 * A school does not download a template, fill it in and finish. It downloads,
 * fills in, gets half of it wrong, fixes those rows and uploads again — often
 * three or four times for the first import of a roll. So the same workbook has
 * to survive a round trip: what `build` writes, `read` must recognise, and what
 * `annotate` hands back must still be readable by `read`. That is the whole
 * design constraint here, and it is why the two things below exist.
 *
 * **A hidden sheet carries the column keys.** Headers are labels, and a label is
 * the one thing a school is allowed to change — rename "Admission number" to
 * "Adm. No." on the student form and every previously downloaded file would
 * stop matching. `_erp_meta` holds the field ids in column order, so a file
 * still uploads years later. Labels are matched first all the same, because the
 * other half of reality is a clerk who rebuilt the sheet by hand, or pasted the
 * columns into a fresh workbook, and lost the hidden sheet with it.
 *
 * **The report columns are appended, not inserted.** `annotate` adds "Import
 * status" and "What to fix" at the right-hand end and colours the offending
 * cells. Correcting the file in place and uploading it again therefore works
 * without deleting anything: the two extra headers match no field, so `read`
 * skips them, and the red fill is a note to the reader that Excel carries along
 * harmlessly. Fixing the file you were handed is the only correction loop that
 * survives contact with an office.
 */

const META_SHEET = '_erp_meta';
const META_VERSION = 1;

/** Appended by `annotate`, and ignored by `read` on the way back in. */
const STATUS_HEADER = 'Import status';
const ERROR_HEADER = 'What to fix';
const SOURCE_ROW_HEADER = 'Row in your file';

/** The three columns `annotate` adds, which `read` must never treat as data. */
const REPORT_HEADERS = new Set([STATUS_HEADER, ERROR_HEADER, SOURCE_ROW_HEADER]);

const HEADER_FILL = 'FFEFF3F8';
const MANDATORY_FILL = 'FFFDF3D7';
const ERROR_FILL = 'FFFCE4E4';
const WARN_FILL = 'FFFDF1DA';
const BORDER = 'FFD4D9E0';

/** Excel refuses an inline validation list longer than this, so we stop offering one. */
const MAX_INLINE_LIST = 250;

/** Blank rows a template offers below the last one written, ready to be typed into. */
const SPARE_ROWS = 200;

export interface WorkbookMeta {
  form: BulkForm;
  mode: BulkMode;
  /** Field ids in column order, left to right. */
  fields: string[];
}

export interface BuildOptions {
  form: BulkForm;
  mode: BulkMode;
  fields: BulkField[];
  /** Values keyed by field id — empty for a blank template. */
  rows?: Record<string, string>[];
  /** Printed in the hidden meta sheet and in the header note of the key column. */
  sessionName?: string | null;
}

/* -------------------------------------------------------------------------- */
/* Writing                                                                     */
/* -------------------------------------------------------------------------- */

export async function buildWorkbook(options: BuildOptions): Promise<Buffer> {
  const { form, mode, fields, rows = [] } = options;

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet(form === 'student' ? 'Students' : 'Staff', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });

  const headers = headerLabels(fields);

  sheet.getRow(1).values = headers;
  sheet.getRow(1).height = 30;

  fields.forEach((field, index) => {
    const column = sheet.getColumn(index + 1);
    column.width = Math.min(38, Math.max(14, headers[index].length + 4));

    // Text format on anything that looks like a number but is not one. Without
    // it Excel eats the leading zero off "007" and off every PIN code and phone
    // number in the file, and the school never sees it happen.
    if (isTextual(field)) column.numFmt = '@';
    if (field.type === 'date') column.numFmt = 'dd/mm/yyyy';

    const cell = sheet.getCell(1, index + 1);
    cell.font = { bold: true, size: 11, color: { argb: 'FF1F2937' } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: field.mandatory ? MANDATORY_FILL : HEADER_FILL },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = boxBorder();
    cell.note = headerNote(field);
  });

  rows.forEach((row, rowIndex) => {
    fields.forEach((field, columnIndex) => {
      const value = row[field.id];
      if (value === undefined || value === '') return;
      sheet.getCell(rowIndex + 2, columnIndex + 1).value = value;
    });
  });

  applyValidation(sheet, fields, rows.length + SPARE_ROWS);

  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: fields.length } };

  writeMeta(workbook, { form, mode, fields: fields.map((field) => field.id) });

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * Header text, with duplicates disambiguated by their section.
 *
 * Two fields can legitimately share a label — a school that adds its own "House"
 * beside the built-in one — and two identical headers make the label match below
 * a coin toss. The section name is what the picker already shows to tell them
 * apart, so it is what goes in the header.
 */
function headerLabels(fields: BulkField[]): string[] {
  const seen = new Map<string, number>();
  for (const field of fields) seen.set(field.label, (seen.get(field.label) ?? 0) + 1);

  return fields.map((field) => {
    const base =
      (seen.get(field.label) ?? 0) > 1 ? `${field.label} (${field.groupTitle})` : field.label;
    return field.mandatory ? `${base} *` : base;
  });
}

function headerNote(field: BulkField): string {
  const lines = [field.mandatory ? 'Required — every row must have a value.' : 'Optional.'];
  if (field.hint) lines.push(field.hint);
  if (field.options?.length) {
    const shown = field.options.slice(0, 30).join(', ');
    lines.push(
      `Accepted: ${shown}${field.options.length > 30 ? `, and ${field.options.length - 30} more` : ''}`,
    );
  }
  return lines.join('\n');
}

function isTextual(field: BulkField): boolean {
  if (field.type === 'number' || field.type === 'date') return false;
  return true;
}

/**
 * Dropdowns, where the list is short enough to be one.
 *
 * Excel's inline list is capped at 255 characters and cannot hold a value with a
 * comma in it. A hidden lookup sheet would lift both limits, and would also mean
 * a cross-sheet reference that older Excel and most of the free viewers a school
 * actually opens the file in resolve inconsistently — a dropdown that silently
 * rejects every value is worse than no dropdown. So: a real dropdown when it
 * fits, and the accepted values in the header note when it does not. Validation
 * on upload is the same either way; this is only about typing convenience.
 */
function applyValidation(sheet: ExcelJS.Worksheet, fields: BulkField[], lastRow: number) {
  fields.forEach((field, index) => {
    const options = field.options;
    if (!options?.length) return;

    const joined = options.join(',');
    if (joined.length > MAX_INLINE_LIST) return;
    if (options.some((option) => option.includes(',') || option.includes('"'))) return;

    for (let row = 2; row <= lastRow + 1; row += 1) {
      sheet.getCell(row, index + 1).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${joined}"`],
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: field.label,
        error: `Pick one of: ${joined}`,
      };
    }
  });
}

function writeMeta(workbook: ExcelJS.Workbook, meta: WorkbookMeta) {
  const sheet = workbook.addWorksheet(META_SHEET);
  sheet.getCell('A1').value = JSON.stringify({ v: META_VERSION, ...meta });
  // `veryHidden` cannot be unhidden from Excel's own sheet menu, so nobody
  // wanders into it, edits a key and produces a file that uploads into the
  // wrong columns.
  sheet.state = 'veryHidden';
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                     */
/* -------------------------------------------------------------------------- */

export interface SheetRow {
  /** The row number Excel shows, so a message can name it. */
  row: number;
  values: Record<string, string>;
}

export interface ReadResult {
  meta: WorkbookMeta | null;
  /** Field id → 1-based column index. `annotate` needs it to colour the right cell. */
  columnByField: Record<string, number>;
  rows: SheetRow[];
  /** Headers that matched no field. Reported, never guessed at. */
  ignored: string[];
  /** Set when the file cannot be read at all. */
  fatal?: string;
}

export async function readWorkbook(
  buffer: Buffer,
  fields: BulkField[],
  limit: number,
): Promise<ReadResult> {
  const workbook = new ExcelJS.Workbook();

  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return empty('That file could not be opened as an Excel workbook. Save it as .xlsx and try again.');
  }

  const meta = readMeta(workbook);
  const sheet = dataSheet(workbook);
  if (!sheet) return empty('The workbook has no data sheet.');

  const headerRow = sheet.getRow(1);
  const byLabel = labelIndex(fields);
  const columnByField: Record<string, number> = {};
  const fieldByColumn = new Map<number, string>();
  const ignored: string[] = [];
  const known = new Set(fields.map((field) => field.id));

  const columnCount = Math.max(sheet.columnCount, headerRow.cellCount);

  for (let column = 1; column <= columnCount; column += 1) {
    const header = cellText(headerRow.getCell(column).value);
    if (!header) continue;
    if (REPORT_HEADERS.has(header)) continue;

    // Label first: a file rebuilt by hand has no meta sheet, and a file whose
    // columns were reordered has one that no longer describes it.
    const byName = byLabel.get(normaliseHeader(header));
    const byPosition = meta && column <= meta.fields.length ? meta.fields[column - 1] : undefined;
    const matched = byName ?? (byPosition && known.has(byPosition) ? byPosition : undefined);

    if (!matched) {
      ignored.push(header);
      continue;
    }
    // A column repeated wins on its first appearance; the second is reported
    // rather than silently overwriting the first on every row.
    if (columnByField[matched]) {
      ignored.push(header);
      continue;
    }

    columnByField[matched] = column;
    fieldByColumn.set(column, matched);
  }

  const rows: SheetRow[] = [];
  let truncated = false;

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    if (rowNumber === 1) return;
    if (rows.length >= limit) {
      truncated = true;
      return;
    }

    const values: Record<string, string> = {};
    let anything = false;

    for (const [column, field] of fieldByColumn) {
      const text = cellText(row.getCell(column).value);
      if (text) anything = true;
      values[field] = text;
    }

    // A row where every mapped cell is blank is the gap a clerk left between
    // two batches, not a record with nothing in it.
    if (anything) rows.push({ row: rowNumber, values });
  });

  return {
    meta,
    columnByField,
    rows,
    ignored,
    fatal: truncated
      ? `The file has more than ${limit} rows. Split it and upload the parts one at a time.`
      : undefined,
  };
}

function empty(fatal: string): ReadResult {
  return { meta: null, columnByField: {}, rows: [], ignored: [], fatal };
}

function dataSheet(workbook: ExcelJS.Workbook): ExcelJS.Worksheet | undefined {
  return workbook.worksheets.find((sheet) => sheet.name !== META_SHEET && sheet.state !== 'veryHidden');
}

function readMeta(workbook: ExcelJS.Workbook): WorkbookMeta | null {
  const sheet = workbook.getWorksheet(META_SHEET);
  if (!sheet) return null;
  try {
    const parsed = JSON.parse(cellText(sheet.getCell('A1').value)) as WorkbookMeta;
    return Array.isArray(parsed?.fields) ? parsed : null;
  } catch {
    return null;
  }
}

function labelIndex(fields: BulkField[]): Map<string, string> {
  const headers = headerLabels(fields);
  const index = new Map<string, string>();

  fields.forEach((field, position) => {
    // Both the header as written and the bare label, so a file built before a
    // duplicate label appeared — and therefore without the "(section)" suffix —
    // still matches.
    for (const candidate of [headers[position], field.label]) {
      const key = normaliseHeader(candidate);
      if (!index.has(key)) index.set(key, field.id);
    }
  });

  return index;
}

/** Strips the required marker and the case and spacing nobody retypes exactly. */
function normaliseHeader(header: string): string {
  return header
    .replace(/\*+\s*$/, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

/**
 * A cell as text.
 *
 * ExcelJS hands back eight different shapes depending on what was typed, what
 * was pasted and what was computed. Dates are the one that matters: they arrive
 * as a `Date` built from the workbook's own epoch in UTC, so reading them with
 * the server's local getters shifts every birthday in the file by a day
 * whenever the server is west of Greenwich.
 */
export function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    const year = value.getUTCFullYear();
    const month = `${value.getUTCMonth() + 1}`.padStart(2, '0');
    const day = `${value.getUTCDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);

  const object = value as unknown as Record<string, unknown>;
  if (Array.isArray(object.richText)) {
    return (object.richText as { text: string }[]).map((part) => part.text).join('').trim();
  }
  if ('result' in object) return cellText(object.result as ExcelJS.CellValue);
  if ('text' in object) return cellText(object.text as ExcelJS.CellValue);
  if ('error' in object) return '';
  return String(value).trim();
}

/* -------------------------------------------------------------------------- */
/* Marking up                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The rows that need attention, out of the file they came in.
 *
 * ── Why the clean rows are removed ──────────────────────────────────────────
 * This used to hand back the whole workbook with the bad rows coloured, on the
 * argument that it was still the school's own file. In an office it was the
 * wrong file: two thousand nine hundred green rows with a hundred red ones
 * scattered through them, and the clerk's job became scrolling. Worse, the
 * obvious next move — fix the red and upload the whole thing again — re-submits
 * two thousand nine hundred rows that are already on the roll, so every one of
 * them comes back as a duplicate admission number and the second report is
 * harder to read than the first.
 *
 * So what comes back is the correction sheet: the same header, the same column
 * order, the same spelling of every value, and only the rows that did not go
 * in. Fix the red cells, upload this file as it stands, and the rows that
 * failed are the rows that are attempted. `Row in your file` keeps the original
 * row number, because "row 47" in the report must still find row 47 in the
 * copy on the clerk's desk.
 *
 * ── Why the warning rows are here too ───────────────────────────────────────
 * They were written — that is what separates them from the red — and they are
 * in this file to be read, not fixed. Amber, with the reason in the cell's
 * comment, and `Import status` says which is which so the clerk does not
 * re-upload a row that already went in.
 */
export async function annotateWorkbook(
  buffer: Buffer,
  reports: Map<number, RowReport>,
  columnByField: Record<string, number>,
  warnings: Map<number, RowReport> = new Map(),
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheet = dataSheet(workbook);
  if (!sheet) return buffer;

  const headerRow = sheet.getRow(1);
  const { statusColumn, errorColumn, sourceColumn } = reportColumns(sheet, headerRow);

  for (const [column, header] of [
    [statusColumn, STATUS_HEADER],
    [errorColumn, ERROR_HEADER],
    [sourceColumn, SOURCE_ROW_HEADER],
  ] as const) {
    const cell = headerRow.getCell(column);
    cell.value = header;
    cell.font = { bold: true, color: { argb: 'FF1F2937' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.border = boxBorder();
    cell.alignment = { vertical: 'middle', wrapText: true };
  }

  sheet.getColumn(statusColumn).width = 16;
  sheet.getColumn(errorColumn).width = 70;
  sheet.getColumn(sourceColumn).width = 14;

  const mark = (
    rowNumber: number,
    report: RowReport,
    tone: 'error' | 'warning',
    cells: CellError[],
  ) => {
    const fill = tone === 'error' ? ERROR_FILL : WARN_FILL;
    const ink = tone === 'error' ? 'FFB42318' : 'FF8A5A08';

    const status = sheet.getCell(rowNumber, statusColumn);
    status.value = tone === 'error' ? 'Fix required' : 'Imported — check';
    status.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
    status.font = { bold: true, color: { argb: ink } };

    const summary = sheet.getCell(rowNumber, errorColumn);
    summary.value = cells.map((cell) => `${cell.label}: ${cell.message}`).join('\n');
    summary.alignment = { wrapText: true, vertical: 'top' };
    summary.font = { color: { argb: ink } };

    const source = sheet.getCell(rowNumber, sourceColumn);
    source.value = report.row;
    source.alignment = { horizontal: 'center' };
    source.font = { color: { argb: 'FF6B7280' } };

    for (const cell of cells) {
      const column = cell.fieldId ? columnByField[cell.fieldId] : undefined;
      if (!column) continue;
      const target = sheet.getCell(rowNumber, column);
      target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
      target.border = boxBorder(tone === 'error' ? 'FFE9887E' : 'FFE0B978');
      target.note = cell.message;
    }
  };

  for (const [rowNumber, report] of reports) {
    // A failing row's warnings ride along in the same cell comment set — the
    // clerk is fixing this row once, and telling them about the red now and the
    // amber after they have re-uploaded is two trips for one edit.
    mark(rowNumber, report, 'error', [...report.errors, ...(report.warnings ?? [])]);
  }

  for (const [rowNumber, report] of warnings) {
    if (reports.has(rowNumber)) continue;
    mark(rowNumber, report, 'warning', report.warnings ?? []);
  }

  // Last, so every mark above is still addressed by the row number it was
  // reported under. Bottom-up, because deleting row 12 moves row 13.
  const keep = new Set([...reports.keys(), ...warnings.keys()]);
  const lastRow = sheet.rowCount;
  for (let rowNumber = lastRow; rowNumber >= 2; rowNumber -= 1) {
    if (!keep.has(rowNumber)) sheet.spliceRows(rowNumber, 1);
  }

  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: sourceColumn } };

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/**
 * Where the two report columns go.
 *
 * Reused when the file being marked up is itself a marked-up file — the second
 * pass overwrites the first pass's verdict rather than adding a third and a
 * fourth column, which is what makes "fix, re-upload, fix again" converge.
 */
function reportColumns(sheet: ExcelJS.Worksheet, headerRow: ExcelJS.Row) {
  let statusColumn = 0;
  let errorColumn = 0;
  let sourceColumn = 0;
  let lastUsed = 0;

  const columnCount = Math.max(sheet.columnCount, headerRow.cellCount);
  for (let column = 1; column <= columnCount; column += 1) {
    const header = cellText(headerRow.getCell(column).value);
    if (!header) continue;
    lastUsed = column;
    if (header === STATUS_HEADER) statusColumn = column;
    if (header === ERROR_HEADER) errorColumn = column;
    if (header === SOURCE_ROW_HEADER) sourceColumn = column;
  }

  if (!statusColumn) statusColumn = (lastUsed += 1);
  if (!errorColumn) errorColumn = (lastUsed += 1);
  if (!sourceColumn) sourceColumn = lastUsed + 1;

  return { statusColumn, errorColumn, sourceColumn };
}

function boxBorder(argb = BORDER): ExcelJS.Borders {
  const side = { style: 'thin' as const, color: { argb } };
  return { top: side, left: side, bottom: side, right: side } as ExcelJS.Borders;
}
