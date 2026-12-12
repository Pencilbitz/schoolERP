import 'server-only';

import ExcelJS from 'exceljs';

import { cellText } from '@/features/bulk-upload/workbook';
import {
  ENTRY_HEADERS,
  IDENTITY_HEADERS,
  MAX_ASSIGN_ROWS,
  RIDES_NOTHING,
  SAME_AS_PICKUP,
  assignHeaders,
  assignRows,
  instalmentOptions,
  scheduleOptions,
  stopOptions,
  type AssignWorkspace,
} from '@/features/transport/assign-sheet';

/**
 * The assignment sheet as a workbook a person can actually fill in.
 *
 * ── Why every decision is a dropdown ───────────────────────────────────────
 * The importer this replaces asked a clerk to TYPE a stop name. Every failure
 * it produced was a spelling: "Kumaran Nagar" against "Kumarannagar", a route
 * code with a space in it, an instalment named from memory. Those rows came
 * back as errors, the clerk retyped them the same way, and the second attempt
 * failed identically — which is how a bulk feature ends up being used once.
 *
 * So the four configuration columns are Excel list validations built from this
 * school's own routes, stops, schedules and instalments at the moment of
 * download, sourced from a hidden `Lists` sheet because an inline list dies
 * past 255 characters and a real school is well past it. A cell off its list
 * is refused by Excel as it is typed, and refused again by the reader, and the
 * second refusal is the one that matters: a school may still rebuild the file
 * by hand and nothing here trusts the validation to have held.
 *
 * ── Why colour, and only one colour ────────────────────────────────────────
 * There is exactly one kind of cell you type into and it is the only kind that
 * looks like a form field: yellow fill, amber border, bold ink. The five
 * identity columns are grey and read as paper. This is the same design
 * `fee-pricing-workbook` settled on, for the same reason — header wording
 * alone does not stop somebody typing into a printout.
 *
 * ── Why the sheet arrives full ─────────────────────────────────────────────
 * Every child in scope is already on it, holding the service they ride today.
 * A school moving eleven children out of six hundred changes eleven rows, and
 * the reader recognises the other five hundred and eighty-nine as unchanged
 * and leaves them alone — so re-uploading last term's file is a no-op, not six
 * hundred writes.
 *
 * ── The round trip is the constraint ───────────────────────────────────────
 * What this writes, `readAssignWorkbook` must hand back as a grid that
 * `readAssignGrid` recognises. So this file produces and consumes `string[][]`
 * and knows nothing about assignment rules; everything that judges a row lives
 * in `assign-sheet`, once.
 */

/* -------------------------------------------------------------------------- */
/* The palette                                                                */
/* -------------------------------------------------------------------------- */

const INK = 'FF1F2937';
const INK_SOFT = 'FF6B7280';

/** Whose row this is. Slate — read it, never type in it. */
const IDENTITY_BAND = 'FF334155';
const IDENTITY_HEAD = 'FFE2E8F0';
const IDENTITY_CELL = 'FFF8FAFC';

/** The decisions. One band, because they are one act. */
const ENTRY_BAND = 'FF1D4ED8';
const ENTRY_HEAD = 'FFDBEAFE';
const ENTRY_CELL = 'FFFFFDF2';
const ENTRY_EDGE = 'FFD97706';

/** A child who rides nothing today, so the eye can find the empty seats. */
const UNASSIGNED_CELL = 'FFFEF9C3';

const GRID = 'FFCBD5E1';

const SHEET = 'Transport Assignment';
const LISTS = 'Lists';
const GUIDE = 'Instructions';

/** Rows Excel offers below the roll, for a child admitted after the download. */
const SPARE_ROWS = 25;

export const ASSIGN_XLSX =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/* -------------------------------------------------------------------------- */
/* Writing                                                                    */
/* -------------------------------------------------------------------------- */

