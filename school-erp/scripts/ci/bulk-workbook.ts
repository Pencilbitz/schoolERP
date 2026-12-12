/**
 * G-BU — the bulk-upload round trip.
 *
 * The feature's promise is a loop, not a function: download a file, fill it in,
 * upload it, get the same file back with the bad cells marked, fix those cells,
 * upload it again. Every step of that loop is a place the file can stop being
 * recognisable to us — a renamed header, an appended report column, a leading
 * zero eaten by Excel, a date read month-first — and each of those failures is
 * silent. A school does not get an error; it gets three thousand children with
 * the wrong birthday, or an import that says "no columns matched" about the
 * file we handed it ten minutes earlier.
 *
 * So the loop is proven here, against the real module rather than a copy:
 *
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *        scripts/ci/bulk-workbook.ts
 */
import {
  annotateWorkbook,
  buildWorkbook,
  readWorkbook,
} from '@/features/bulk-upload/workbook.ts';
import type { BulkField } from '@/features/bulk-upload/types.ts';

let failed = 0;

function ok(what: string, condition: unknown, detail?: string) {
  if (!condition) failed += 1;
  console.log(`  ${condition ? '✓' : '✗'} ${what}${condition || !detail ? '' : `\n      ${detail}`}`);
}

function eq(what: string, got: unknown, want: unknown) {
  ok(what, JSON.stringify(got) === JSON.stringify(want), `got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`);
}

const field = (
  id: string,
  label: string,
  extra: Partial<BulkField> = {},
): BulkField => {
  const [source, key] = id.split(':') as [BulkField['source'], string];
  return {
    id,
    source,
    key,
    label,
    type: 'text',
    groupKey: 'core',
    groupTitle: 'Basic details',
    mandatory: false,
    ...extra,
  };
};

const FIELDS: BulkField[] = [
  field('column:admission_no', 'Admission number'),
  field('column:first_name', 'First name', { mandatory: true }),
  field('column:gender', 'Gender', { type: 'select', options: ['Male', 'Female', 'Other'] }),
  field('column:dob', 'Date of birth', { type: 'date' }),
  field('column:class_name', 'Class', {
    type: 'select',
    options: ['VII', 'VIII'],
    groupKey: 'academic',
    groupTitle: 'Academic',
    mandatory: true,
  }),
  field('detail:middle_name', 'Middle name', { groupKey: 'personal', groupTitle: 'Personal' }),
];

const ROWS: Record<string, string>[] = [
  {
    'column:admission_no': '0071',
    'column:first_name': 'Aarav',
    'column:gender': 'Male',
    'column:dob': '03/04/2016',
    'column:class_name': 'VII',
    'detail:middle_name': 'Kumar',
  },
  {
    'column:admission_no': '0072',
    'column:first_name': 'Diya',
    'column:gender': 'Female',
    'column:dob': '15/08/2015',
    'column:class_name': 'VIII',
  },
];

console.log('G-BU — bulk upload workbook\n');

/* -------------------------------------------------------------------------- */

console.log('The file we write is a file we can read');

const built = await buildWorkbook({
  form: 'student',
  mode: 'update',
  fields: FIELDS,
  rows: ROWS,
  sessionName: '2025-26',
});

const read = await readWorkbook(built, FIELDS, 5000);

ok('opens without a fatal error', !read.fatal, read.fatal);
eq('every data row is found', read.rows.length, 2);
eq('no header goes unrecognised', read.ignored, []);
eq('columns map back to their fields', read.columnByField['column:first_name'], 2);
eq('a detail column maps too', read.columnByField['detail:middle_name'], 6);
// The row number in a message has to be the row number in Excel, or "fix row
// 47" sends somebody to row 46.
eq('row numbers are the sheet’s own', [read.rows[0].row, read.rows[1].row], [2, 3]);
// Text format on the column is the only thing standing between "0071" and 71,
// and a school whose admission numbers are all four digits notices late.
eq('a leading zero survives the trip', read.rows[0].values['column:admission_no'], '0071');
eq('a date stays day-first', read.rows[0].values['column:dob'], '03/04/2016');
eq('a blank cell is blank, not "undefined"', read.rows[1].values['detail:middle_name'], '');

console.log('\nThe hidden key row, which is what survives a rename');
eq('the form is recorded', read.meta?.form, 'student');
eq('the mode is recorded', read.meta?.mode, 'update');
eq('the columns are recorded in order', read.meta?.fields.slice(0, 2), [
  'column:admission_no',
  'column:first_name',
]);

// A school renames "Admission number" to "Adm. No." on the student form. Files
// downloaded before the rename still have to upload.
const renamed = FIELDS.map((entry) =>
  entry.id === 'column:admission_no' ? { ...entry, label: 'Adm. No.' } : entry,
);
const afterRename = await readWorkbook(built, renamed, 5000);
eq(
  'a column renamed on the form still matches, by position',
  afterRename.columnByField['column:admission_no'],
  1,
);
eq('and is not reported as junk', afterRename.ignored, []);

