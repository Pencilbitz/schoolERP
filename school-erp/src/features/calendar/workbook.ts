import 'server-only';

import ExcelJS from 'exceljs';

import { cellText } from '@/features/bulk-upload/workbook';
import { COLOR_SWATCHES, EVENT_TYPES, RECURRENCE_OPTIONS } from '@/features/calendar/constants';
import { DAY_KIND_OPTIONS, TEMPLATE_HEADERS, type ImportLookups } from '@/features/calendar/import';

/**
 * The calendar template, and the reader that takes it back.
 *
 * ── Why a workbook and not a CSV ────────────────────────────────────────────
 * Three of the eleven columns are closed lists — the type, whether the school
 * shuts, how it repeats — and two more are names that must match rows this
 * school actually has. A CSV can only ask for those in prose, so the school
 * types "Sport", "Y", "every monday" and "Grade I", and finds out eleven
 * columns later that none of the four were understood. A workbook can put the
 * list IN the cell, and a dropdown cannot be misspelled.
 *
 * The reader is deliberately dumb by comparison: it turns any sheet into a grid
 * of strings and hands it to `import.ts`, which is the one place that knows
 * what a calendar row means. A `.csv` never reaches here at all — the browser
 * parses it with `lib/csv` and calls the same reader — so the two file formats
 * cannot drift into two sets of rules.
 */

type Header = (typeof TEMPLATE_HEADERS)[number];

/** Emerald, the app's own brand ink: the columns a school must fill. */
const REQUIRED_FILL = 'FF047857';
/** Slate: the columns with sensible blanks. */
const OPTIONAL_FILL = 'FF334155';
const HEADER_INK = 'FFFFFFFF';
const EXAMPLE_FILL = 'FFF0FDF4';
const EXAMPLE_INK = 'FF4B5563';
const GRID_LINE = 'FFE2E8F0';
const SPARE_ROWS = 150;

/**
 * Excel's inline list is capped at 255 characters and cannot hold a comma. A
 * school's class list passes both tests most of the time; when it does not, the
 * dropdown points at the Reference sheet instead (see `listSource`).
 */
const MAX_INLINE_LIST = 250;

/** The columns a school must fill in. The rest have sensible blanks. */
const REQUIRED = new Set<Header>(['Event', 'Type', 'From']);

const WIDTHS: Record<Header, number> = {
  Event: 30,
  Type: 18,
  From: 13,
  To: 13,
  'Leave / working day': 20,
  Colour: 12,
  Repeats: 17,
  'Repeat until': 14,
  Classes: 30,
  Departments: 24,
  Notes: 40,
};

/** The header's comment: the full explanation, for anyone who hovers. */
const NOTES: Record<Header, string> = {
  Event: 'What the day is called. Appears on the calendar and in the portals.',
  Type: 'Pick from the list. The type sets the colour and suggests Leave or Working day.',
  From: 'dd/mm/yyyy. The first (or only) day.',
  To: 'dd/mm/yyyy. The last day of a date range. Leave blank for a single-day event.',
  'Leave / working day':
    'Leave closes the school (or only the classes named in Classes). Working day keeps it '
    + 'open. Blank uses what the type suggests. Leave and a working-day event cannot share a '
    + 'day for the same classes — whichever comes second is refused.',
  Colour: 'Pick a colour name, or type a hex like #22c55e. Blank uses the type’s colour.',
  Repeats: 'Every week, Every month or Every year. Blank means it happens once.',
  'Repeat until': 'dd/mm/yyyy. Required when Repeats is set — the last date to generate.',
  Classes:
    'Blank for the whole school. Pick a class from the list, or type several separated '
    + 'by semicolons: Class 1; Class 2. On a Leave row, the classes that are off. The '
    + 'Reference sheet lists this year’s classes.',
  Departments:
    'Blank for the whole school. Pick a department, or type several separated by semicolons.',
  Notes: 'Anything else. Shown under the event name.',
};

