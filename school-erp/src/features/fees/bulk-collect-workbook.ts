import 'server-only';

import ExcelJS from 'exceljs';

import {
  collectionHeaders,
  collectionRows,
  defaultMode,
  headerBands,
  type BulkCollectWorkspace,
} from '@/features/fees/bulk-collect-csv';
import { MODE_LABELS } from '@/features/fees/collection-rules';
import { cellText } from '@/features/bulk-upload/workbook';

/**
 * The collection sheet as a workbook a person can actually read.
 *
 * ── Why this is not a CSV ──────────────────────────────────────────────────
 * A CSV of twenty-nine columns is a wall. The school opening it has to work out
 * — from the header text alone, at 11px, with no rules and no colour — which
 * three of those columns belong to Tuition, which one of the three they are
 * meant to type into, and which are a printout they must not touch. They get it
 * wrong, and the way they get it wrong is by typing into `Tuition Fee Pending`,
 * which is silently ignored, so the upload reports "nothing collected" for a
 * class that paid.
 *
 * Colour fixes that in a way no amount of header wording does. Every head owns
 * a banded group with its name across the top; inside it, Billed and Pending
 * are grey and the Paid cell is a bright, bordered, empty box. There is exactly
 * one kind of cell you type money into and it is the only kind that looks like
 * a form field.
 *
 * ── What the colours mean, and why the legend is a sheet ───────────────────
 * A key in a note nobody opens is not a key. `Instructions` is a real sheet,
 * first in the tab order after the data, and it says the four things a school
 * gets wrong: type only in the coloured columns, blank means nothing collected,
 * the grey figures are what we think you are owed, and a row can override the
 * mode and date.
 *
 * ── The round trip is the constraint ───────────────────────────────────────
 * What `buildCollectionWorkbook` writes, `readCollectionWorkbook` must hand
 * back as a grid the pure reader in `bulk-collect-csv` recognises — the same
 * reader the paste box and the CI guard use. So this file produces and consumes
 * `string[][]` and knows nothing about fee rules; everything that judges a row
 * lives there, once.
 */

/* -------------------------------------------------------------------------- */
/* The palette                                                                */
/*                                                                            */
/* Chosen to survive Excel's own rendering and a monochrome print, which is    */
/* how half of these sheets are actually read: the editable columns are the    */
/* lightest cells on the page as well as the only coloured ones.              */
/* -------------------------------------------------------------------------- */

const INK = 'FF1F2937';
const INK_SOFT = 'FF6B7280';

/** Who the row is. Slate — read it, never type in it. */
const IDENTITY_BAND = 'FF334155';
const IDENTITY_HEAD = 'FFE2E8F0';
const IDENTITY_CELL = 'FFF8FAFC';

/** A fee head's band. One colour per head, cycled — see `HEAD_BANDS`. */
const HEAD_BANDS = [
  { band: 'FF1D4ED8', head: 'FFDBEAFE', cell: 'FFF1F6FE' },
  { band: 'FF047857', head: 'FFD1FAE5', cell: 'FFF0FDF7' },
  { band: 'FF7C3AED', head: 'FFEDE9FE', cell: 'FFF7F5FF' },
  { band: 'FFB45309', head: 'FFFEF3C7', cell: 'FFFFFBEB' },
  { band: 'FFBE185D', head: 'FFFCE7F3', cell: 'FFFFF5F9' },
  { band: 'FF0E7490', head: 'FFCFFAFE', cell: 'FFF2FDFE' },
];

/** Every cell the school types into. One colour, everywhere, all sheet long. */
const ENTRY_HEAD = 'FFFDE68A';
const ENTRY_CELL = 'FFFFFDF2';
const ENTRY_EDGE = 'FFD97706';

/** The payment block — how the money arrived. */
const PAYMENT_BAND = 'FF0F766E';
const PAYMENT_HEAD = 'FFCCFBF1';

/** Totals, which are a printout like Billed and Pending. */
const TOTAL_HEAD = 'FFE2E8F0';

const GRID = 'FFCBD5E1';

const SHEET = 'Fee Collection';
const GUIDE = 'Instructions';