/* -------------------------------------------------------------------------- */

console.log('\nThe correction loop — mark up, fix, upload the same file');

const marked = await annotateWorkbook(
  built,
  new Map([
    [
      3,
      {
        row: 3,
        key: '0072',
        name: 'Diya',
        errors: [
          { fieldId: 'column:gender', label: 'Gender', message: '"Femail" is not accepted.' },
          { fieldId: 'column:class_name', label: 'Class', message: 'No class called "IX".' },
        ],
      },
    ],
  ]),
  read.columnByField,
);

const reread = await readWorkbook(marked, FIELDS, 5000);

ok('the marked-up file re-opens', !reread.fatal, reread.fatal);
// The correction sheet is the rows that did NOT go in. Handing back the clean
// rows too would mean the obvious next move — fix the red, upload the whole
// file again — re-submits every row already on the roll, and the second report
// is a wall of duplicate admission numbers.
eq('only the rows needing attention come back', reread.rows.length, 1);
eq('and it is the failing one', reread.rows[0].values['column:first_name'], 'Diya');
// The three appended columns are ours, not the school's. Treating them as data
// would mean the file we handed back could never be uploaded again — which is
// the entire point of handing it back.
eq('the report columns are skipped, not treated as data', reread.ignored, []);
eq('no value was disturbed', reread.rows[0].values['column:admission_no'], '0072');

const twice = await annotateWorkbook(
  marked,
  new Map([
    [
      2,
      {
        row: 2,
        key: '0072',
        name: 'Diya',
        errors: [{ fieldId: 'column:gender', label: 'Gender', message: 'Still not accepted.' }],
      },
    ],
  ]),
  reread.columnByField,
);
const third = await readWorkbook(twice, FIELDS, 5000);
eq('a second mark-up reuses the same columns', third.ignored, []);
eq('and still reads the row', third.rows.length, 1);

// A row that was written but is worth a second look comes back amber rather
// than not at all — it is in the file to be read, not to be fixed.
const withWarnings = await annotateWorkbook(
  built,
  new Map(),
  read.columnByField,
  new Map([
    [
      2,
      {
        row: 2,
        key: '0071',
        name: 'Aarav',
        errors: [],
        warnings: [
          {
            fieldId: 'column:phone',
            label: 'Phone',
            message: 'The same number is on row 3.',
          },
        ],
      },
    ],
  ]),
);
const warned = await readWorkbook(withWarnings, FIELDS, 5000);
eq('a warned row is carried into the correction sheet', warned.rows.length, 1);
eq('and it is the flagged one', warned.rows[0].values['column:admission_no'], '0071');

/* -------------------------------------------------------------------------- */

console.log('\nFiles we did not write');

const ExcelJS = (await import('exceljs')).default;

// The commonest real upload: somebody pasted the columns into a fresh sheet, so
// there is no hidden key row and the headers have lost their capitals.
const plain = new ExcelJS.Workbook();
const sheet = plain.addWorksheet('Sheet1');
sheet.getRow(1).values = ['first name', 'Class', 'Notes for the office'];
sheet.getRow(2).values = ['Ishan', 'VII', 'joins in July'];
sheet.getRow(3).values = [null, null, null];
const rebuilt = await readWorkbook(Buffer.from(await plain.xlsx.writeBuffer()), FIELDS, 5000);

eq('a hand-built sheet still matches, by label', rebuilt.rows.length, 1);
eq('case and spacing are forgiven', rebuilt.rows[0].values['column:first_name'], 'Ishan');
eq('a column we do not know is reported, never guessed at', rebuilt.ignored, [
  'Notes for the office',
]);
// A gap between two batches is not a record with nothing in it.
ok('a wholly blank row is not a row', rebuilt.rows.every((entry) => entry.row !== 3));

const junk = await readWorkbook(Buffer.from('this is not a spreadsheet'), FIELDS, 5000);
ok('a file that is not a workbook gets a sentence, not a stack trace', !!junk.fatal, junk.fatal);

/* -------------------------------------------------------------------------- */

console.log('\nWhat a cell may not become');

// The counterpart of G8. A CSV cell starting with `=` is evaluated on open, so
// `csvCell` defuses it. A string written into a worksheet is a *string* — the
// formula case is a different value shape entirely — so the same payload has to
// come back as text, not as something Excel will run.
const hostile = await buildWorkbook({
  form: 'student',
  mode: 'add',
  fields: FIELDS,
  rows: [{ 'column:first_name': '=cmd|\'/c calc\'!A1', 'column:class_name': 'VII' }],
});
const hostileRead = await readWorkbook(hostile, FIELDS, 5000);
eq(
  'a formula typed into a name is stored as text',
  hostileRead.rows[0].values['column:first_name'],
  "=cmd|'/c calc'!A1",
);

const limited = await readWorkbook(built, FIELDS, 1);
ok('a file past the row limit says so rather than importing half of it', !!limited.fatal, limited.fatal);

console.log(failed === 0 ? '\nAll checks passed.' : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
