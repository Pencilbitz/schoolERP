import 'server-only';

import ExcelJS from 'exceljs';

import { cellText } from '@/features/bulk-upload/workbook';
import {
  IDENTITY_HEADERS,
  MAX_INSTALMENT_AMOUNT,
  NA_CELL,
  TOTAL_HEADER,
  headerBands,
  isBillable,
  pricingHeaders,
  pricingRows,
  type PricingWorkspace,
} from './fee-pricing-sheet';

/**
 * The transport price list as a workbook a person can actually fill in.
 *
 * ── Why colour, and not just good header wording ───────────────────────────
 * The sheet is wide: five columns saying whose row this is, then one column
 * per instalment, then a total, then three hidden ids. Header text alone, at
 * 11px with no rules, does not stop a bursar typing into `Year Total` — and
 * `Year Total` is a printout, so that number is silently thrown away and the
 * stop stays unpriced. They find out in October, from a parent.
 *
 * So there is exactly one kind of cell you type into and it is the only kind
 * that looks like a form field: yellow fill, amber border, bold ink. Everything
 * else is grey and reads as paper. That is the whole design, and it is the
 * same one `bulk-collect-workbook` settled on for the same reason.
 *
 * ── Why the sheet arrives full ─────────────────────────────────────────────
 * Today's prices are already in the cells. A school correcting three figures
 * out of nine hundred must not have to retype the other eight hundred and
 * ninety-seven, and the reader recognises an untouched row and leaves it alone
 * rather than rewriting it — so a re-upload of last term's file is a no-op,
 * not nine hundred writes.
 *
 * ── The round trip is the constraint ───────────────────────────────────────
 * What this writes, `readPricingWorkbook` must hand back as a grid that
 * `readPricingGrid` recognises. So this file produces and consumes
 * `string[][]` and knows nothing about pricing rules; everything that judges a
 * row lives in `fee-pricing-sheet`, once.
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

/** Whose row this is. Slate — read it, never type in it. */
const IDENTITY_BAND = 'FF334155';
const IDENTITY_HEAD = 'FFE2E8F0';
const IDENTITY_CELL = 'FFF8FAFC';

/** One tone per fee schedule, cycled, so a plan's instalments read as a set. */
const SCHEDULE_BANDS = [
  { band: 'FF1D4ED8', head: 'FFDBEAFE' },
  { band: 'FF047857', head: 'FFD1FAE5' },
  { band: 'FF7C3AED', head: 'FFEDE9FE' },
  { band: 'FFB45309', head: 'FFFEF3C7' },
  { band: 'FFBE185D', head: 'FFFCE7F3' },
  { band: 'FF0E7490', head: 'FFCFFAFE' },
];

/** Every cell the school types into. One colour, everywhere, all sheet long. */
const ENTRY_CELL = 'FFFFFDF2';
const ENTRY_EDGE = 'FFD97706';

/** A cell this class is not billed in. Struck out of the form, visibly. */
const NA_CELL_FILL = 'FFF1F5F9';

/** The total, which is a printout like the identity columns. */
const TOTAL_HEAD = 'FFE2E8F0';
const TOTAL_CELL = 'FFF8FAFC';

const GRID = 'FFCBD5E1';

const SHEET = 'Transport Fee';
const GUIDE = 'Instructions';

/** Rows Excel offers below the list, for a stop added after the download. */
const SPARE_ROWS = 30;

export const PRICING_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