/** Blank rows Excel offers below the roll, so a late admission can be added. */
const SPARE_ROWS = 40;

export const COLLECTION_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

export async function buildCollectionWorkbook(
  workspace: BulkCollectWorkspace,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  const headers = collectionHeaders(workspace.heads);
  const bands = headerBands(workspace.heads);
  const rows = collectionRows(workspace);

  const sheet = workbook.addWorksheet(SHEET, {
    /*
     * Both splits. The two header rows stay put while the school scrolls a roll
     * of four hundred, and the first three columns stay put while they scroll
     * right past twelve head columns — without which nobody can tell whose row
     * they are typing into, which is the single most expensive mistake this
     * sheet can invite.
     */
    views: [{ state: 'frozen', xSplit: 3, ySplit: 2 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  /* ---- Row 1: the bands ------------------------------------------------- */
  sheet.getRow(1).height = 22;
  sheet.getRow(2).height = 34;

  for (const band of bands) {
    const first = band.from + 1;
    const last = band.to + 1;
    if (last > first) sheet.mergeCells(1, first, 1, last);

    const cell = sheet.getCell(1, first);
    cell.value = band.label;
    cell.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { vertical: 'middle', horizontal: 'center' };
    cell.fill = solid(bandColour(band));
    cell.border = box('FFFFFFFF');
  }

  /* ---- Row 2: the column headings --------------------------------------- */
  headers.forEach((label, index) => {
    const column = index + 1;
    const kind = kindOf(index, bands);
    const palette = paletteOf(index, bands);

    const cell = sheet.getCell(2, column);
    cell.value = label;
    cell.font = {
      bold: true,
      size: 10,
      color: { argb: kind === 'entry' ? INK : INK_SOFT },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = solid(kind === 'entry' ? ENTRY_HEAD : palette.head);
    cell.border = box(kind === 'entry' ? ENTRY_EDGE : GRID);
    const note = noteFor(label, kind, workspace);
    if (note) cell.note = note;

    const sheetColumn = sheet.getColumn(column);
    sheetColumn.width = widthFor(label, kind);
    if (isMoney(label)) sheetColumn.numFmt = '#,##0.00';
    // Text, not a number: an admission number of `007` or `2024/117` is not
    // arithmetic, and Excel eats the leading zero off the first the moment it
    // decides otherwise.
    if (index === 0) sheetColumn.numFmt = '@';
    if (label === 'Payment Date') sheetColumn.numFmt = 'dd/mm/yyyy';
  });

  /* ---- The roll ---------------------------------------------------------- */
  rows.forEach((values, rowIndex) => {
    const row = sheet.getRow(rowIndex + 3);
    row.height = 18;

    values.forEach((value, index) => {
      const cell = row.getCell(index + 1);
      if (value !== '') cell.value = value;

      const kind = kindOf(index, bands);
      const palette = paletteOf(index, bands);

      cell.font = { size: 10, color: { argb: kind === 'entry' ? INK : INK_SOFT } };
      cell.fill = solid(kind === 'entry' ? ENTRY_CELL : palette.cell);
      cell.border = box(kind === 'entry' ? ENTRY_EDGE : GRID);
      cell.alignment = {
        vertical: 'middle',
        horizontal: isMoney(headers[index]) ? 'right' : 'left',
      };
      /* The one thing on the row that is a decision rather than a reading. */
      if (kind === 'entry') cell.font = { size: 10, bold: true, color: { argb: INK } };
    });
  });

  /* ---- Room for a child the roll did not have --------------------------- */
  const lastRow = rows.length + 2 + SPARE_ROWS;
  for (let rowNumber = rows.length + 3; rowNumber <= lastRow; rowNumber += 1) {
    headers.forEach((label, index) => {
      const kind = kindOf(index, bands);
      const cell = sheet.getCell(rowNumber, index + 1);
      cell.fill = solid(kind === 'entry' ? ENTRY_CELL : paletteOf(index, bands).cell);
      cell.border = box(kind === 'entry' ? ENTRY_EDGE : GRID);
    });
  }

  applyValidation(sheet, headers, workspace, lastRow);

  sheet.autoFilter = { from: { row: 2, column: 1 }, to: { row: 2, column: headers.length } };

  addGuide(workbook, workspace, headers);

  return Buffer.from(await workbook.xlsx.writeBuffer());
}

/* -------------------------------------------------------------------------- */
/* Reading                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * A workbook back as a grid, for the reader that judges it.
 *
 * Deliberately dumb: every cell to text, in sheet order, and nothing else. The
 * header row is found by the pure reader — it has to be, because a school that
 * pasted these columns into a fresh sheet has a file with one header row and no
 * band above it, and that file is still theirs.
 */
export async function readCollectionWorkbook(
  buffer: Buffer,
): Promise<{ grid: string[][]; fatal: string | null }> {
  const workbook = new ExcelJS.Workbook();

  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return {
      grid: [],
      fatal:
        'That file could not be opened as an Excel workbook. Save it as .xlsx, or upload the CSV.',
    };
  }

  /*
   * The data sheet by name where it is still called what we called it, and
   * otherwise the first sheet that is not the guide — a school that renamed the
   * tab has not broken anything, and a school that deleted the guide has not
   * either.
   */
  const sheet =
    workbook.getWorksheet(SHEET) ??
    workbook.worksheets.find((candidate) => candidate.name !== GUIDE) ??
    workbook.worksheets[0];

  if (!sheet) return { grid: [], fatal: 'That workbook has no sheets in it.' };

  const grid: string[][] = [];
  const width = Math.max(sheet.columnCount, 1);

  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let column = 1; column <= width; column += 1) {
      cells.push(cellText(row.getCell(column).value));
    }
    if (cells.some((value) => value !== '')) grid.push(cells);
  });

  return { grid, fatal: null };
}

/* -------------------------------------------------------------------------- */
/* Furniture                                                                  */
/* -------------------------------------------------------------------------- */

type Kind = 'identity' | 'reading' | 'entry' | 'payment';

function kindOf(index: number, bands: ReturnType<typeof headerBands>): Kind {
  const band = bands.find((entry) => index >= entry.from && index <= entry.to);
  if (!band) return 'reading';
  if (band.entryColumns.includes(index)) return 'entry';
  if (band.kind === 'identity') return 'identity';
  if (band.kind === 'payment') return 'payment';
  return 'reading';
}

function paletteOf(index: number, bands: ReturnType<typeof headerBands>) {
  const band = bands.find((entry) => index >= entry.from && index <= entry.to);
  if (!band) return { head: TOTAL_HEAD, cell: 'FFFFFFFF' };
  if (band.kind === 'identity') return { head: IDENTITY_HEAD, cell: IDENTITY_CELL };
  if (band.kind === 'payment') return { head: PAYMENT_HEAD, cell: 'FFFFFFFF' };
  if (band.kind === 'totals') return { head: TOTAL_HEAD, cell: 'FFF8FAFC' };
  const tone = HEAD_BANDS[(band.headIndex ?? 0) % HEAD_BANDS.length];
  return { head: tone.head, cell: tone.cell };
}

function bandColour(band: ReturnType<typeof headerBands>[number]): string {
  if (band.kind === 'identity') return IDENTITY_BAND;
  if (band.kind === 'payment') return PAYMENT_BAND;
  if (band.kind === 'totals') return IDENTITY_BAND;
  return HEAD_BANDS[(band.headIndex ?? 0) % HEAD_BANDS.length].band;
}

function isMoney(label: string): boolean {
  // `Second Amount` is money too (0317) and matches none of the three suffixes
  // — without it the column would be left-aligned and unformatted beside the
  // figure it has to be compared against.
  return /(Billed|Pending|Paid)$/.test(label) || label === 'Second Amount';
}

function widthFor(label: string, kind: Kind): number {
  if (label === 'Student Name') return 24;
  if (label === 'Remark') return 26;
  if (label === 'Bank Account') return 22;
  if (label === 'Payment Mode') return 16;
  if (label === 'Second Mode') return 16;
  if (label === 'Second Reference') return 20;
  if (label === 'Payment Date') return 14;
  if (kind === 'entry') return 14;
  return Math.min(18, Math.max(11, label.length * 0.75 + 3));
}

function noteFor(label: string, kind: Kind, workspace: BulkCollectWorkspace): string | undefined {
  if (kind === 'entry' && label.endsWith('Paid')) {
    return 'Type what was collected against this head. Leave it blank if nothing was.';
  }
  if (label.endsWith('Billed')) return 'What this child was charged. Reading only — not read back.';
  if (label.endsWith('Pending')) return 'What is still open today. Reading only — not read back.';
  if (label === 'Total Pending') return 'Every head plus the late fee. Reading only.';
  if (label === 'Payment Mode') {
    return `How this family paid. Blank means ${MODE_LABELS[defaultMode(workspace)]}.`;
  }
  if (label === 'Payment Date') {
    return `The day the money arrived. Blank means ${workspace.today}. It cannot be in the future.`;
  }
  if (label === 'Reference No') return 'Cheque number, UTR or approval code, where the mode has one.';
  if (label === 'Bank Account') return 'Which of the school’s accounts this went into.';
  /*
   * The split (0317). Three notes rather than one, because they are read one
   * cell at a time by somebody who has just found three unfamiliar columns —
   * and the second of them is the only place the arithmetic is explained.
   */
  if (label === 'Second Mode') {
    return 'Only if this family paid two ways — cash at the window and the rest transferred. Leave it blank otherwise.';
  }
  if (label === 'Second Amount') {
    return 'How much arrived by the second mode. The rest of the row’s total is taken as the first, so you never type the total twice.';
  }
  if (label === 'Second Reference') {
    return 'The second part’s own cheque number or UTR, where its mode has one.';
  }
  if (label === 'Admission No') return 'How a row is matched to a child. Do not change it.';
  return undefined;
}

/**
 * Dropdowns where a typo would otherwise cost a row.
 *
 * Only the two columns with a closed list — the modes this school takes and the
 * accounts it holds. Excel caps an inline list at 255 characters and cannot
 * hold a value containing a comma, so a school with many accounts simply gets
 * no dropdown there and the same validation on upload; a dropdown that silently
 * rejects every value would be worse than none. Same reasoning as the student
 * importer's, in `bulk-upload/workbook.ts`.
 */
function applyValidation(
  sheet: ExcelJS.Worksheet,
  headers: string[],
  workspace: BulkCollectWorkspace,
  lastRow: number,
) {
  const lists: { label: string; options: string[] }[] = [
    { label: 'Payment Mode', options: workspace.rules.modes.map((mode) => MODE_LABELS[mode]) },
    // The second half answers to exactly the same closed list (0317) — a mode
    // the school does not take is refused in either column.
    { label: 'Second Mode', options: workspace.rules.modes.map((mode) => MODE_LABELS[mode]) },
    { label: 'Bank Account', options: workspace.accounts.map((account) => account.name) },
  ];

  for (const list of lists) {
    const column = headers.indexOf(list.label) + 1;
    if (column === 0 || list.options.length === 0) continue;

    const joined = list.options.join(',');
    if (joined.length > 250) continue;
    if (list.options.some((option) => option.includes(',') || option.includes('"'))) continue;

    for (let row = 3; row <= lastRow; row += 1) {
      sheet.getCell(row, column).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [`"${joined}"`],
        showErrorMessage: true,
        // A warning, not a refusal: the upload judges this properly and says
        // why, and an Excel dialog that will not let a clerk paste a column is
        // how a file gets rebuilt by hand.
        errorStyle: 'warning',
        errorTitle: list.label,
        error: `Pick one of: ${joined}`,
      };
    }
  }
}