/**
 * The yellow tip Excel shows when a cell is selected. Title at most 32
 * characters and body at most 255 — Excel refuses to open a file with longer.
 */
const PROMPTS: Record<Header, [title: string, body: string]> = {
  Event: ['Event name', 'Up to 80 characters. e.g. Annual Sports Day'],
  Type: ['Type', 'Pick from the list.'],
  From: ['From (dd/mm/yyyy)', 'The first day, e.g. 20/10/2026.'],
  To: ['To (dd/mm/yyyy)', 'The last day of a date range. Blank for one day.'],
  'Leave / working day': [
    'Leave or working day',
    'Leave = closed (whole school, or the classes named). Working day = open. Leave and a working-day event cannot share a day for the same classes.',
  ],
  Colour: ['Colour', 'Pick a colour, or type a hex like #22c55e. Blank uses the type’s colour.'],
  Repeats: ['Repeats', 'Blank or "Does not repeat" for a one-off.'],
  'Repeat until': ['Repeat until (dd/mm/yyyy)', 'Needed when the event repeats.'],
  Classes: [
    'Classes',
    'Blank = whole school. Pick one, or type several with ; between them. On a Leave row: the classes that are off.',
  ],
  Departments: [
    'Departments',
    'Blank = whole school. Pick one, or type several with ; between them.',
  ],
  Notes: ['Notes', 'Up to 300 characters.'],
};

/** dd/mm/yyyy of the next `day`/`month` from today, so the examples are never in the past. */
function upcoming(month: number, day: number, plusDays = 0): string {
  const today = new Date();
  const date = new Date(today.getFullYear(), month - 1, day);
  if (date < new Date(today.getFullYear(), today.getMonth(), today.getDate())) {
    date.setFullYear(date.getFullYear() + 1);
  }
  date.setDate(date.getDate() + plusDays);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
}

