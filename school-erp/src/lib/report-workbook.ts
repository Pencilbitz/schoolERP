import 'server-only';

import ExcelJS from 'exceljs';

import { SCHOOL_OFFSET_MS } from '@/lib/school-time';

/**
 * The one Excel writer every report module hands its table to.
 *
 * ── Why a column-aware builder and not `headers`/`rows` ─────────────────────
 * The first version of this took two string arrays, which is exactly enough to
 * produce a file that opens and is useless: every amount arrives as text, so it
 * does not sum; every date arrives as `2026-08-03T04:52:11.284+00:00`, so it
 * does not sort; every column is 18 characters wide, so half of them are `####`
 * and the other half are mostly whitespace. A bursar's response to that file is
 * to retype it.
 *
 * A report already knows what each column IS — `ReportColumn.format` drives the
 * table on screen — so the same declaration drives the cell type here. Numbers
 * are written as numbers and right-aligned under a number format, dates as real
 * dates, text as text. What comes out is a sheet somebody can sort, filter and
 * total without touching it first.
 *
 * ── Alignment is not decoration ────────────────────────────────────────────
 * A column of rupees ragged down its left edge cannot be scanned for the odd
 * figure, which is the one thing an accounts clerk opens the file to do. Right
 * for anything numeric, centre for dates, left for words, and one width per
 * column measured from what is actually in it.
 */

/** Mirrors `ReportColumn.format` in each module's `definitions.ts`. */
export type WorkbookFormat = 'text' | 'number' | 'currency' | 'date' | 'percent';

export interface WorkbookColumn {
  key: string;
  label: string;
  format?: WorkbookFormat;
  /** Summed into the totals row at the foot of the sheet. */
  total?: boolean;
}

export type WorkbookCell = string | number | boolean | null | undefined;
export type WorkbookRow = Record<string, WorkbookCell>;

export interface ReportWorkbookInput {
  schoolName: string;
  title: string;
  /** The line under the title: session, date range, row count. */
  subtitle?: string;
  columns: WorkbookColumn[];
  rows: WorkbookRow[];
  /**
   * The same "how to read this" notes the screen carries.
   *
   * A report leaves the building as this file. Stripping the qualifications on
   * the way out turns "confirmed admissions, excluding those with no class
   * recorded" into a number somebody puts in front of a trustee.
   */
  caveats?: string[];
}

/** Title, subtitle, then the header — so the freeze pane keeps all three. */
const HEADER_ROW = 3;

const HEADER_FILL = 'FFEFF3F8';
const TOTALS_FILL = 'FFF7F8FA';
const BORDER = 'FFD4D9E0';
const MUTED = 'FF6B7280';

/**
 * Indian digit grouping — 12,34,567 rather than 1,234,567.
 *
 * `#,##,##0` is what Excel reads as the lakh/crore pattern. A school reconciles
 * this file against a passbook printed the same way.
 */
const NUMBER_FORMAT = '#,##,##0';
const CURRENCY_FORMAT = '"₹"\\ #,##,##0.00';
/**
 * Percentages arrive already multiplied out — `62.5` means 62.5%. Excel's own
 * `0.0%` would multiply by 100 again and report 6,250%, so the sign is written
 * as a literal and the number left alone.
 */
const PERCENT_FORMAT = '0.0"%"';
const DATE_FORMAT = 'dd-mmm-yyyy';
const DATETIME_FORMAT = 'dd-mmm-yyyy hh:mm';

const isNumeric = (format?: WorkbookFormat) =>
  format === 'number' || format === 'currency' || format === 'percent';

/** A timestamp carries a time of day; a `date` column does not. */
const hasTime = (value: string) => value.includes('T') || value.includes(' ');

/**
 * The instant, as a wall clock in the school's timezone.
 *
 * ExcelJS serialises a `Date` straight from its epoch milliseconds and a
 * spreadsheet has no notion of a timezone, so a receipt taken at 09:00 IST
 * would land in the file as 03:30 on the same day — and one taken at 02:00 IST
 * would land on the day before, which is the same off-by-one the Day Book
 * already solved. Shifting first makes the cell agree with the screen.
 */