export async function buildPricingWorkbook(workspace: PricingWorkspace): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  const headers = pricingHeaders(workspace.installments);
  const bands = headerBands(workspace.installments);
  const rows = pricingRows(workspace);

  const firstEntry = IDENTITY_HEADERS.length;
  const lastEntry = firstEntry + workspace.installments.length - 1;
  const totalColumn = lastEntry + 2; // 1-based
  const firstKeyColumn = totalColumn + 1;

  const sheet = workbook.addWorksheet(SHEET, {
    /*
     * Both splits. The two header rows stay put while a bursar scrolls two
     * thousand rows, and the five identity columns stay put while they scroll
     * right past a dozen instalments — without which nobody can tell whose row
     * they are typing into, which is the single most expensive mistake this
     * sheet can invite.
     */
    views: [{ state: 'frozen', xSplit: IDENTITY_HEADERS.length, ySplit: 2 }],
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
    cell.fill = solid(bandColour(band, workspace));
    cell.border = box('FFFFFFFF');
  }

  /* ---- Row 2: the column headings --------------------------------------- */
  headers.forEach((label, index) => {
    const column = index + 1;
    const entry = index >= firstEntry && index <= lastEntry;
    const isKey = index >= firstKeyColumn - 1;
    const isTotal = column === totalColumn;

    const cell = sheet.getCell(2, column);
    cell.value = label;
    cell.font = { bold: true, size: 10, color: { argb: entry ? INK : INK_SOFT } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = solid(
      entry
        ? scheduleTone(index - firstEntry, workspace).head
        : isTotal
          ? TOTAL_HEAD
          : IDENTITY_HEAD,
    );
    cell.border = box(entry ? ENTRY_EDGE : GRID);

    const note = noteFor(label, entry, isTotal, isKey, workspace);
    if (note) cell.note = note;

    const sheetColumn = sheet.getColumn(column);
    sheetColumn.width = widthFor(label, entry, isKey);
    if (entry || isTotal) sheetColumn.numFmt = '#,##0';
    /*
     * The ids are hidden, not deleted. Hidden, a school never sees them and so
     * never "tidies" them away; present, a renamed route or stop still lands on
     * the right row. `readPricingGrid` falls back to names when they are gone,
     * so a file rebuilt by hand still works — this just makes the common path
     * exact. Text format, or Excel eats a uuid's shape.
     */
    if (isKey) {
      sheetColumn.hidden = true;
      sheetColumn.numFmt = '@';
    }
  });

  /* ---- The rows ---------------------------------------------------------- */
  rows.forEach((values, rowIndex) => {
    const row = sheet.getRow(rowIndex + 3);
    row.height = 17;

    values.forEach((value, index) => {
      const cell = row.getCell(index + 1);
      const entry = index >= firstEntry && index <= lastEntry;
      const isKey = index >= firstKeyColumn - 1;
      const isTotal = index + 1 === totalColumn;
      const na = entry && value === NA_CELL;

      if (value !== '') cell.value = value;

      cell.font = {
        size: 10,
        bold: entry && !na,
        color: { argb: entry && !na ? INK : INK_SOFT },
      };
      cell.fill = solid(
        na ? NA_CELL_FILL : entry ? ENTRY_CELL : isTotal ? TOTAL_CELL : IDENTITY_CELL,
      );
      cell.border = box(entry && !na ? ENTRY_EDGE : GRID);
      cell.alignment = {
        vertical: 'middle',
        horizontal: entry || isTotal || index === 3 ? 'right' : 'left',
      };
      if (na) {
        // Struck through as well as greyed: at a glance down a column of
        // numbers, colour alone is what a colour-blind reader does not get.
        cell.font = { size: 9, italic: true, strike: true, color: { argb: INK_SOFT } };
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
      }
      if (isKey) cell.font = { size: 8, color: { argb: INK_SOFT } };
    });
  });

  /* ---- Room for a stop the list did not have ---------------------------- */
  const lastRow = rows.length + 2 + SPARE_ROWS;
  for (let rowNumber = rows.length + 3; rowNumber <= lastRow; rowNumber += 1) {
    headers.forEach((_label, index) => {
      const entry = index >= firstEntry && index <= lastEntry;
      const isTotal = index + 1 === totalColumn;
      const cell = sheet.getCell(rowNumber, index + 1);
      cell.fill = solid(entry ? ENTRY_CELL : isTotal ? TOTAL_CELL : IDENTITY_CELL);
      cell.border = box(entry ? ENTRY_EDGE : GRID);
    });
  }

  applyValidation(sheet, firstEntry, lastEntry, lastRow);

  sheet.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: totalColumn },
  };

  addGuide(workbook, workspace, rows.length);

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
export async function readPricingWorkbook(
  buffer: Buffer,
): Promise<{ grid: string[][]; fatal: string | null }> {
  const workbook = new ExcelJS.Workbook();

  try {
    await workbook.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    return {
      grid: [],
      fatal: 'That file could not be opened as an Excel workbook. Save it as .xlsx and try again.',
    };
  }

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

function scheduleTone(entryOffset: number, workspace: PricingWorkspace) {
  const inst = workspace.installments[entryOffset];
  const order = [...new Set(workspace.installments.map((i) => i.scheduleId))];
  const index = inst ? Math.max(order.indexOf(inst.scheduleId), 0) : 0;
  return SCHEDULE_BANDS[index % SCHEDULE_BANDS.length];
}

function bandColour(
  band: ReturnType<typeof headerBands>[number],
  workspace: PricingWorkspace,
): string {
  if (band.kind === 'entry') {
    return scheduleTone(band.from - IDENTITY_HEADERS.length, workspace).band;
  }
  return IDENTITY_BAND;
}

function widthFor(label: string, entry: boolean, isKey: boolean): number {
  if (isKey) return 12;
  if (label === 'Route') return 22;
  if (label === 'Stop') return 26;
  if (label === 'Class') return 14;
  if (label === 'Stop No') return 9;
  if (label === 'Route Code') return 12;
  if (entry) return 13;
  return Math.min(18, Math.max(11, label.length * 0.75 + 3));
}

function noteFor(
  label: string,
  entry: boolean,
  isTotal: boolean,
  isKey: boolean,
  workspace: PricingWorkspace,
): string | undefined {
  if (entry) {
    const inst = workspace.installments.find((i) => i.name === label);
    return (
      `What a child in this class pays for this stop in ${label}` +
      (inst ? ` (${inst.scheduleName})` : '') +
      `. Whole rupees. ${NA_CELL} means this class is not billed in this instalment — leave it alone.`
    );
  }
  if (isTotal) return 'The row added up. Reading only — typing here changes nothing.';
  if (isKey) return 'How a row is matched back. Do not edit or delete these columns.';
  if (label === 'Stop') return 'A child is billed for the stop they board at. Do not rename it here.';
  if (label === 'Class') return 'Only classes with transport instalments mapped in Fee Settings appear.';
  if (label === 'Route') return 'Which run this stop is on. Reading only.';
  return undefined;
}

/**
 * The one guard Excel itself can apply.
 *
 * A whole-number range on the entry columns, as a *warning* rather than a
 * refusal: the upload judges this properly and says which row and why, whereas
 * an Excel dialog that will not let a clerk paste a column is how a file gets
 * rebuilt by hand. `allowBlank` because a blank is a real answer here — it
 * means the class pays nothing in that instalment.
 */
function applyValidation(
  sheet: ExcelJS.Worksheet,
  firstEntry: number,
  lastEntry: number,
  lastRow: number,
) {
  for (let index = firstEntry; index <= lastEntry; index += 1) {
    const column = index + 1;
    for (let row = 3; row <= lastRow; row += 1) {
      const cell = sheet.getCell(row, column);
      // Never on an NA cell: Excel would then nag about the word we put there.
      if (cell.value === NA_CELL) continue;
      cell.dataValidation = {
        type: 'decimal',
        operator: 'between',
        allowBlank: true,
        formulae: [0, MAX_INSTALMENT_AMOUNT],
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: 'Transport fee',
        error: `An amount between 0 and ${MAX_INSTALMENT_AMOUNT.toLocaleString('en-IN')}, in whole rupees.`,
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
function addGuide(workbook: ExcelJS.Workbook, workspace: PricingWorkspace, rowCount: number) {
  const sheet = workbook.addWorksheet(GUIDE, {
    pageSetup: { orientation: 'portrait', fitToPage: true },
  });

  sheet.getColumn(1).width = 4;
  sheet.getColumn(2).width = 26;
  sheet.getColumn(3).width = 82;

  let row = 1;

  const title = sheet.getCell(row, 2);
  title.value = `Transport fee — every route, ${workspace.schoolName}`;
  title.font = { bold: true, size: 14, color: { argb: INK } };
  sheet.getRow(row).height = 26;
  row += 1;

  const subtitle = sheet.getCell(row, 2);
  subtitle.value =
    `${workspace.routes.length} routes · ${workspace.stops.length} stops · ` +
    `${workspace.classes.length} classes · ${workspace.installments.length} instalments · ` +
    `${rowCount.toLocaleString('en-IN')} rows · prepared ${workspace.today}`;
  subtitle.font = { size: 10, color: { argb: INK_SOFT } };
  row += 2;

  const swatch = (fill: string, edge: string, label: string, detail: string) => {
    const mark = sheet.getCell(row, 1);
    mark.fill = solid(fill);
    mark.border = box(edge);

    const name = sheet.getCell(row, 2);
    name.value = label;
    name.font = { bold: true, size: 10, color: { argb: INK } };
    name.alignment = { vertical: 'top' };

    const text = sheet.getCell(row, 3);
    text.value = detail;
    text.font = { size: 10, color: { argb: INK_SOFT } };
    text.alignment = { vertical: 'top', wrapText: true };

    sheet.getRow(row).height = 34;
    row += 1;
  };

  swatch(
    ENTRY_CELL,
    ENTRY_EDGE,
    'Type here',
    'The amber-edged instalment columns are the only cells you fill in. One number per class, ' +
      'per instalment, per stop, in whole rupees. They arrive holding today’s prices — change ' +
      'the ones that are wrong and leave the rest alone.',
  );
  swatch(
    NA_CELL_FILL,
    GRID,
    `${NA_CELL} — not billed`,
    'This class is not charged transport in that instalment, so there is nothing to price. It is ' +
      'decided in Fee Settings → Instalments per class, not here. Typing a number over ' +
      `${NA_CELL} is refused on upload rather than ignored.`,
  );
  swatch(
    IDENTITY_HEAD,
    GRID,
    'Whose row this is',
    'Route, Stop and Class say which price you are typing. Reading only. Three further ID ' +
      'columns are hidden past the total — they are how a row is matched back after a rename, ' +
      'so do not delete or unhide them.',
  );
  swatch(
    TOTAL_HEAD,
    GRID,
    TOTAL_HEADER,
    'The row added up, for the year. A printout so you can check a figure as you type — it is ' +
      'never read back, so editing it changes nothing.',
  );

  row += 1;

  const rules = [
    'One row per stop and class. The same pair twice is refused, because it would be two prices for one cell.',
    'Amounts are whole rupees and cannot be negative. ₹ signs and thousands commas are fine.',
    `Nothing over ${MAX_INSTALMENT_AMOUNT.toLocaleString('en-IN')} per instalment — that ceiling is there to catch a phone number pasted into a fee column.`,
    'A blank instalment means that class pays nothing in it. A row left exactly as downloaded is reported as unchanged and not rewritten.',
    'Nothing is saved until you have seen every row and its verdict on screen and pressed Apply.',
    'Add a class or an instalment in Fee Settings first — this sheet can only price what is mapped there.',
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
  const mapTitle = sheet.getCell(row, 2);
  mapTitle.value = 'Which classes pay in which instalment';
  mapTitle.font = { bold: true, size: 11, color: { argb: INK } };
  row += 1;

  /*
   * The mapping restated in words, because the NA cells only say where it is
   * false. A bursar who expects Grade 5 in Quarter 3 and does not find it needs
   * to be told where that decision lives, on the sheet, not in a support call.
   */
  for (const cls of workspace.classes) {
    const billed = workspace.installments
      .filter((inst) => isBillable(workspace, cls, inst))
      .map((inst) => inst.name);

    sheet.getCell(row, 2).value = cls.name;
    sheet.getCell(row, 2).font = { size: 10, bold: true, color: { argb: INK } };

    const text = sheet.getCell(row, 3);
    text.value = billed.length > 0 ? billed.join(' · ') : 'Not billed in any instalment.';
    text.font = { size: 10, color: { argb: INK_SOFT } };
    text.alignment = { vertical: 'top', wrapText: true };
    row += 1;
  }
}

function solid(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } };
}

function box(argb: string): ExcelJS.Borders {
  const side = { style: 'thin' as const, color: { argb } };
  return { top: side, left: side, bottom: side, right: side } as ExcelJS.Borders;
}