export async function buildCalendarTemplate(
  lookups: ImportLookups,
  sessionName: string | null,
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'SchoolRadar';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Calendar', {
    views: [{ state: 'frozen', ySplit: 1 }],
    properties: { tabColor: { argb: REQUIRED_FILL } },
  });

  /*
   * The names that must match, on a sheet of their own — and the source of the
   * class and department dropdowns when the lists are too long to inline.
   *
   * Without it "no class called Grade I" is a dead end — the school has no way
   * to find out what this year's classes are actually called without leaving
   * the spreadsheet, and the usual next move is to guess again. Built before
   * the dropdowns because they may point at it.
   */
  const reference = buildReferenceSheet(workbook, lookups, sessionName);

  sheet.getRow(1).values = [...TEMPLATE_HEADERS];
  sheet.getRow(1).height = 32;

  TEMPLATE_HEADERS.forEach((header, index) => {
    const column = sheet.getColumn(index + 1);
    column.width = WIDTHS[header];
    // Text format on the date columns: left to Excel's own parsing, a column
    // formatted as a number turns 03/04/2026 into 46115 on the way back out.
    if (header === 'From' || header === 'To' || header === 'Repeat until') column.numFmt = '@';
    if (header === 'Colour') column.numFmt = '@';

    const cell = sheet.getCell(1, index + 1);
    cell.value = REQUIRED.has(header) ? `${header} *` : header;
    cell.font = { bold: true, size: 11, color: { argb: HEADER_INK } };
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: REQUIRED.has(header) ? REQUIRED_FILL : OPTIONAL_FILL },
    };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true, indent: 1 };
    cell.note = NOTES[header];
  });

  const columnOf = (header: Header) => TEMPLATE_HEADERS.indexOf(header) + 1;

  /** One validation, down the whole usable range of a column. */
  /*
   * Registered once per column as a RANGE, not cell by cell.
   *
   * ExcelJS squeezes per-cell rules into ranges on write, and that squeeze
   * sorts the addresses as text — C10 before C2 — then re-covers rows it has
   * already covered, writing `C10:C151` and `C2:C151` for one column. Excel
   * treats overlapping validations as a damaged file and offers to "repair"
   * it, deleting the dropdowns. A range key is written exactly as given.
   * `dataValidations` is on the worksheet at runtime but not in its types.
   */
  const validations = (
    sheet as unknown as {
      dataValidations: { add: (range: string, rule: ExcelJS.DataValidation) => void };
    }
  ).dataValidations;

  const validate = (header: Header, rule: ExcelJS.DataValidation) => {
    const letter = sheet.getColumn(columnOf(header)).letter;
    const [promptTitle, prompt] = PROMPTS[header];
    validations.add(`${letter}2:${letter}${SPARE_ROWS + 1}`, {
      ...rule,
      showInputMessage: true,
      promptTitle,
      prompt,
    });
  };

  /**
   * A list.
   *
   * `strict` lists refuse anything else — the type, Leave or working day, and
   * the repeat are closed sets and a typo there is always a mistake. The
   * others only SUGGEST: a class column legitimately holds "Class 1; Class 2",
   * and a colour may be a hex, so typing past the dropdown is allowed and the
   * upload checks every name instead.
   */
  const dropdown = (header: Header, source: string | null, strict: boolean, values: string[]) => {
    if (!source) return;
    validate(header, {
      type: 'list',
      allowBlank: true,
      formulae: [source],
      showErrorMessage: strict,
      errorStyle: 'stop',
      errorTitle: 'Pick from the list',
      error: `Use one of: ${values.join(', ')}`.slice(0, 255),
    });
  };

  const types = EVENT_TYPES.map((meta) => meta.label);
  const repeats = RECURRENCE_OPTIONS.map((option) => option.label);
  const colours = COLOR_SWATCHES.map((swatch) => swatch.name);
  const classes = lookups.classes.map((row) => row.name);
  const departments = lookups.departments.map((row) => row.name);

  dropdown('Type', listSource(types, reference.typesRange), true, types);
  dropdown('Leave / working day', listSource([...DAY_KIND_OPTIONS], null), true, [...DAY_KIND_OPTIONS]);
  dropdown('Colour', listSource(colours, reference.coloursRange), false, colours);
  dropdown('Repeats', listSource(repeats, null), true, repeats);
  dropdown('Classes', listSource(classes, reference.classesRange), false, classes);
  dropdown('Departments', listSource(departments, reference.departmentsRange), false, departments);

  validate('Event', {
    type: 'textLength',
    operator: 'lessThanOrEqual',
    allowBlank: true,
    formulae: [80],
    showErrorMessage: true,
    errorTitle: 'Too long',
    error: 'An event name can be up to 80 characters.',
  });
  validate('Notes', {
    type: 'textLength',
    operator: 'lessThanOrEqual',
    allowBlank: true,
    formulae: [300],
    showErrorMessage: true,
    errorTitle: 'Too long',
    error: 'Notes can be up to 300 characters.',
  });
  for (const header of ['From', 'To', 'Repeat until'] as const) {
    // No rule a date column could hold survives every locale's idea of a date,
    // so these carry only the prompt; the upload reads and checks the dates.
    // `any` is the prompt-only validation: ExcelJS writes it (no `type`
    // attribute, which Excel reads as "any value") but leaves it out of its types.
    validate(header, {
      type: 'any',
      allowBlank: true,
      formulae: [],
    } as unknown as ExcelJS.DataValidation);
  }

  /*
   * Three worked examples rather than an empty grid. A blank template asks the
   * school to infer the date format, a date range and the audience separator
   * from a header comment; filled rows show all three, and are the rows they
   * overtype. Dated from today, so they are never last year's.
   */
  const examples = [
    ['Republic Day', 'Holiday', upcoming(1, 26), '', 'Leave', '', '', '', '', '', 'One-day leave'],
    [
      'Winter break',
      'Vacation',
      upcoming(12, 25),
      upcoming(12, 25, 6),
      'Leave',
      '',
      '',
      '',
      '',
      '',
      'A date range: fill From and To',
    ],
    [
      'Annual Sports Day',
      'Sports',
      upcoming(2, 6),
      upcoming(2, 6, 1),
      'Working day',
      'Green',
      '',
      '',
      classes.slice(0, 2).join('; '),
      '',
      'Only for the classes named. Replace or delete these example rows.',
    ],
  ];
  examples.forEach((values, index) => {
    const row = sheet.getRow(index + 2);
    row.values = values;
    row.font = { italic: true, color: { argb: EXAMPLE_INK } };
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: EXAMPLE_FILL } };
    });
  });

  // A light grid over the rows the dropdowns cover, so the usable area reads as
  // a form to fill rather than an endless sheet.
  for (let row = 1; row <= SPARE_ROWS + 1; row += 1) {
    for (let column = 1; column <= TEMPLATE_HEADERS.length; column += 1) {
      const cell = sheet.getCell(row, column);
      cell.border = {
        top: { style: 'thin', color: { argb: GRID_LINE } },
        left: { style: 'thin', color: { argb: GRID_LINE } },
        bottom: { style: 'thin', color: { argb: GRID_LINE } },
        right: { style: 'thin', color: { argb: GRID_LINE } },
      };
      if (row > 1) cell.alignment = { vertical: 'middle' };
    }
  }

  buildHelpSheet(workbook);

  return (await workbook.xlsx.writeBuffer()) as unknown as Buffer;
}