export async function buildAssignWorkbook(workspace: AssignWorkspace): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  const headers = assignHeaders();
  const rows = assignRows(workspace);

  const firstEntry = IDENTITY_HEADERS.length;
  const lastEntry = firstEntry + ENTRY_HEADERS.length - 1;
  const firstKey = lastEntry + 1;

  const sheet = workbook.addWorksheet(SHEET, {
    /*
     * Both splits. The heading rows stay put down six hundred children, and
     * the five identity columns stay put while somebody scrolls right to the
     * date — without which nobody can tell whose row they are choosing a bus
     * for, which is the single most expensive mistake this sheet can invite.
     */
    views: [{ state: 'frozen', xSplit: IDENTITY_HEADERS.length, ySplit: 2 }],
    pageSetup: { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
  });

  /* ---- The list sheet the dropdowns read from --------------------------- */

  const lists = addLists(workbook, workspace);

  /* ---- Row 1: the two bands --------------------------------------------- */

  sheet.getRow(1).height = 22;
  sheet.getRow(2).height = 32;

  banner(sheet, 1, IDENTITY_HEADERS.length, 'Who this row is · reading only', IDENTITY_BAND);
  banner(
    sheet,
    firstEntry + 1,
    lastEntry + 1,
    'The service · choose from the list in each cell',
    ENTRY_BAND,
  );

  /* ---- Row 2: the column headings ---------------------------------------- */

  headers.forEach((label, index) => {
    const column = index + 1;
    const entry = index >= firstEntry && index <= lastEntry;
    const isKey = index >= firstKey;

    const cell = sheet.getCell(2, column);
    cell.value = label;
    cell.font = { bold: true, size: 10, color: { argb: entry ? INK : INK_SOFT } };
    cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    cell.fill = solid(entry ? ENTRY_HEAD : IDENTITY_HEAD);
    cell.border = box(entry ? ENTRY_EDGE : GRID);

    const note = noteFor(label);
    if (note) cell.note = note;

    const sheetColumn = sheet.getColumn(column);
    sheetColumn.width = widthFor(label);
    /*
     * The id is hidden, not deleted. Hidden, a school never sees it and so
     * never "tidies" it away; present, a child renamed between download and
     * upload still lands on the right row. `readAssignGrid` falls back to the
     * admission number when it is gone, so a file rebuilt by hand still works.
     * Text format, or Excel eats a uuid's shape.
     */
    if (isKey) {
      sheetColumn.hidden = true;
      sheetColumn.numFmt = '@';
    }
    if (label === 'Effective From') sheetColumn.numFmt = 'yyyy-mm-dd';
  });

  /* ---- The children ------------------------------------------------------ */

  rows.forEach((values, rowIndex) => {
    const row = sheet.getRow(rowIndex + 3);
    row.height = 17;
    const unassigned = values[IDENTITY_HEADERS.length - 1] === RIDES_NOTHING;

    values.forEach((value, index) => {
      const cell = row.getCell(index + 1);
      const entry = index >= firstEntry && index <= lastEntry;
      const isKey = index >= firstKey;

      if (value !== '') cell.value = value;

      cell.font = { size: 10, bold: entry, color: { argb: entry ? INK : INK_SOFT } };
      cell.fill = solid(
        entry ? ENTRY_CELL : unassigned && index === IDENTITY_HEADERS.length - 1
          ? UNASSIGNED_CELL
          : IDENTITY_CELL,
      );
      cell.border = box(entry ? ENTRY_EDGE : GRID);
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
      if (isKey) cell.font = { size: 8, color: { argb: INK_SOFT } };
    });
  });

  /* ---- Room for a child the roll did not have ---------------------------- */

  const lastRow = rows.length + 2 + SPARE_ROWS;
  for (let rowNumber = rows.length + 3; rowNumber <= lastRow; rowNumber += 1) {
    headers.forEach((_label, index) => {
      const entry = index >= firstEntry && index <= lastEntry;
      const cell = sheet.getCell(rowNumber, index + 1);
      cell.fill = solid(entry ? ENTRY_CELL : IDENTITY_CELL);
      cell.border = box(entry ? ENTRY_EDGE : GRID);
    });
  }

  applyValidation(sheet, lists, firstEntry, lastRow);

  sheet.autoFilter = {
    from: { row: 2, column: 1 },
    to: { row: 2, column: lastEntry + 1 },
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
 * pasted these columns into a fresh sheet has a file with one header row and
 * no band above it, and that file is still theirs.
 *
 * Blank rows are kept rather than dropped, so the row numbers a clerk is shown
 * are the row numbers Excel shows them.
 */
export async function readAssignWorkbook(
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
    workbook.worksheets.find((candidate) => candidate.name !== GUIDE && candidate.name !== LISTS) ??
    workbook.worksheets[0];

  if (!sheet) return { grid: [], fatal: 'That workbook has no sheets in it.' };

  const grid: string[][] = [];
  const width = Math.max(sheet.columnCount, 1);

  sheet.eachRow({ includeEmpty: true }, (row, rowNumber) => {
    const cells: string[] = [];
    for (let column = 1; column <= width; column += 1) {
      cells.push(cellText(row.getCell(column).value));
    }
    grid[rowNumber - 1] = cells;
  });

  for (let index = 0; index < grid.length; index += 1) {
    if (!grid[index]) grid[index] = [];
  }

  return { grid, fatal: null };
}

/* -------------------------------------------------------------------------- */
/* Furniture                                                                  */
/* -------------------------------------------------------------------------- */

interface ListRanges {
  stops: string;
  drops: string;
  schedules: string;
  instalments: string;
}

/**
 * The dropdown sources, on their own sheet.
 *
 * Not inline. Excel refuses a list formula past 255 characters, and a school
 * with ten routes of fifteen stops blows through that in the first three —
 * which fails as a workbook that opens with no dropdowns at all rather than as
 * an error anybody sees. Hidden, because it is machinery, and `veryHidden`
 * would stop a school unhiding it to check what we offered them.
 */
function addLists(workbook: ExcelJS.Workbook, workspace: AssignWorkspace): ListRanges {
  const sheet = workbook.addWorksheet(LISTS, { state: 'hidden' });

  const stops = stopOptions(workspace);
  const columns: { header: string; values: string[] }[] = [
    { header: 'Stops', values: stops },
    { header: 'Drop stops', values: [SAME_AS_PICKUP, ...stops] },
    { header: 'Fee schedules', values: scheduleOptions(workspace) },
    { header: 'Instalments', values: instalmentOptions(workspace) },
  ];

  columns.forEach((column, index) => {
    sheet.getColumn(index + 1).width = 40;
    const head = sheet.getCell(1, index + 1);
    head.value = column.header;
    head.font = { bold: true, size: 10, color: { argb: INK_SOFT } };
    column.values.forEach((value, rowIndex) => {
      sheet.getCell(rowIndex + 2, index + 1).value = value;
    });
  });

  /*
   * A list range must not be empty — Excel treats `A2:A1` as a broken
   * reference and drops the validation. A school with no fee schedules mapped
   * still gets a sheet; that column simply offers nothing, and the reader
   * accepts a blank there because an instalment is optional.
   */
  const range = (letter: string, count: number) =>
    `${LISTS}!$${letter}$2:$${letter}$${Math.max(count, 1) + 1}`;

  return {
    stops: range('A', columns[0].values.length),
    drops: range('B', columns[1].values.length),
    schedules: range('C', columns[2].values.length),
    instalments: range('D', columns[3].values.length),
  };
}

/**
 * The guards Excel itself can apply.
 *
 * Lists are `errorStyle: 'warning'` and not a refusal, deliberately: a clerk
 * who pastes a column of six hundred stops from another sheet must not be
 * stopped dead by six hundred dialogs, and the upload judges the same cells
 * properly and says which row and why. The date is the same bargain — a
 * warning, and then a real reading on the way in.
 *
 * Bounded by the roll plus its spare rows rather than by the upload cap. Five
 * thousand rows of validation on a sheet with two hundred children is twenty
 * five thousand dead cells that Excel carries, redraws and saves — and every
 * reader of the file then walks them. A row pasted below the last one inherits
 * its validation from the paste anyway.
 */
function applyValidation(
  sheet: ExcelJS.Worksheet,
  lists: ListRanges,
  firstEntry: number,
  lastRow: number,
) {
  const columns: { offset: number; formula: string; title: string; error: string }[] = [
    {
      offset: 0,
      formula: lists.stops,
      title: 'Pick-up stop',
      error: 'Choose a stop from the list. Leave it blank if this child is not picked up.',
    },
    {
      offset: 1,
      formula: lists.drops,
      title: 'Drop stop',
      error: `Choose a stop from the list, or “${SAME_AS_PICKUP}”. Leave it blank if this child is not dropped.`,
    },
    {
      offset: 2,
      formula: lists.schedules,
      title: 'Fee schedule',
      error: 'Choose one of the school’s fee schedules, or leave it blank.',
    },
    {
      offset: 3,
      formula: lists.instalments,
      title: 'Charge from',
      error:
        'Choose the instalment the fare starts at. Blank means the first instalment still open on the effective date.',
    },
  ];

  for (const column of columns) {
    for (let row = 3; row <= lastRow; row += 1) {
      sheet.getCell(row, firstEntry + column.offset + 1).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: [column.formula],
        showErrorMessage: true,
        errorStyle: 'warning',
        errorTitle: column.title,
        error: column.error,
      };
    }
  }

  for (let row = 3; row <= lastRow; row += 1) {
    sheet.getCell(row, firstEntry + 5).dataValidation = {
      type: 'date',
      operator: 'between',
      allowBlank: true,
      formulae: [new Date(Date.UTC(2000, 0, 1)), new Date(Date.UTC(2100, 11, 31))],
      showErrorMessage: true,
      errorStyle: 'warning',
      errorTitle: 'Effective from',
      error: 'The first day this child rides, as YYYY-MM-DD. Blank means today.',
    };
  }
}

function banner(
  sheet: ExcelJS.Worksheet,
  from: number,
  to: number,
  label: string,
  colour: string,
) {
  if (to > from) sheet.mergeCells(1, from, 1, to);
  const cell = sheet.getCell(1, from);
  cell.value = label;
  cell.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
  cell.alignment = { vertical: 'middle', horizontal: 'center' };
  cell.fill = solid(colour);
  cell.border = box('FFFFFFFF');
}

function widthFor(label: string): number {
  if (label === 'Student ID') return 12;
  if (label === 'Student Name') return 26;
  if (label === 'Rides Today') return 34;
  if (label === 'Pick-up Stop' || label === 'Drop Stop') return 30;
  if (label === 'Charge From') return 28;
  if (label === 'Fee Schedule') return 20;
  if (label === 'Effective From') return 16;
  if (label === 'Admission No') return 16;
  return 14;
}

function noteFor(label: string): string | undefined {
  switch (label) {
    case 'Admission No':
      return 'How a row is matched to a child if the hidden id is gone. Reading only.';
    case 'Rides Today':
      return 'The service this child rides right now. Reading only — change it in the blue columns.';
    case 'Pick-up Stop':
      return 'Where this child boards in the morning. The fare is billed against this stop. Blank means they are not picked up.';
    case 'Drop Stop':
      return `Where this child gets off in the afternoon. “${SAME_AS_PICKUP}” is the usual answer. Blank means they are not dropped.`;
    case 'Fee Schedule':
      return 'Which fee schedule the fare is charged against. Blank leaves it to the effective date.';
    case 'Charge From':
      return 'The instalment the fare starts at. Blank means the first instalment still open on the effective date.';
    case 'Effective From':
      return 'The first day this child rides. Blank means today. A change closes the current service on this day, so the two runs of instalments meet without overlapping.';
    case 'Student ID':
      return 'How a row is matched back. Do not edit or delete this column.';
    default:
      return undefined;
  }
}

/**
 * The key, as a sheet rather than a note.
 *
 * Written in the same colours as the sheet it explains, because the whole
 * point is that a person can match a swatch to a column without reading a word.
 */
function addGuide(workbook: ExcelJS.Workbook, workspace: AssignWorkspace, rowCount: number) {
  const sheet = workbook.addWorksheet(GUIDE, {
    pageSetup: { orientation: 'portrait', fitToPage: true },
  });

  sheet.getColumn(1).width = 4;
  sheet.getColumn(2).width = 26;
  sheet.getColumn(3).width = 82;

  let row = 1;

  const title = sheet.getCell(row, 2);
  title.value = `Transport service — ${workspace.scopeLabel}, ${workspace.schoolName}`;
  title.font = { bold: true, size: 14, color: { argb: INK } };
  sheet.getRow(row).height = 26;
  row += 1;

  const subtitle = sheet.getCell(row, 2);
  subtitle.value =
    `${rowCount.toLocaleString('en-IN')} children · ${workspace.routes.length} routes · ` +
    `${workspace.stops.length} stops · ${workspace.schedules.length} fee schedules · ` +
    `prepared ${workspace.today}`;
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

    sheet.getRow(row).height = 40;
    row += 1;
  };

  swatch(
    ENTRY_CELL,
    ENTRY_EDGE,
    'Choose here',
    'The five amber-edged columns are the only cells you fill in, and four of them are ' +
      'dropdowns built from this school’s own routes, stops and fee schedules — click the cell ' +
      'and pick. They arrive holding the service each child rides today; change the ones that ' +
      'are moving and leave the rest alone.',
  );
  swatch(
    IDENTITY_CELL,
    GRID,
    'Who this row is',
    'Admission number, name, class, section and the service they ride today. Reading only. A ' +
      'hidden Student ID column past the date is how a row is matched back after a rename — do ' +
      'not delete or unhide it.',
  );
  swatch(
    UNASSIGNED_CELL,
    GRID,
    RIDES_NOTHING,
    'This child is on no bus at all today. Filter the Rides Today column by this to see every ' +
      'child still waiting for a seat.',
  );

  row += 1;

  const rules = [
    'One row per child. The same child twice is refused, because it would be two services for one seat.',
    `A blank pick-up AND a blank drop means "leave this child exactly as they are" — it never ends a service. Ending a ride is done on the child's own screen, where the fee effect is shown.`,
    `Pick-up and drop are usually the same place: choose the stop in Pick-up Stop and "${SAME_AS_PICKUP}" in Drop Stop.`,
    'The fare is billed against the PICK-UP stop. A child dropped somewhere else is accepted, and the preview says so.',
    'Effective From is the first day of the new service. For a child who already rides, their current service is closed on that day, so the two runs of instalments meet without overlapping.',
    'Nothing is saved until you have seen every row and its verdict on screen and pressed Apply.',
    `At most ${MAX_ASSIGN_ROWS.toLocaleString('en-IN')} rows in one upload. Download by class if the roll is larger.`,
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
    sheet.getRow(row).height = 26;
    row += 1;
  }

  row += 1;
  const routesTitle = sheet.getCell(row, 2);
  routesTitle.value = 'The stops you can choose from';
  routesTitle.font = { bold: true, size: 11, color: { argb: INK } };
  row += 1;

  /*
   * The routes restated in words. A clerk who cannot find a stop in the
   * dropdown needs to be told, on the sheet, that it is not there because it
   * is inactive or unbuilt — not to conclude the file is broken.
   */
  for (const route of workspace.routes) {
    const stops = workspace.stops
      .filter((stop) => stop.routeId === route.id)
      .sort((a, b) => a.sequenceNo - b.sequenceNo);

    sheet.getCell(row, 2).value = route.code?.trim()
      ? `${route.name} (${route.code.trim()})`
      : route.name;
    sheet.getCell(row, 2).font = { size: 10, bold: true, color: { argb: INK } };

    const text = sheet.getCell(row, 3);
    text.value =
      stops.length > 0 ? stops.map((stop) => stop.name).join(' · ') : 'No stops on this route yet.';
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