/**
 * The key, as a sheet rather than a note.
 *
 * Written in the same colours as the sheet it explains, because the whole point
 * is that a person can match a swatch to a column without reading a word.
 */
function addGuide(
  workbook: ExcelJS.Workbook,
  workspace: BulkCollectWorkspace,
  headers: string[],
) {
  const sheet = workbook.addWorksheet(GUIDE, {
    pageSetup: { orientation: 'portrait', fitToPage: true },
  });

  sheet.getColumn(1).width = 4;
  sheet.getColumn(2).width = 26;
  sheet.getColumn(3).width = 82;

  let row = 1;

  const title = sheet.getCell(row, 2);
  title.value = `Fee collection — ${workspace.scope.wholeSchool ? 'every class' : workspace.scope.name}`;
  title.font = { bold: true, size: 14, color: { argb: INK } };
  sheet.getRow(row).height = 26;
  row += 1;

  const subtitle = sheet.getCell(row, 2);
  subtitle.value = `${workspace.students.length} students · ${workspace.heads.length} fee heads · prepared ${workspace.today}`;
  subtitle.font = { size: 10, color: { argb: INK_SOFT } };
  row += 2;

  const swatch = (fill: string, label: string, detail: string) => {
    const mark = sheet.getCell(row, 1);
    mark.fill = solid(fill);
    mark.border = box(GRID);

    const name = sheet.getCell(row, 2);
    name.value = label;
    name.font = { bold: true, size: 10, color: { argb: INK } };
    name.alignment = { vertical: 'top' };

    const text = sheet.getCell(row, 3);
    text.value = detail;
    text.font = { size: 10, color: { argb: INK_SOFT } };
    text.alignment = { vertical: 'top', wrapText: true };

    sheet.getRow(row).height = 30;
    row += 1;
  };

  swatch(
    ENTRY_HEAD,
    'Type here',
    'The only columns you fill in: one “Paid” column per fee head, “Late Fee Paid”, and the ' +
      'payment columns. They are the yellow-edged cells. A blank means nothing was collected, ' +
      'and that row is skipped rather than refused.',
  );
  swatch(
    HEAD_BANDS[0].head,
    'Billed and Pending',
    'What the child was charged on that head, and what is still open today. These are a ' +
      'printout of the fee card so you can check a figure before you type — they are never read ' +
      'back, so editing them changes nothing.',
  );
  swatch(
    IDENTITY_HEAD,
    'Who the row is',
    'Admission No is how a row is matched to a child. Do not change it. Name and Class are there ' +
      'so the sheet can be read by a person.',
  );
  swatch(
    PAYMENT_HEAD,
    'How it arrived',
    `Mode and date are per child — one family pays cash at the window, the next hands over a ` +
      `cheque dated last week. They arrive filled in with ${MODE_LABELS[defaultMode(workspace)]} ` +
      `and ${workspace.today}; overtype the rows that differ. A blank falls back to those.`,
  );

  row += 1;

  const rules = [
    'You cannot collect more than a head has Pending. The upload says which row and quotes both figures.',
    'One row per child. The same admission number twice is refused, because it would be two receipts.',
    'A payment cannot be dated in the future. Dates may be written 2026-09-02 or 02/09/2026.',
    'Nothing is written until you have seen every row and its verdict on screen, and pressed Collect.',
    'Arrears from a previous year are not on this sheet. Those are taken at the counter.',
  ];

  const rulesTitle = sheet.getCell(row, 2);
  rulesTitle.value = 'Before you upload';
  rulesTitle.font = { bold: true, size: 11, color: { argb: INK } };
  row += 1;

  for (const rule of rules) {
    sheet.getCell(row, 2).value = '•';
    const text = sheet.getCell(row, 3);
    text.value = rule;
    text.font = { size: 10, color: { argb: INK_SOFT } };
    text.alignment = { vertical: 'top', wrapText: true };
    sheet.getRow(row).height = 24;
    row += 1;
  }

  row += 1;
  const columnsTitle = sheet.getCell(row, 2);
  columnsTitle.value = 'The columns, in order';
  columnsTitle.font = { bold: true, size: 11, color: { argb: INK } };
  row += 1;

  const list = sheet.getCell(row, 3);
  list.value = headers.join('  ·  ');
  list.font = { size: 9, color: { argb: INK_SOFT } };
  list.alignment = { vertical: 'top', wrapText: true };
  sheet.getRow(row).height = 60;
}

function solid(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function box(argb: string): ExcelJS.Borders {
  const side = { style: 'thin' as const, color: { argb } };
  return { top: side, left: side, bottom: side, right: side } as ExcelJS.Borders;
}