/**
 * A dropdown's source: the values inline when Excel allows it, otherwise the
 * range on the Reference sheet that holds them, otherwise nothing.
 *
 * Inline first because it travels: a cell copied into another workbook keeps
 * its list, and the free viewers some schools open the file in resolve an
 * inline list more reliably than a cross-sheet one.
 */
function listSource(values: string[], range: string | null): string | null {
  if (values.length === 0) return null;
  const joined = values.join(',');
  const inlineable =
    joined.length <= MAX_INLINE_LIST && !values.some((value) => /[,"]/.test(value));
  if (inlineable) return `"${joined}"`;
  return range;
}

/** Fill a header cell in the template's own style. */
function styleHeader(cell: ExcelJS.Cell, fill = REQUIRED_FILL) {
  cell.font = { bold: true, color: { argb: HEADER_INK } };
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fill } };
  cell.alignment = { vertical: 'middle', indent: 1 };
}

/** The Reference sheet, and the absolute ranges its lists occupy. */
function buildReferenceSheet(
  workbook: ExcelJS.Workbook,
  lookups: ImportLookups,
  sessionName: string | null,
): {
  classesRange: string | null;
  departmentsRange: string | null;
  typesRange: string | null;
  coloursRange: string | null;
} {
  const reference = workbook.addWorksheet('Reference', {
    properties: { tabColor: { argb: OPTIONAL_FILL } },
  });

  const columns: { title: string; values: string[]; width: number }[] = [
    { title: 'Classes (this year)', values: lookups.classes.map((row) => row.name), width: 30 },
    { title: 'Departments', values: lookups.departments.map((row) => row.name), width: 28 },
    { title: 'Types', values: EVENT_TYPES.map((meta) => meta.label), width: 20 },
    { title: 'Colours', values: COLOR_SWATCHES.map((swatch) => swatch.name), width: 14 },
  ];

  reference.getRow(1).height = 24;
  columns.forEach((column, index) => {
    reference.getColumn(index + 1).width = column.width;
    const header = reference.getCell(1, index + 1);
    header.value = column.title;
    styleHeader(header);
    column.values.forEach((value, offset) => {
      reference.getCell(offset + 2, index + 1).value = value;
    });
  });

  const depth = Math.max(...columns.map((column) => column.values.length), 0);
  const note = reference.getCell(`A${depth + 3}`);
  note.value = sessionName
    ? `Classes are those of ${sessionName}. Events import into that year.`
    : 'No academic year is selected, so events will not be filed under one.';
  note.font = { italic: true, color: { argb: EXAMPLE_INK } };

  const range = (index: number) => {
    const count = columns[index].values.length;
    if (count === 0) return null;
    const letter = reference.getColumn(index + 1).letter;
    return `Reference!$${letter}$2:$${letter}$${count + 1}`;
  };

  return {
    classesRange: range(0),
    departmentsRange: range(1),
    typesRange: range(2),
    coloursRange: range(3),
  };
}