function toSheetDate(value: string): Date | null {
  const parsed = new Date(hasTime(value) ? value : `${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return null;
  return hasTime(value) ? new Date(parsed.getTime() + SCHOOL_OFFSET_MS) : parsed;
}

/** What a cell holds once its column's format has been applied. */
function cellValue(raw: WorkbookCell, format?: WorkbookFormat): string | number | Date | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (isNumeric(format)) {
    const numeric = Number(raw);
    // A number column carrying something unparseable is a bug upstream, but the
    // export is not the place to lose the value — keep the text visible.
    return Number.isFinite(numeric) ? numeric : String(raw);
  }

  if (format === 'date') {
    return toSheetDate(String(raw)) ?? String(raw);
  }

  if (typeof raw === 'boolean') return raw ? 'Yes' : 'No';
  return String(raw);
}

/** Roughly how wide the value prints, for sizing the column. */
function widthOf(value: string | number | Date | null, format?: WorkbookFormat): number {
  if (value === null) return 1;
  if (value instanceof Date) return format === 'date' ? 11 : 17;
  if (typeof value === 'number') {
    const digits = Math.round(Math.abs(value)).toString().length;
    // Grouping separators and, for money, the symbol and paise.
    return digits + Math.floor((digits - 1) / 2) + (format === 'currency' ? 5 : 0);
  }
  return String(value).length;
}

export async function buildReportWorkbook(input: ReportWorkbookInput): Promise<Buffer> {
  const { schoolName, title, subtitle, columns, rows, caveats = [] } = input;
  const width = Math.max(columns.length, 1);

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  // A sheet name is capped at 31 characters and cannot contain any of : \ / ? * [ ]
  const sheet = workbook.addWorksheet(title.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || 'Report', {
    views: [{ state: 'frozen', ySplit: HEADER_ROW }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  /* ---- Title block ------------------------------------------------------- */
  sheet.mergeCells(1, 1, 1, width);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = `${schoolName} — ${title}`;
  titleCell.font = { bold: true, size: 13 };
  titleCell.alignment = { vertical: 'middle' };
  sheet.getRow(1).height = 22;

  sheet.mergeCells(2, 1, 2, width);
  const subtitleCell = sheet.getCell(2, 1);
  subtitleCell.value = subtitle ?? `${rows.length} row(s)`;
  subtitleCell.font = { size: 10, color: { argb: MUTED } };

  /* ---- Header ------------------------------------------------------------ */
  const headerRow = sheet.getRow(HEADER_ROW);
  columns.forEach((column, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = column.label;
    cell.font = { bold: true, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADER_FILL } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: isNumeric(column.format) ? 'right' : column.format === 'date' ? 'center' : 'left',
      wrapText: true,
    };
    cell.border = edges();
  });
  headerRow.height = 28;
  headerRow.commit();

  /* ---- Body -------------------------------------------------------------- */
  // Widths are measured while the rows are written rather than in a second pass
  // over the sheet: the values are already in hand here.
  const widths = columns.map((column) => Math.min(column.label.length + 2, 22));

  rows.forEach((row, index) => {
    const sheetRow = sheet.getRow(HEADER_ROW + 1 + index);

    columns.forEach((column, columnIndex) => {
      const value = cellValue(row[column.key], column.format);
      const cell = sheetRow.getCell(columnIndex + 1);
      cell.value = value;
      cell.border = edges();
      cell.font = { size: 10 };

      if (isNumeric(column.format) && typeof value === 'number') {
        cell.numFmt =
          column.format === 'currency'
            ? CURRENCY_FORMAT
            : column.format === 'percent'
              ? PERCENT_FORMAT
              : NUMBER_FORMAT;
        cell.alignment = { horizontal: 'right', vertical: 'top' };
      } else if (value instanceof Date) {
        cell.numFmt = hasTime(String(row[column.key])) ? DATETIME_FORMAT : DATE_FORMAT;
        cell.alignment = { horizontal: 'center', vertical: 'top' };
      } else {
        cell.alignment = {
          horizontal: isNumeric(column.format) ? 'right' : 'left',
          vertical: 'top',
          // Only the genuinely long fields wrap. Wrapping every text column
          // makes a 60-row report four pages tall for no gain.
          wrapText: String(value ?? '').length > 40,
        };
      }

      widths[columnIndex] = Math.max(widths[columnIndex], widthOf(value, column.format) + 2);
    });

    sheetRow.commit();
  });

  /* ---- Totals ------------------------------------------------------------ */
  // Written as a SUM formula, not a computed constant: a reader who filters or
  // deletes rows expects the foot of the sheet to follow, and one who does not
  // sees the same figure either way.
  const totalled = columns.some((column) => column.total);
  if (totalled && rows.length > 0) {
    const totalsRow = sheet.getRow(HEADER_ROW + 1 + rows.length);
    const first = HEADER_ROW + 1;
    const last = HEADER_ROW + rows.length;

    columns.forEach((column, index) => {
      const cell = totalsRow.getCell(index + 1);
      cell.font = { bold: true, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: TOTALS_FILL } };
      cell.border = { ...edges(), top: { style: 'medium', color: { argb: BORDER } } };

      if (index === 0 && !column.total) {
        cell.value = 'Total';
        cell.alignment = { horizontal: 'left' };
        return;
      }
      if (!column.total) return;

      const letter = sheet.getColumn(index + 1).letter;
      cell.value = { formula: `SUM(${letter}${first}:${letter}${last})` };
      cell.numFmt = column.format === 'currency' ? CURRENCY_FORMAT : NUMBER_FORMAT;
      cell.alignment = { horizontal: 'right' };
    });

    totalsRow.commit();
  }

  if (rows.length === 0) {
    const note = sheet.getRow(HEADER_ROW + 1);
    note.getCell(1).value = 'Nothing to report — no records matched these filters.';
    note.getCell(1).font = { italic: true, size: 10, color: { argb: MUTED } };
    note.commit();
  }

  /* ---- Widths, filter, caveats ------------------------------------------- */
  widths.forEach((value, index) => {
    // Floor so a header stays readable, ceiling so one long remark does not
    // push every other column off the screen — the cell wraps instead.
    sheet.getColumn(index + 1).width = Math.min(Math.max(value, 10), 44);
  });

  if (rows.length > 0) {
    sheet.autoFilter = {
      from: { row: HEADER_ROW, column: 1 },
      to: { row: HEADER_ROW + rows.length, column: width },
    };
  }

  if (caveats.length > 0) {
    let line = HEADER_ROW + rows.length + (totalled && rows.length > 0 ? 1 : 0) + 2;

    sheet.mergeCells(line, 1, line, width);
    const heading = sheet.getCell(line, 1);
    heading.value = 'How to read this';
    heading.font = { bold: true, size: 10 };

    for (const caveat of caveats) {
      line += 1;
      sheet.mergeCells(line, 1, line, width);
      const cell = sheet.getCell(line, 1);
      cell.value = `•  ${caveat}`;
      cell.font = { size: 9, color: { argb: MUTED } };
      cell.alignment = { wrapText: true, vertical: 'top' };
    }
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}

function edges() {
  const side = { style: 'thin' as const, color: { argb: BORDER } };
  return { top: side, bottom: side, left: side, right: side };
}