/**
 * The instructions, on the last tab.
 *
 * Last so the reader's "first sheet with rows" fallback can never land on it,
 * and so the Calendar tab is what opens.
 */
function buildHelpSheet(workbook: ExcelJS.Workbook) {
  const help = workbook.addWorksheet('How to fill', {
    properties: { tabColor: { argb: 'FFF59E0B' } },
  });
  help.getColumn(1).width = 4;
  help.getColumn(2).width = 110;

  const title = help.getCell('B1');
  title.value = 'School calendar — how to fill the template';
  title.font = { bold: true, size: 14, color: { argb: REQUIRED_FILL } };
  help.getRow(1).height = 28;

  const lines = [
    'One row per event. Columns marked * are required: Event, Type and From.',
    'Dates are dd/mm/yyyy, e.g. 20/10/2026.',
    'One day: fill From and leave To blank. A date range: fill From and To — the event covers every day between them.',
    'Leave / working day: Leave closes the school — for everyone, or only the classes named in Classes. Working day keeps it open.',
    'Leave and a working-day event cannot share a day for the same classes. A working-day event (sports, exam, meeting…) on its classes’ leave is refused; a repeating one skips that date.',
    'Leave over a working-day event already on the calendar for the same classes is refused too: move or delete the event first. Leave for Class 1 does not stop an event for Class 2.',
    'Classes and Departments: blank means the whole school. Pick one from the dropdown, or type several separated by semicolons — Class 1; Class 2.',
    'Repeats: pick Every week, Every month or Every year, and give a Repeat until date.',
    'Replace or delete the three example rows before you upload — anything left in the sheet is imported.',
    'Every row is checked and shown before anything is saved, with the reason beside any row that cannot go in.',
  ];

  lines.forEach((line, index) => {
    const row = help.getRow(index + 3);
    row.getCell(1).value = `${index + 1}.`;
    row.getCell(1).font = { bold: true, color: { argb: REQUIRED_FILL } };
    row.getCell(1).alignment = { vertical: 'top', horizontal: 'right' };
    row.getCell(2).value = line;
    row.getCell(2).alignment = { wrapText: true, vertical: 'top' };
  });
}

/**
 * Any sheet, as a grid of strings.
 *
 * Nothing here knows what a calendar is. It reads the first worksheet that has
 * rows — not necessarily the first worksheet, because a school that fills in
 * the template and then re-saves it from Google Sheets can end up with an empty
 * leading tab — and stops at the last row with anything in it.
 */
export async function readCalendarGrid(buffer: Buffer): Promise<string[][]> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer as unknown as ArrayBuffer);

  const sheet =
    workbook.worksheets.find((candidate) => candidate.name === 'Calendar' && candidate.rowCount > 1) ??
    workbook.worksheets.find((candidate) => candidate.rowCount > 0);

  if (!sheet) return [];

  const width = Math.max(sheet.columnCount, TEMPLATE_HEADERS.length);
  const grid: string[][] = [];

  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let column = 1; column <= width; column += 1) {
      cells.push(cellText(row.getCell(column).value));
    }
    if (cells.some((value) => value !== '')) grid.push(cells);
  });

  return grid;
}
